import { eq, and, isNull } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { CheckCircle2, FlaskConical } from "lucide-react";
import { auth } from "@/auth";
import { db } from "@/db";
import {
  events,
  eventRegistrations,
  eventQuestions,
  regionalBranches,
  sensusProfiles,
  coverageCities,
  users,
} from "@/db/schema";
import { NON_STUDENT_BRANCH } from "@/lib/membership-status";
import { ATTENDANCE_MODES, feeOptionsByMode } from "@/lib/event-attendance-mode";
import { FileUpload } from "@/components/upload/file-upload";
import { hasCompletedSensus } from "@/lib/sensus-gate";
import { handleFromLink, profileKeyForLabel, sensusKeyForLabel } from "@/lib/event-question-prefill";
import { getEventAccess } from "@/lib/event-access";
import { getEventSeats } from "@/lib/event-capacity";
import { feeTierAt, amountForTier, hasEarlyBirdDiscount } from "@/lib/event-fee";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { Select } from "@/components/console/form";
import { EventBiodataFields, type BiodataDefaults } from "@/components/events/event-biodata-fields";
import { EventQuestionFields } from "@/components/events/event-question-fields";
import { EventRegisterFlow, type FlowStep } from "@/components/events/event-register-flow";
import { EventThemeStyle } from "@/components/events/event-theme-style";
import { registerForEvent, registerForEventPractice } from "@/app/actions/events";
import { getT } from "@/lib/i18n/server";
import { INTL_LOCALE } from "@/lib/i18n/config";
import { hasChinaClockTime } from "@/lib/datetime";
import { sortByCoverageOrder } from "@/lib/coverage-cities";

export default async function EventRegisterPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ err?: string; practice?: string; done?: string; amt?: string }>;
}) {
  const { slug } = await params;
  const { err, practice: practiceParam, done, amt } = await searchParams;
  const { t, locale } = await getT();
  const eventHref = `/events/${slug}`;
  const registerHref = `${eventHref}/register${practiceParam === "1" ? "?practice=1" : ""}`;
  // Alasan pantulan dari registerForEvent (?err=...) -> pesan siap tampil.
  // Nilai asing jatuh ke pesan generik, jadi query string yang diutak-atik aman.
  const initialError = !err
    ? null
    : err === "question"
      ? t("events.regErrQuestion")
      : err === "fee"
        ? t("events.regErrFee")
        : err === "category_full"
          ? t("events.regErrCategoryFull")
          : err === "category_closed"
            ? t("events.regErrCategoryClosed")
          : err === "biodata"
            ? t("events.regErrBiodata")
            : err === "attendance"
              ? t("events.regErrAttendance")
              : err === "payment"
                ? t("events.regErrPayment")
                : t("events.regErrGeneric");

  const [event] = await db.select().from(events).where(and(eq(events.slug, slug), isNull(events.deletedAt)));
  if (!event) notFound();

  const session = await auth();
  // Sama seperti halaman detail publik: draft/scheduled hanya bisa dijangkau
  // BPH Kabinet atau panitia acara ini sendiri (mode preview).
  const eventAccess = session?.user?.id ? await getEventAccess(event.id) : null;
  const hasEventConsoleAccess =
    !!eventAccess && (eventAccess.isFullAdmin || eventAccess.moduleBridge || eventAccess.role != null);
  if ((event.status === "scheduled" || event.status === "draft") && !hasEventConsoleAccess) notFound();
  // "Mode Latihan": the committee can walk the real form (same validation, nothing
  // saved) whatever the event's state. ?practice=1 is ignored for everyone else.
  const practice = practiceParam === "1" && hasEventConsoleAccess;

  if (!session?.user?.id) redirect(`/login?returnTo=${encodeURIComponent(registerHref)}`);
  const userId = session.user.id;

  const [existing] = await db
    .select()
    .from(eventRegistrations)
    .where(and(eq(eventRegistrations.eventId, event.id), eq(eventRegistrations.userId, userId)));
  if (existing && existing.status !== "cancelled" && !practice) redirect(`${eventHref}/ticket`);

  const sensusComplete = await hasCompletedSensus(userId);
  if (!practice && event.requiresSensus && !sensusComplete) {
    redirect(`/sensus?returnTo=${encodeURIComponent(registerHref)}`);
  }

  const seats = await getEventSeats(event);
  const deadlinePassed =
    (event.registrationDeadline ? new Date(event.registrationDeadline) < new Date() : false) || seats.allOptionsClosed;
  // Pendaftaran tidak dibuka / penuh / lewat tenggat: kembalikan ke halaman
  // acara — di sana pesannya (penuh / tenggat / belum dibuka) sudah tampil.
  // `seats.isFull` = pagu total acara tercapai ATAU setiap kategori tarif
  // berkuota sudah penuh. Draft/scheduled + akses konsol tetap boleh lewat
  // (mode preview - sama seperti canRegister di halaman detail publik).
  if (!practice && ((event.status !== "published" && !hasEventConsoleAccess) || seats.isFull || deadlinePassed)) {
    redirect(eventHref);
  }

  // Cabang hanya ditanyakan ke peserta yang sensusnya belum lengkap dan hanya
  // bila biodata lengkap tidak dikumpulkan (di sana kota/ranting sudah ditanya).
  const askBranch = event.askBranch && !event.requiresBiodata && !sensusComplete;
  const branchOptions = askBranch
    ? (await db.select({ cityName: regionalBranches.cityName }).from(regionalBranches))
        .map((b) => b.cityName)
        .sort((a, b) => a.localeCompare(b))
    : [];

  const questions = await db
    .select()
    .from(eventQuestions)
    .where(eq(eventQuestions.eventId, event.id))
    .orderBy(eventQuestions.orderIndex, eventQuestions.id);

  // Pertanyaan teks yang labelnya sama dengan isian sensus (mis. "Nama Lengkap", "Asal Kampus")
  // terisi otomatis dari sensus yang lengkap; tetap bisa diubah.
  const questionDefaults: Record<string, string> = {};
  const prefillKeys = questions.flatMap((q) => {
    const key = q.type === "text" ? sensusKeyForLabel(q.label) : null;
    return key ? [{ id: q.id, key }] : [];
  });
  if (sensusComplete && prefillKeys.length > 0) {
    const [sp] = await db.select().from(sensusProfiles).where(eq(sensusProfiles.userId, userId));
    const values = {
      fullName: sp?.fullName ?? "",
      university: sp?.university ?? "",
      major: sp?.major ?? "",
      entryYear: sp?.entryYear != null ? String(sp.entryYear) : "",
      branch: sp?.branch ?? "",
    };
    for (const { id, key } of prefillKeys) if (values[key]) questionDefaults[id] = values[key];
  }
  // Tautan sosial di profil akun (LinkedIn, Instagram, GitHub, Spotify, TikTok), tanpa syarat sensus.
  const profileKeys = questions.flatMap((q) => {
    const m = q.type === "text" ? profileKeyForLabel(q.label) : null;
    return m ? [{ id: q.id, ...m }] : [];
  });
  if (profileKeys.length > 0) {
    const [u] = await db
      .select({
        linkedin: users.linkedinUrl,
        instagram: users.instagramUrl,
        github: users.githubUrl,
        spotify: users.spotifyUrl,
        tiktok: users.tiktokUrl,
      })
      .from(users)
      .where(eq(users.id, userId));
    for (const { id, key, handle } of profileKeys) {
      const raw = u?.[key]?.trim();
      // Nama pengguna hanya diambil dari URL untuk platform yang bentuknya /<nama>.
      if (raw) questionDefaults[id] = handle && (key === "instagram" || key === "github" || key === "tiktok") ? handleFromLink(raw) : raw;
    }
  }

  let biodata: { sensusComplete: boolean; defaults: BiodataDefaults; cityOptions: string[] } | null = null;
  if (event.requiresBiodata) {
    const [profile] = await db.select().from(sensusProfiles).where(eq(sensusProfiles.userId, userId));
    const [account] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
    const cities = await db.select({ label: coverageCities.label }).from(coverageCities);
    biodata = {
      sensusComplete: profile?.completionStatus === "complete",
      cityOptions: sortByCoverageOrder(cities, (c) => c.label).map((c) => c.label),
      defaults: {
        fullName: profile?.fullName ?? account?.name ?? "",
        passportNumber: profile?.passportNumber ?? "",
        wechatId: profile?.wechatId ?? "",
        chinaPhone: profile?.phoneActive ?? "",
        branch: profile?.branch ?? "",
        university: profile?.university ?? "",
        major: profile?.major ?? "",
        entryYear: profile?.entryYear != null ? String(profile.entryYear) : "",
        studentProofUrl: profile?.studentCardUrl ?? "",
      },
    };
  }

  // Kategori tarif + status kuotanya (penuh / sisa berapa), dari getEventSeats.
  const feeOptions = event.isPaid ? seats.feeOptions : [];
  // Tahap tarif saat ini (early bird / normal / tidak ada tahap).
  const feeTier = feeTierAt(event.earlyBirdUntil);
  const earlyBirdActive =
    feeTier === "early_bird" && feeOptions.some((o) => hasEarlyBirdDiscount(o.amountCny, o.earlyBirdAmountCny));
  const earlyBirdUntilLabel = event.earlyBirdUntil
    ? new Date(event.earlyBirdUntil).toLocaleDateString(INTL_LOCALE[locale], { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Shanghai" })
    : null;

  // Kategori "Online"/"Offline" ikut pilihan hadir: langkah Entrance Fee dilewati,
  // harganya tampil di pilihan hadir, dan info bayar hanya muncul untuk mode berbayar.
  const modeFees = event.offersAttendanceMode && feeOptions.length > 0 ? feeOptionsByMode(feeOptions) : null;
  const priceOf = (o: { amountCny: number; earlyBirdAmountCny: number | null }) =>
    amountForTier(feeTier, o.amountCny, o.earlyBirdAmountCny);
  const paidModes = modeFees ? ATTENDANCE_MODES.filter((m) => priceOf(modeFees[m]) !== 0) : [];

  // Info bayar SEBELUM submit: peserta bisa transfer dan mengunggah bukti langsung.
  // Bukti wajib hanya bila setiap pilihan di langkah itu berbayar (kategori ¥0 tidak perlu bukti).
  const paymentBlock = (className: string, proofRequired = true) => (
    <div className={`flex-col gap-3 rounded-md border border-outline-variant p-4 text-left ${className}`}>
      <h3 className="text-label-caps uppercase tracking-wide text-gold-ink">{t("ticket.pay.heading")}</h3>
      {event.paymentInstructions && (
        <p className="text-body-sm text-on-surface-variant whitespace-pre-line">{event.paymentInstructions}</p>
      )}
      {event.paymentQrUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={event.paymentQrUrl}
          alt={t("ticket.pay.qrAdminAlt")}
          width={200}
          height={200}
          className="self-center rounded-lg border border-outline-variant bg-white p-1"
        />
      )}
      <FileUpload
        name="paymentProofUrl"
        folder="payment-proof"
        autoUpload
        allowPaste={false}
        required={proofRequired}
        accept="image/*"
        label={`${t("ticket.pay.proofLabel")} *`}
      />
    </div>
  );

  const steps: FlowStep[] = [];

  if (biodata) {
    steps.push({
      id: "biodata",
      title: t("events.stepBiodata"),
      content: (
        <EventBiodataFields
          sensusComplete={biodata.sensusComplete}
          defaults={biodata.defaults}
          cityOptions={biodata.cityOptions}
        />
      ),
    });
  }

  if (askBranch || questions.length > 0 || event.offersAttendanceMode) {
    steps.push({
      id: "questions",
      title: t("events.stepQuestions"),
      content: (
        <>
          {event.offersAttendanceMode && (
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2 text-left border-0 p-0 m-0">
                <legend className="text-label-caps uppercase tracking-wide text-on-surface-variant p-0">
                  {t("events.attendanceQuestion")}
                  <span className="text-error" aria-hidden="true"> *</span>
                </legend>
                {ATTENDANCE_MODES.map((mode) => {
                  // Harga sengaja tidak ditampilkan di sini; nominalnya muncul di halaman Pembayaran.
                  const fee = modeFees?.[mode];
                  const off = !!fee && (fee.isFull || fee.isClosed);
                  return (
                    <label
                      key={mode}
                      className={`flex items-center gap-2 rounded-md p-2.5 text-body-md ${
                        off ? "bg-soft-gray/50 cursor-not-allowed text-on-surface-variant" : "bg-soft-gray cursor-pointer"
                      }`}
                    >
                      <input
                        type="radio"
                        name="attendanceMode"
                        value={mode}
                        required
                        disabled={off}
                        className="h-4 w-4 accent-[var(--color-primary-container)]"
                      />
                      <span className={off ? "line-through" : ""}>
                        {mode === "online" ? t("events.attendanceOnline") : t("events.attendanceOffline")}
                      </span>
                      {off && (
                        <span className="ml-auto shrink-0 text-label-caps uppercase tracking-wide text-error">
                          {fee.isClosed ? t("events.categoryClosed") : t("events.quotaFull")}
                        </span>
                      )}
                    </label>
                  );
                })}
                <span className="text-xs text-on-surface-variant">{t("events.attendanceHint")}</span>
              </fieldset>
            </div>
          )}
          {askBranch && (
            <label className="flex flex-col gap-2 text-left">
              <span className="text-label-caps uppercase tracking-wide text-on-surface-variant">
                {t("events.branchQuestion")}
                <span className="text-error" aria-hidden="true"> *</span>
              </span>
              <Select name="branch" required defaultValue="" placeholder={t("events.branchPlaceholder")} className="w-full">
                {branchOptions.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
                <option value={NON_STUDENT_BRANCH}>{t("events.branchNonStudent")}</option>
              </Select>
            </label>
          )}
          <EventQuestionFields questions={questions} fileHint={t("events.fileHint")} defaults={questionDefaults} />
        </>
      ),
    });
  }

  if (feeOptions.length > 0 && !modeFees) {
    steps.push({
      id: "fee",
      title: t("events.feeOptionQuestion"),
      hint: t("events.feeOptionHint"),
      content: (
        <fieldset className="flex flex-col gap-2 text-left border-0 p-0 m-0">
          <legend className="text-label-caps uppercase tracking-wide text-on-surface-variant p-0">
            {t("events.feeOptionQuestion")}
            <span className="text-error" aria-hidden="true"> *</span>
          </legend>
          {earlyBirdActive && earlyBirdUntilLabel && (
            <p className="rounded-md bg-accent/10 px-3 py-2 text-body-sm text-on-background">
              {t("events.earlyBirdActive", { date: earlyBirdUntilLabel })}
            </p>
          )}
          {feeOptions.map((o) => {
            const price = amountForTier(feeTier, o.amountCny, o.earlyBirdAmountCny);
            const discounted = feeTier === "early_bird" && hasEarlyBirdDiscount(o.amountCny, o.earlyBirdAmountCny);
            return (
              <label
                key={o.id}
                className={`flex items-center gap-2 rounded-md p-2.5 text-body-md ${
                  o.isFull || o.isClosed
                    ? "bg-soft-gray/50 cursor-not-allowed text-on-surface-variant"
                    : "bg-soft-gray cursor-pointer"
                }`}
              >
                <input
                  type="radio"
                  name="feeOptionId"
                  value={o.id}
                  required
                  disabled={o.isFull || o.isClosed}
                  className="h-4 w-4 accent-[var(--color-primary-container)]"
                />
                <span className={o.isFull || o.isClosed ? "line-through" : ""}>
                  {o.label}{" "}
                  <span className="text-on-surface-variant">
                    (¥{price}
                    {discounted && <span className="line-through opacity-70"> ¥{o.amountCny}</span>})
                  </span>
                  {discounted && (
                    <span className="ml-1.5 text-label-caps uppercase tracking-wide text-gold-ink">
                      {t("events.earlyBird")}
                    </span>
                  )}
                </span>
                {o.isFull || o.isClosed ? (
                  <span className="ml-auto shrink-0 text-label-caps uppercase tracking-wide text-error">
                    {o.isClosed ? t("events.categoryClosed") : t("events.quotaFull")}
                  </span>
                ) : event.showRegistrantCount && o.remaining != null && o.remaining <= 15 ? (
                  <span className="ml-auto shrink-0 text-label-caps uppercase tracking-wide text-on-surface-variant">
                    {t("events.slotsLeft", { n: o.remaining })}
                  </span>
                ) : null}
              </label>
            );
          })}
          {paymentBlock("flex", feeOptions.every((o) => priceOf(o) !== 0))}
        </fieldset>
      ),
    });
  } else if (modeFees && paidModes.length > 0) {
    // Tarif ikut pilihan hadir (NYALA): halaman Pembayaran sendiri, hanya untuk yang memilih mode berbayar.
    steps.push({
      id: "payment",
      title: t("ticket.pay.heading"),
      showWhen: { name: "attendanceMode", values: paidModes },
      content: (
        <>
          <div className="rounded-lg bg-primary-container/10 px-4 py-3">
            <p className="text-label-caps uppercase tracking-wide text-on-surface-variant">{t("ticket.pay.amountLabel")}</p>
            {paidModes.map((m) => (
              <p key={m} className="text-headline-md text-on-background">
                ¥{priceOf(modeFees[m])}
                {paidModes.length > 1 && (
                  <span className="text-body-md text-on-surface-variant">
                    {" "}· {m === "online" ? t("events.attendanceOnline") : t("events.attendanceOffline")}
                  </span>
                )}
              </p>
            ))}
          </div>
          {paymentBlock("flex")}
        </>
      ),
    });
  } else if (event.isPaid && feeOptions.length === 0 && event.feeCny !== 0) {
    // Tarif tunggal: langkah pembayaran sendiri, supaya info bayar tetap tampil sebelum submit.
    steps.push({
      id: "payment",
      title: t("ticket.pay.heading"),
      content: (
        <>
          <p className="text-body-md text-on-background">
            {event.feeCny != null ? `${t("ticket.pay.amountLabel")}: ¥${event.feeCny}` : t("ticket.pay.amountTbd")}
          </p>
          {paymentBlock("flex", event.feeCny != null)}
        </>
      ),
    });
  }

  // Tidak ada satu pun langkah (acara gratis, tanpa biodata/pertanyaan): form
  // pendaftaran satu tombol saja.
  if (steps.length === 0) {
    steps.push({
      id: "confirm",
      title: event.title,
      content: (
        <p className="text-body-md text-on-surface-variant">
          {t("events.registerConfirmNote")}
        </p>
      ),
    });
  }

  const start = event.startAt ? new Date(event.startAt) : null;
  const dateLabel = start
    ? `${start.toLocaleDateString(INTL_LOCALE[locale], { dateStyle: "full", timeZone: "Asia/Shanghai" })}${
        hasChinaClockTime(start)
          ? ` · ${start.toLocaleTimeString(INTL_LOCALE[locale], { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Shanghai" })}`
          : ""
      }`
    : null;

  const themed = !!(event.themeBg && event.themeAccent && event.themeAccent2);

  // Outcome of a practice submit (?done=...), shown above the form.
  const practiceAmount = /^\d{1,6}(\.\d{1,2})?$/.test(amt ?? "") ? (amt as string) : null;
  const practiceResult = !practice
    ? null
    : done === "confirmed"
      ? t("events.practice.doneConfirmed")
      : done === "pending"
        ? practiceAmount
          ? t("events.practice.donePendingAmount", { amount: practiceAmount })
          : t("events.practice.donePending")
        : done === "full"
          ? t("events.practice.doneFull")
          : null;

  return (
    <div
      className="relative min-h-screen overflow-hidden bg-background text-on-background"
      data-event-themed={themed ? "" : undefined}
    >
      <EventThemeStyle bg={event.themeBg} accent={event.themeAccent} accent2={event.themeAccent2} />
      {event.coverImageUrl && (
        <div
          data-ambient
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 -z-0 h-[75vh] opacity-[0.12]"
        >
          <Image src={event.coverImageUrl} alt="" fill sizes="100vw" className="scale-110 object-cover blur-3xl" />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-background/40 to-background" />
        </div>
      )}
      <div className="relative z-10">
        <SiteNav />
        <main className="mx-auto max-w-[var(--container-max)] px-[var(--spacing-container-padding)] py-10">
          <Link
            href={eventHref}
            className="mb-6 inline-flex items-center gap-2 rounded text-label-caps uppercase tracking-wide text-primary-container transition-colors hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            ← {t("events.back")}
          </Link>
          {practice && (
            <div className="mx-auto mb-5 w-full max-w-2xl rounded-lg border border-muted-gold bg-tertiary-container/10 p-4">
              <div className="flex items-start gap-3">
                <FlaskConical size={20} className="mt-0.5 shrink-0 text-gold-ink" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-label-caps uppercase tracking-[0.18em] text-gold-ink">{t("events.practice.title")}</p>
                  <p className="mt-1 text-body-sm text-on-surface-variant text-pretty">{t("events.practice.body")}</p>
                  <Link
                    href={eventHref}
                    className="mt-2 inline-block rounded text-label-caps uppercase tracking-wide text-primary-container underline underline-offset-2 transition-colors hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    {t("events.practice.exit")}
                  </Link>
                </div>
              </div>
            </div>
          )}
          {practiceResult && (
            <div
              role="status"
              className="mx-auto mb-4 flex w-full max-w-2xl items-start gap-2 rounded-lg border border-primary-container/40 bg-primary-container/10 p-3"
            >
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-primary-container" aria-hidden="true" />
              <p className="text-body-sm text-on-background">{practiceResult}</p>
            </div>
          )}
          <EventRegisterFlow
            action={(practice ? registerForEventPractice : registerForEvent).bind(null, event.id, slug)}
            submitLabel={practice ? t("events.practice.submit") : t("events.registerSubmit")}
            backHref={eventHref}
            initialError={initialError}
            event={{
              title: event.title,
              posterUrl: event.coverImageUrl ?? null,
              dateLabel,
              location: event.location ?? null,
            }}
            steps={steps}
          />
        </main>
        <SiteFooter />
      </div>
    </div>
  );
}
