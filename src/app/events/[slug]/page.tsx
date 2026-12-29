import { eq, and, ne, desc, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { db } from "@/db";
import { events, eventRegistrations, eventDivisions, eventCommittee, eventCredits, galleryAlbums, galleryPhotos } from "@/db/schema";
import { SiteNav } from "@/components/site-nav";
import { SiteFooter } from "@/components/site-footer";
import { AnimatedHeroHeading } from "@/components/animated-hero-heading";
import { Reveal } from "@/components/reveal";
import { EventCard } from "@/components/event-card";
import { GalleryLightbox } from "@/components/gallery-lightbox";
import { CalendarDays, MapPin, Users, Ticket, ArrowLeft, ListChecks, Images, ArrowRight, CalendarX, PartyPopper, BadgeCheck, PlayCircle, FolderOpen, ScanLine, SlidersHorizontal, ClipboardList, FlaskConical } from "lucide-react";
import Image from "next/image";
import { Select } from "@/components/console/form";
import { EventThemeStyle } from "@/components/events/event-theme-style";
import { ShareEventButton } from "@/components/events/share-event-button";
import { sanitizeDescriptionHtml } from "@/lib/sanitize-description-html";
import Link from "next/link";
import { applyAsVolunteer } from "@/app/actions/volunteers";
import { getEventAccess } from "@/lib/event-access";
import { getEventSeats } from "@/lib/event-capacity";
import { hasCompletedSensus } from "@/lib/sensus-gate";
import { getT } from "@/lib/i18n/server";
import { INTL_LOCALE } from "@/lib/i18n/config";
import { hasChinaClockTime } from "@/lib/datetime";

const COMMITTEE_ROLE_LABEL: Record<string, string> = {
  ketua: "Ketua",
  wakil: "Wakil",
  sekretaris: "Sekretaris",
  bendahara: "Bendahara",
  supervisor: "Supervisor",
  humas: "Humas",
  acara: "Acara",
  logistik: "Logistik",
  dokumentasi: "Dokumentasi",
  anggota: "Anggota",
};

export default async function EventDetailPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ volunteer?: string }> }) {
  const { slug } = await params;
  const { volunteer: volunteerFlag } = await searchParams;
  const { t, locale } = await getT();
  // Acara di Sampah = 404, sama seperti acara yang sudah dihapus.
  const [event] = await db.select().from(events).where(and(eq(events.slug, slug), isNull(events.deletedAt)));
  if (!event) notFound();

  const session = await auth();
  // Akses panitia untuk acara ini (scanner + tautan ke konsol). getEventAccess
  // memakai auth() yang sudah di-cache; satu lookup peran+grant tambahan.
  const eventAccess = session?.user?.id ? await getEventAccess(event.id) : null;
  // "Kelola di Konsol" untuk siapa pun yang bisa masuk /console/events/[id]:
  // BPH Kabinet, pemegang modul "events", atau panitia acara ini (mana pun
  // perannya — console/layout.tsx sudah dilonggarkan untuk kepanitiaan). Orang
  // yang sama juga dipakai sebagai gerbang PREVIEW acara belum dirilis di bawah.
  const hasEventConsoleAccess =
    !!eventAccess &&
    (eventAccess.isFullAdmin || eventAccess.moduleBridge || eventAccess.role != null);

  // Belum dirilis = tidak bisa dijangkau dari sisi publik, KECUALI BPH Kabinet
  // atau panitia acara ini sendiri (preview sebelum publish - juga dipakai
  // untuk acara uji coba yang sengaja dibiarkan draft supaya cuma panitia yang
  // bisa membukanya).
  //
  // `draft` ikut ditambahkan 2026-08-21. Sebelumnya hanya `scheduled` yang
  // diblokir, padahal draft justru yang belum pernah siap tampil: acara draft
  // memang tidak terdaftar di /events, beranda, atau pencarian (semuanya
  // memfilter status "published"), tapi halamannya tetap terbuka bagi siapa pun
  // yang tahu URL-nya, lengkap dengan judul, tanggal, dan lokasi. Slug-nya
  // berakhiran acak jadi praktis tak tertebak, tapi itu ketidakcocokan, bukan
  // penjagaan.
  if ((event.status === "scheduled" || event.status === "draft") && !hasEventConsoleAccess) notFound();

  const seats = await getEventSeats(event);
  const registeredCount = seats.registered;
  // Rincian per kategori menggantikan bar total kalau ada kategori yang berkuota atau punya batas waktu sendiri.
  const showCategorySeats = seats.feeOptions.some((o) => o.quota != null || o.registrationDeadline != null);

  let alreadyRegistered = false;
  // Penugasan panitia pengunjung ini pada acara yang sama - kalau ada, form
  // volunteer diganti pemberitahuan + tautan tiket kepanitiaan (QR absensi).
  let myCommitteeRole: { divisionName: string | null; role: string } | null = null;
  if (session?.user?.id) {
    const [existing] = await db
      .select()
      .from(eventRegistrations)
      .where(and(eq(eventRegistrations.eventId, event.id), eq(eventRegistrations.userId, session.user.id)));
    // Pendaftaran yang dibatalkan tidak dihitung: tombolnya kembali jadi Daftar.
    alreadyRegistered = !!existing && existing.status !== "cancelled";
    const [committee] = await db
      .select({ divisionName: eventDivisions.name, role: eventCommittee.role })
      .from(eventCommittee)
      .leftJoin(eventDivisions, eq(eventCommittee.divisionId, eventDivisions.id))
      .where(and(eq(eventCommittee.eventId, event.id), eq(eventCommittee.userId, session.user.id)))
      .limit(1);
    if (committee) myCommitteeRole = { divisionName: committee.divisionName, role: committee.role };
  }

  const canScan = eventAccess?.can("event.scanAttendance") ?? false;

  const now = new Date();
  const deadlinePassed =
    (event.registrationDeadline ? new Date(event.registrationDeadline) < now : false) || seats.allOptionsClosed;
  // Penuh = pagu total acara tercapai ATAU setiap kategori tarif berkuota
  // sudah penuh (mis. WIF: Freshmen 130 + Non-freshmen 20).
  const isFull = seats.isFull;
  // Draft/scheduled + akses konsol = mode preview: tombol daftar tetap aktif
  // supaya panitia bisa menguji alur pendaftaran sebelum acaranya tayang.
  const canRegister = (event.status === "published" || hasEventConsoleAccess) && !isFull && !deadlinePassed;

  // Acara ini butuh sensus lengkap - cek status pengunjung yang sedang login
  // (bukan cuma flag acaranya). Sebelumnya prompt "Isi Sensus" tampil untuk
  // SEMUA pengunjung yang belum terdaftar, termasuk yang sensusnya sudah
  // lengkap, sekaligus dengan tombol "Daftar Sekarang" di bawahnya - dua CTA
  // yang membingungkan padahal salah satunya tidak relevan buat orang itu.
  const sensusComplete = event.requiresSensus && session?.user?.id ? await hasCompletedSensus(session.user.id) : true;
  const needsSensusFirst = event.requiresSensus && !!session?.user?.id && !sensusComplete && !alreadyRegistered;

  // Wajah pasca-acara: dipicu status "completed" ATAU tanggal mulai sudah lewat
  // (halaman daftar acara juga pakai startAt < now, jadi kartu "lampau" tidak
  // lagi mendarat di halaman yang masih "Daftar Sekarang"). Bagian pasca-acara
  // hanya tampil kalau datanya memang diisi panitia. Acara "cancelled"
  // dikecualikan — itu dibatalkan, bukan selesai; jangan pasang chip "SELESAI".
  const isPast =
    event.status !== "cancelled" &&
    (event.status === "completed" || (event.startAt ? new Date(event.startAt) < now : false));

  // Pendaftaran volunteer terbuka: tampilkan formnya beserta pilihan divisinya.
  const volunteerDivisions = event.volunteerSignupOpen
    ? await db
        .select({ id: eventDivisions.id, name: eventDivisions.name, parent: eventDivisions.parentDivisionId })
        .from(eventDivisions)
        .where(eq(eventDivisions.eventId, event.id))
        .orderBy(eventDivisions.orderIndex)
    : [];
  const volunteerOptions = volunteerDivisions.map((d) =>
    d.parent ? `— ${volunteerDivisions.find((p) => p.id === d.parent)?.name ?? ""} › ${d.name}` : d.name
  );

  const [album] = await db.select().from(galleryAlbums).where(eq(galleryAlbums.eventId, event.id));
  const photos = album
    ? await db.select().from(galleryPhotos).where(and(eq(galleryPhotos.albumId, album.id), eq(galleryPhotos.isHighlight, true))).limit(4)
    : [];

  // Kredit / arsip kepanitiaan (Spesifikasi §10) — daftar TAMPILAN diisi
  // Sekretaris saat LPJ. Muncul hanya setelah acara; tidak terkait akses.
  const credits = isPast
    ? await db
        .select({
          id: eventCredits.id,
          displayName: eventCredits.displayName,
          roleLabel: eventCredits.roleLabel,
        })
        .from(eventCredits)
        .where(eq(eventCredits.eventId, event.id))
        .orderBy(eventCredits.orderIndex, eventCredits.createdAt)
    : [];

  const related = await db
    .select()
    .from(events)
    .where(and(eq(events.status, "published"), ne(events.id, event.id), isNull(events.deletedAt)))
    .orderBy(desc(events.startAt))
    .limit(3);

  const agendaItems = event.agenda
    ? event.agenda.split("\n").map((l) => l.trim()).filter(Boolean)
    : [];
  // "13.00 - Registrasi" -> { time: "13.00", label: "Registrasi" }; baris tanpa
  // pola waktu-di-depan dibiarkan utuh sebagai label.
  const agenda = agendaItems.map((raw) => {
    const m = raw.match(/^(\d{1,2}[.:]\d{2}(?:\s*[-–—]\s*\d{1,2}[.:]\d{2})?)\s*[-–—]\s*(.+)$/);
    return m ? { time: m[1].trim(), label: m[2].trim() } : { time: null, label: raw };
  });

  const startDate = event.startAt ? new Date(event.startAt) : null;
  const fmtTime = (d: Date) =>
    hasChinaClockTime(d) ? d.toLocaleTimeString(INTL_LOCALE[locale], { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Shanghai" }) : null;
  const timeRange = startDate
    ? [fmtTime(startDate), event.endAt ? fmtTime(new Date(event.endAt)) : null].filter(Boolean).join(" – ")
    : "";

  const statusChip = isPast
    ? t("events.ended")
    : event.status === "registration_closed"
      ? t("events.notOpen")
      : null;

  const themed = !!(event.themeBg && event.themeAccent && event.themeAccent2);

  return (
    <div
      className="relative min-h-screen overflow-hidden bg-background text-on-background"
      data-event-themed={themed ? "" : undefined}
    >
      <EventThemeStyle bg={event.themeBg} accent={event.themeAccent} accent2={event.themeAccent2} />
      {/* Latar ambient dari poster — dipakai saat tema kustom TIDAK aktif
          (halaman tanpa warna kustom, atau mode gelap; EventThemeStyle
          menyembunyikannya hanya di mode terang saat tema di-set). */}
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
          <div className="mb-6 flex items-center justify-between gap-3">
            <Link
              href="/events"
              className="inline-flex items-center gap-2 rounded text-label-caps uppercase tracking-wide text-primary-container transition-colors hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <ArrowLeft size={16} aria-hidden="true" /> {t("events.back")}
            </Link>
            <ShareEventButton title={event.title} text={event.description} />
          </div>

          {event.coverImageUrl ? (
            <Reveal>
              <header className="relative mb-12 overflow-hidden rounded-lg border border-[var(--deco-line)]">
                <div className="relative h-[22rem] w-full sm:h-[28rem] lg:h-[32rem]">
                  <Image
                    src={event.coverImageUrl}
                    alt={event.title}
                    fill
                    priority
                    sizes="(max-width: 1024px) 100vw, 1100px"
                    className="object-cover"
                  />
                  <div className="absolute inset-0 bg-black/25" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black via-black/80 to-transparent" />
                </div>
                <div className="absolute inset-x-0 bottom-0 flex flex-col gap-4 p-6 sm:p-10">
                  <div className="flex flex-wrap items-center gap-2">
                    {event.category && (
                      <span className="evt-chip rounded-md bg-white/15 px-3 py-1 text-label-caps uppercase tracking-wide text-white backdrop-blur">
                        {event.category}
                      </span>
                    )}
                    {event.requiresSensus && (
                      <span className="evt-chip rounded-md bg-white/15 px-3 py-1 text-label-caps uppercase tracking-wide text-white backdrop-blur">
                        {t("events.sensusOnly")}
                      </span>
                    )}
                    {statusChip && (
                      <span className="rounded-md bg-error/85 px-3 py-1 text-label-caps uppercase tracking-wide text-white backdrop-blur">
                        {statusChip}
                      </span>
                    )}
                  </div>
                  <AnimatedHeroHeading
                    words={[event.title]}
                    className="max-w-3xl text-display-hero-mobile leading-tight text-white md:text-display-hero"
                  />
                  <div className="flex flex-wrap gap-x-5 gap-y-2 text-body-sm text-white/85">
                    {startDate && (
                      <span className="flex items-center gap-1.5">
                        <CalendarDays size={15} aria-hidden="true" />
                        {startDate.toLocaleDateString(INTL_LOCALE[locale], { dateStyle: "long", timeZone: "Asia/Shanghai" })}
                        {timeRange && ` · ${timeRange}`}
                      </span>
                    )}
                    {event.location && (
                      <span className="flex items-center gap-1.5">
                        <MapPin size={15} aria-hidden="true" />
                        {event.locationUrl ?? event.locationUrl2 ? (
                          <a
                            href={event.locationUrl ?? event.locationUrl2 ?? undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2 hover:text-white"
                          >
                            {event.location}
                          </a>
                        ) : (
                          event.location
                        )}
                      </span>
                    )}
                    {isPast ? (
                      event.finalAttendeeCount != null && (
                        <span className="flex items-center gap-1.5">
                          <Users size={15} aria-hidden="true" /> {t("events.attendedCount", { count: event.finalAttendeeCount })}
                        </span>
                      )
                    ) : (
                      event.showRegistrantCount && (
                        <span className="flex items-center gap-1.5">
                          <Users size={15} aria-hidden="true" /> {t("events.registered", { count: registeredCount })}
                        </span>
                      )
                    )}
                  </div>
                </div>
              </header>
            </Reveal>
          ) : (
            <div className="mb-12">
              {event.category && (
                <span className="mb-3 block text-label-caps uppercase tracking-[0.3em] text-gold-ink">
                  {event.category}
                </span>
              )}
              {event.requiresSensus && (
                <span className="mb-3 block w-fit rounded bg-surface-container-low px-2.5 py-1 text-label-caps uppercase tracking-wide text-primary-container">
                  {t("events.sensusOnly")}
                </span>
              )}
              <AnimatedHeroHeading
                words={[event.title]}
                className="text-display-hero-mobile leading-tight text-heading md:text-display-hero"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            <div className="flex flex-col gap-12 lg:col-span-8">
              {(event.descriptionHtml || event.description) && (
                <Reveal>
                  <div className="evt-surface rounded-lg border border-outline-variant bg-surface-container-lowest/70 p-6 sm:p-8">
                    {event.descriptionHtml ? (
                      // Disanitasi lagi di sini (server action juga sudah
                      // menyanitasi sebelum simpan) - tidak pernah percaya
                      // "sudah bersih waktu disimpan" tepat sebelum
                      // dangerouslySetInnerHTML. Lihat sanitize-description-html.ts.
                      <div
                        className="leading-relaxed text-on-surface-variant [&_p]:mb-4 last:[&_p]:mb-0"
                        dangerouslySetInnerHTML={{ __html: sanitizeDescriptionHtml(event.descriptionHtml) }}
                      />
                    ) : (
                      // Acara lama, belum pernah disentuh editor rich text.
                      <p className="whitespace-pre-wrap leading-relaxed text-on-surface-variant text-body-lg">
                        {event.description}
                      </p>
                    )}
                  </div>
                </Reveal>
              )}

              {agenda.length > 0 && (
                <Reveal>
                  <section>
                    <h2 className="mb-7 flex items-center gap-2 text-headline-md text-on-background">
                      <ListChecks className="text-primary-container" size={20} /> {t("events.agenda")}
                    </h2>
                    <ol className="evt-rail ml-2 flex flex-col gap-6 border-l-2 border-primary-container/30">
                      {agenda.map((item, i) => (
                        <li key={i} className="relative ml-6">
                          <span
                            aria-hidden
                            className="evt-dot absolute -left-[calc(1.5rem+1px)] top-1 h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-primary-container ring-4 ring-background"
                          />
                          {item.time ? (
                            <div className="flex flex-col gap-x-4 gap-y-0.5 sm:flex-row sm:items-baseline">
                              <span className="shrink-0 text-label-caps uppercase tracking-wide tabular-nums text-primary-container">
                                {item.time}
                              </span>
                              <span className="text-body-md text-on-background">{item.label}</span>
                            </div>
                          ) : (
                            <span className="text-body-md text-on-background">{item.label}</span>
                          )}
                        </li>
                      ))}
                    </ol>
                  </section>
                </Reveal>
              )}

              {(() => {
                // Satu bagian media, dua judul. Pasca-acara: "Dokumentasi &
                // Materi" (recap + drive + foto). Pra-acara: "Galeri" (foto saja,
                // langka — album biasanya belum ada). Kalau tidak ada yang bisa
                // ditampilkan, tidak render apa pun.
                const showMaterials =
                  isPast && (!!event.recapVideoUrl || photos.length > 0 || !!album?.driveUrl);
                const showGallery = !isPast && photos.length > 0;
                if (!showMaterials && !showGallery) return null;
                const btn =
                  "inline-flex items-center gap-2 rounded-md px-5 py-3 text-label-caps uppercase tracking-wide transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-background";
                return (
                  <Reveal>
                    <section>
                      <h2 className="mb-6 flex items-center gap-2 text-headline-md text-on-background">
                        <Images className="text-primary-container" size={20} />{" "}
                        {showMaterials ? t("events.materials") : t("events.gallery")}
                      </h2>
                      {showMaterials && (event.recapVideoUrl || album?.driveUrl) && (
                        <div className="mb-6 flex flex-wrap gap-3">
                          {event.recapVideoUrl && (
                            <a
                              href={event.recapVideoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`${btn} bg-primary-container text-on-primary hover:bg-primary`}
                            >
                              <PlayCircle size={16} aria-hidden="true" /> {t("events.watchRecap")}
                            </a>
                          )}
                          {album?.driveUrl && (
                            <a
                              href={album.driveUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`${btn} border border-outline-variant text-on-background hover:bg-surface-container-low`}
                            >
                              <FolderOpen size={16} aria-hidden="true" /> {t("gallery.driveAll")}
                            </a>
                          )}
                        </div>
                      )}
                      {photos.length > 0 && (
                        <>
                          <GalleryLightbox
                            photos={photos.map((p) => ({
                              id: p.id,
                              imageUrl: p.imageUrl,
                              caption: p.caption ?? null,
                            }))}
                          />
                          {album && (
                            <a
                              href={`/gallery/${album.id}`}
                              className="mt-4 inline-flex items-center gap-1 text-label-caps uppercase text-primary-container transition-colors hover:text-primary"
                            >
                              {t("events.viewAlbum")} <ArrowRight size={14} />
                            </a>
                          )}
                        </>
                      )}
                    </section>
                  </Reveal>
                );
              })()}

              {isPast && (
                <Reveal>
                  <section>
                    <div className="evt-tintcard flex flex-col gap-4 rounded-lg border border-outline-variant bg-surface-container-low p-6 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h2 className="mb-1 flex items-center gap-2 text-headline-md text-on-background">
                          <ClipboardList className="text-primary-container" size={20} /> {t("events.evaluationCta")}
                        </h2>
                        <p className="text-body-md text-on-surface-variant">{t("events.evaluationNote")}</p>
                      </div>
                      <Link
                        href={`/events/${slug}/evaluasi`}
                        className="inline-flex items-center justify-center gap-2 rounded-md bg-primary-container px-5 py-3 text-label-caps uppercase tracking-wide text-on-primary transition-colors hover:bg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-low"
                      >
                        {t("events.evaluationCta")} <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    </div>
                  </section>
                </Reveal>
              )}

              {credits.length > 0 && (
                <Reveal>
                  <section>
                    <h2 className="mb-6 flex items-center gap-2 text-headline-md text-on-background">
                      <Users className="text-primary-container" size={20} /> {t("events.committee")}
                    </h2>
                    <ul className="flex flex-col gap-2">
                      {credits.map((c) => (
                        <li
                          key={c.id}
                          className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-outline-variant/50 pb-2 last:border-0"
                        >
                          <span className="text-body-md text-on-background">{c.displayName}</span>
                          {c.roleLabel && (
                            <span className="text-label-caps uppercase tracking-wide text-on-surface-variant">
                              {c.roleLabel}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                </Reveal>
              )}
            </div>

            <div className="lg:col-span-4">
              <Reveal>
                <div className="evt-tintcard deco-frame sticky top-24 flex flex-col gap-5 rounded-lg bg-surface-container-low p-6">
                {(canScan || hasEventConsoleAccess) && (
                  <div className="flex flex-col gap-2 rounded-lg border border-outline-variant bg-surface-container-lowest p-4">
                    <p className="text-label-caps uppercase tracking-wide text-on-surface-variant">Panitia</p>
                    {canScan && (
                      <Link
                        href={`/events/${slug}/scan`}
                        className="inline-flex items-center justify-center gap-2 bg-primary-container text-on-primary text-label-caps uppercase tracking-wide px-4 py-3 rounded-md hover:bg-primary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-lowest"
                      >
                        <ScanLine size={16} aria-hidden="true" /> Buka Scanner Check-in
                      </Link>
                    )}
                    {hasEventConsoleAccess && (
                      <Link
                        href={`/events/${slug}/register?practice=1`}
                        className="inline-flex items-center justify-center gap-2 border border-outline-variant text-on-background text-label-caps uppercase tracking-wide px-4 py-3 rounded-md hover:border-muted-gold hover:text-gold-ink transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-lowest"
                      >
                        <FlaskConical size={16} aria-hidden="true" /> {t("events.practice.link")}
                      </Link>
                    )}
                    {hasEventConsoleAccess && (
                      <Link
                        href={`/console/events/${event.id}`}
                        className="inline-flex items-center justify-center gap-2 border border-outline-variant text-on-background text-label-caps uppercase tracking-wide px-4 py-3 rounded-md hover:bg-surface-container-low transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-lowest"
                      >
                        <SlidersHorizontal size={16} aria-hidden="true" /> Kelola di Konsol
                      </Link>
                    )}
                  </div>
                )}
                {event.startAt && (
                  <div className="flex items-start gap-3">
                    <CalendarDays className="text-primary-container shrink-0 mt-0.5" size={18} aria-hidden="true" />
                    <div>
                       <p className="text-label-caps uppercase text-on-surface-variant mb-0.5">{t("events.dateTime")}</p>
                       <p className="text-body-md text-on-background font-semibold">
                         {new Date(event.startAt).toLocaleDateString(INTL_LOCALE[locale], { dateStyle: "full", timeZone: "Asia/Shanghai" })}
                       </p>
                       {(() => {
                         const startTime = fmtTime(new Date(event.startAt));
                         const endTime = event.endAt ? fmtTime(new Date(event.endAt)) : null;
                        if (!startTime && !endTime) return null;
                        return (
                          <p className="text-body-sm text-on-surface-variant">
                            {startTime ?? "—"}
                            {endTime ? ` – ${endTime}` : ""}
                          </p>
                        );
                      })()}
                    </div>
                  </div>
                )}
                {event.location && (
                  <div className="flex items-start gap-3">
                    <MapPin className="text-primary-container shrink-0 mt-0.5" size={18} aria-hidden="true" />
                    <div>
                      <p className="text-label-caps uppercase text-on-surface-variant mb-0.5">{t("events.location")}</p>
                      <p className="text-body-md text-on-background font-semibold">{event.location}</p>
                      {(event.locationUrl || event.locationUrl2) && (
                        <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
                          {/* Label-nya nama app, bukan "Peta 1/2" - link Amap perlu dibuka
                              lewat app Amap dkk, jadi pembaca perlu tahu app mana yang cocok
                              (form admin juga menaruh field ini dengan placeholder yang sama). */}
                          {event.locationUrl && (
                            <a
                              href={event.locationUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-body-sm text-primary-container underline underline-offset-2 hover:text-primary"
                            >
                              Amap
                            </a>
                          )}
                          {event.locationUrl2 && (
                            <a
                              href={event.locationUrl2}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-body-sm text-primary-container underline underline-offset-2 hover:text-primary"
                            >
                              Baidu Maps
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {/* Jumlah pendaftar disembunyikan: blok ini hanya tampil kalau masih ada isinya. */}
                {(event.showRegistrantCount ||
                  (isPast ? event.finalAttendeeCount != null || !!event.attendanceNote : showCategorySeats)) && (
                  <div className="flex items-start gap-3">
                    <Users className="text-primary-container shrink-0 mt-0.5" size={18} aria-hidden="true" />
                    <div className="flex-1">
                      {isPast ? (
                        <>
                          <p className="text-label-caps uppercase text-on-surface-variant mb-0.5">{t("events.attendance")}</p>
                          {(event.finalAttendeeCount != null || event.showRegistrantCount) && (
                            <p className="text-body-md text-on-background font-semibold">
                              {event.finalAttendeeCount != null
                                ? t("events.attendedCount", { count: event.finalAttendeeCount })
                                : t("events.registered", { count: registeredCount })}
                            </p>
                          )}
                          {event.attendanceNote && (
                            <p className="text-label-caps text-on-surface-variant mt-0.5">{event.attendanceNote}</p>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="text-label-caps uppercase text-on-surface-variant mb-0.5">{t("events.attendees")}</p>
                          {event.showRegistrantCount && (
                            <p className="text-body-md text-on-background font-semibold">
                              {t("events.registered", { count: registeredCount })}
                              {!showCategorySeats && event.capacity ? ` / ${event.capacity}` : ""}
                            </p>
                          )}
                          {/* Tanpa kategori berkuota/berbatas waktu: satu angka total + bar kapasitas. */}
                          {event.showRegistrantCount && !showCategorySeats && event.capacity != null && !isFull && (
                            <p className="text-label-caps text-primary-container mt-0.5">
                              {t("events.slotsLeft", { n: event.capacity - registeredCount })}
                            </p>
                          )}
                          {event.showRegistrantCount && !showCategorySeats && event.capacity != null && (
                            <div
                              className="mt-2 h-2 w-full rounded-full bg-surface-container-low overflow-hidden"
                              role="progressbar"
                              aria-label={t("events.capacityLabel")}
                              aria-valuemin={0}
                              aria-valuemax={event.capacity}
                              aria-valuenow={Math.min(registeredCount, event.capacity)}
                            >
                              <div
                                className={`h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none ${
                                  isFull ? "bg-error" : "bg-primary-container"
                                }`}
                                style={{ width: `${Math.min(100, (registeredCount / event.capacity) * 100)}%` }}
                              />
                            </div>
                          )}
                          {/* Dengan kategori (mis. NYALA Offline berkuota + Online): total cukup satu angka di atas,
                              lalu satu baris per kategori. Bar hanya untuk kategori berkuota; keterangan pendek
                              (sisa slot, tanggal tutup) hanya kalau ada isinya. */}
                          {showCategorySeats && (
                            <ul className="mt-3 flex flex-col gap-3">
                              {seats.feeOptions.map((o) => {
                                const note = o.isClosed
                                  ? t("events.categoryClosed")
                                  : o.isFull
                                    ? t("events.quotaFull")
                                    : [
                                        event.showRegistrantCount && o.remaining != null ? t("events.slotsLeft", { n: o.remaining }) : null,
                                        o.registrationDeadline
                                          ? t("events.categoryCloses", {
                                              date: new Date(o.registrationDeadline).toLocaleDateString(INTL_LOCALE[locale], {
                                                day: "numeric",
                                                month: "short",
                                                timeZone: "Asia/Shanghai",
                                              }),
                                            })
                                          : null,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ");
                                return (
                                  <li key={o.id} className="flex flex-col gap-1.5">
                                    <div className="flex items-baseline justify-between gap-3 text-body-md">
                                      <span className="font-medium text-on-background">{o.label}</span>
                                      {event.showRegistrantCount && (
                                        <span className="tabular-nums text-on-surface-variant">
                                          {o.quota != null ? `${o.registered} / ${o.quota}` : t("events.registered", { count: o.registered })}
                                        </span>
                                      )}
                                    </div>
                                    {event.showRegistrantCount && o.quota != null && (
                                      <div
                                        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-low"
                                        role="progressbar"
                                        aria-label={`${t("events.capacityLabel")}: ${o.label}`}
                                        aria-valuemin={0}
                                        aria-valuemax={o.quota}
                                        aria-valuenow={Math.min(o.registered, o.quota)}
                                      >
                                        <div
                                          className={`h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none ${
                                            o.isFull ? "bg-error" : "bg-primary-container"
                                          }`}
                                          style={{ width: `${Math.min(100, (o.registered / o.quota) * 100)}%` }}
                                        />
                                      </div>
                                    )}
                                    {note && (
                                      <p className={`text-body-sm ${o.isFull || o.isClosed ? "text-error" : "text-on-surface-variant"}`}>
                                        {note}
                                      </p>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
                {!isPast && event.registrationDeadline && (
                  <p className="text-label-caps text-on-surface-variant">
                    {t("events.regDeadline", {
                      date: new Date(event.registrationDeadline).toLocaleDateString(INTL_LOCALE[locale], {
                        dateStyle: "long",
                        timeZone: "Asia/Shanghai",
                      }),
                    })}
                  </p>
                )}

                <div className="border-t border-outline-variant pt-5" role="status" aria-live="polite">
                  {isPast ? (
                    <div className="flex flex-col gap-3">
                      {alreadyRegistered && (
                        <a
                          href={`/events/${slug}/ticket`}
                          className="deco-btn w-full inline-flex items-center justify-center gap-2 bg-accent text-on-accent text-label-caps uppercase px-6 py-4 rounded-md hover:brightness-95 transition-[filter] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-low"
                        >
                          <Ticket size={18} aria-hidden="true" /> {t("events.myTicket")}
                        </a>
                      )}
                      <p className="flex items-center justify-center gap-2 text-body-md text-on-surface-variant text-center bg-surface-container-low rounded-md px-4 py-3">
                        <PartyPopper size={16} aria-hidden="true" /> {t("events.endedNote")}
                      </p>
                    </div>
                  ) : (
                   <>
                  {needsSensusFirst ? (
                    <>
                      <p className="text-label-caps text-on-surface-variant mb-3 text-center">
                        {t("events.sensusRequiredNote")}
                      </p>
                      <p className="text-body-md text-on-surface-variant text-center mb-4">
                        {t("events.sensusCompleteMsg")}
                      </p>
                      <Link
                        href={`/sensus?returnTo=${encodeURIComponent(`/events/${slug}`)}`}
                        className="deco-btn w-full inline-flex items-center justify-center gap-2 bg-accent text-on-accent text-label-caps uppercase px-6 py-4 rounded-md hover:brightness-95 transition-[filter] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-low"
                      >
                        <ListChecks size={18} aria-hidden="true" /> {t("events.fillSensus")}
                      </Link>
                    </>
                  ) : alreadyRegistered ? (
                    <a
                      href={`/events/${slug}/ticket`}
                      className="deco-btn w-full inline-flex items-center justify-center gap-2 bg-accent text-on-accent text-label-caps uppercase px-6 py-4 rounded-md hover:brightness-95 transition-[filter] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-low"
                    >
                      <Ticket size={18} aria-hidden="true" /> {t("events.myTicket")}
                    </a>
                  ) : canRegister ? (
                    <Link
                      href={
                        session?.user?.id
                          ? `/events/${slug}/register`
                          : `/login?returnTo=${encodeURIComponent(`/events/${slug}/register`)}`
                      }
                      className="deco-btn w-full inline-flex items-center justify-center gap-2 bg-accent text-on-accent text-label-caps uppercase px-6 py-4 rounded-md hover:brightness-95 transition-[filter] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2 focus-visible:ring-offset-surface-container-low"
                    >
                      {session?.user?.id ? (
                        <>
                          {t("events.registerNow")} <ArrowRight size={18} aria-hidden="true" />
                        </>
                      ) : (
                        <>
                          <ArrowRight size={18} aria-hidden="true" /> {t("events.loginToRegister")}
                        </>
                      )}
                    </Link>
                  ) : (
                    <p className="flex items-center justify-center gap-2 text-body-md text-on-surface-variant text-center bg-surface-container-low rounded-md px-4 py-3">
                      {isFull ? (
                        <>
                          <Users size={16} aria-hidden="true" /> {t("events.full")}
                        </>
                      ) : deadlinePassed ? (
                        <>
                          <CalendarX size={16} aria-hidden="true" /> {t("events.deadlinePassed")}
                        </>
                      ) : (
                        t("events.notOpen")
                      )}
                    </p>
                  )}
                   </>
                  )}
                </div>
                {/* Panitia acara ini: tautan ke tiket kepanitiaan (QR absensi)
                    selalu tampil — lepas dari apakah pendaftaran volunteer publik
                    dibuka. Tanpa ini, panitia acara yang kepanitiaannya tertutup
                    (mis. WIF, panitianya via SK) tidak punya jalan ke QR absensinya
                    dari halaman acara. */}
                {myCommitteeRole && event.status === "published" && !isPast && (
                  <div className="border-t border-outline-variant pt-5 flex flex-col gap-3">
                    <p className="flex items-start gap-2 text-body-md text-on-background bg-surface-container-low rounded-md px-4 py-3">
                      <BadgeCheck size={18} className="text-primary-container shrink-0 mt-0.5" aria-hidden />
                      <span>
                        Kamu tercatat sebagai panitia acara ini
                        {myCommitteeRole.divisionName ? ` — ${COMMITTEE_ROLE_LABEL[myCommitteeRole.role] ?? myCommitteeRole.role} ${myCommitteeRole.divisionName}` : ""}.
                        {event.volunteerSignupOpen ? " Tidak perlu mendaftar volunteer lagi." : ""}
                      </span>
                    </p>
                    <Link
                      href={`/events/${slug}/committee`}
                      className="self-start inline-flex items-center justify-center gap-2 bg-secondary-container text-on-secondary-container text-label-caps uppercase tracking-wide px-6 py-3 rounded-md hover:bg-secondary transition-colors"
                    >
                      <Ticket size={16} aria-hidden /> Tiket Kepanitiaan (QR Absensi)
                    </Link>
                  </div>
                )}
                {event.volunteerSignupOpen && event.status === "published" && !isPast && !myCommitteeRole && (
                  <div className="border-t border-outline-variant pt-5">
                    {volunteerFlag === "committee" ? (
                      <p className="flex items-start gap-2 text-body-md text-on-background bg-surface-container-low rounded-md px-4 py-3">
                        <BadgeCheck size={18} className="text-primary-container shrink-0 mt-0.5" aria-hidden />
                        <span>Lamaran tidak terkirim — email ini sudah tercatat sebagai panitia acara ini. Hubungi admin bila ada kekeliruan.</span>
                      </p>
                    ) : volunteerFlag === "sent" ? (
                      <p className="flex items-center gap-2 text-body-md text-on-background bg-surface-container-low rounded-md px-4 py-3">
                        <PartyPopper size={18} className="text-primary-container shrink-0" aria-hidden />
                        <span>Lamaran volunteer terkirim! Panitia akan menghubungimu lewat email.</span>
                      </p>
                    ) : (
                      <>
                        <p className="text-label-caps uppercase tracking-wide text-primary-container mb-1">Jadi Volunteer</p>
                        <p className="text-body-sm text-on-surface-variant mb-3">
                          Butuh orang? Daftarkan dirimu membantu acara ini — tidak harus anggota PPIT.
                        </p>
                        <form action={applyAsVolunteer} className="flex flex-col gap-2">
                          <input type="hidden" name="eventId" value={event.id} />
                          <input type="hidden" name="slug" value={slug} />
                          <input name="fullName" required placeholder="Nama lengkap *" aria-label="Nama lengkap" className="bg-soft-gray rounded-md p-2.5 text-body-md" />
                          <input name="email" type="email" required placeholder="Email * (untuk akun portal)" aria-label="Email" className="bg-soft-gray rounded-md p-2.5 text-body-md" />
                          <input name="whatsapp" placeholder="WhatsApp / WeChat (opsional)" aria-label="WhatsApp atau WeChat" className="bg-soft-gray rounded-md p-2.5 text-body-md" />
                          <Select name="divisionId" defaultValue="" aria-label="Divisi yang diminati" className="w-full">
                            <option value="">Divisi yang diminati — bebas</option>
                            {volunteerOptions.map((label, i) => (
                              <option key={volunteerDivisions[i].id} value={volunteerDivisions[i].id}>{label}</option>
                            ))}
                          </Select>
                          <button
                            type="submit"
                            className="w-full inline-flex items-center justify-center gap-2 bg-secondary-container text-on-secondary-container text-label-caps uppercase tracking-wide px-6 py-3 rounded-md hover:bg-secondary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                          >
                            Kirim Lamaran Volunteer
                          </button>
                        </form>
                      </>
                    )}
                  </div>
                )}
              </div>
            </Reveal>
          </div>
        </div>

        {related.length > 0 && (
          <section className="mt-20 pt-12 border-t border-outline-variant">
            <Reveal>
              <h2 className="text-headline-lg text-on-background mb-8">{t("events.others")}</h2>
            </Reveal>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {related.map((e, i) => (
                <EventCard
                  key={e.id}
                  index={i}
                  isPast={e.startAt ? new Date(e.startAt) < now : false}
                  event={{
                    id: e.id,
                    slug: e.slug,
                    title: e.title,
                    coverImageUrl: e.coverImageUrl,
                    category: e.category,
                    startAt: e.startAt,
                    location: e.location,
                  }}
                />
              ))}
            </div>
          </section>
        )}
        </main>

        <SiteFooter />
      </div>
    </div>
  );
}
