"use server";

import { eq, and, or, ilike, isNotNull, isNull, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { db } from "@/db";
import { events, eventRegistrations, eventQuestions, eventCommittee, eventFeeOptions, eventDivisions, eventResponsibleDepartments, departments, departmentMembers, galleryAlbums, roles, users, sensusProfiles } from "@/db/schema";
import { hasModuleAccess } from "@/lib/admin-scope";
import { getEventAccess, requireEventCapability } from "@/lib/event-access";
import { HIDDEN_EVENT_STATUSES, isReleaseTransition } from "@/lib/event-capabilities";
import { logEventAudit } from "@/lib/event-audit";
import { UUID_RE } from "@/lib/uuid";
import { createTemplatedNotification } from "@/lib/notifications";
import { issueParticipantCertificateIfEligible } from "@/lib/certificate-issuing";
import { checkInBlockReason, checkInClosedReason, type CheckInBlock } from "@/lib/event-checkin";
import { WIF_2026_KELOMPOK, normalizeNameForKelompok } from "@/lib/wif-2026-kelompok";
import { sanitizeDescriptionHtml } from "@/lib/sanitize-description-html";
import { scheduleLiveSheetSync } from "@/lib/live-sheets";
import { parseChinaLocalInput } from "@/lib/datetime";

function slugify(title: string) {
  return (
    title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") +
    "-" +
    Math.random().toString(36).slice(2, 6)
  );
}

// Shared by createEvent/updateEvent so the two forms can't drift on what
// counts as a valid fee. Blank = amount not decided yet (fine, isPaid can
// still be true); anything present must be a non-negative whole number.
function parseFeeCny(formData: FormData): number | null {
  const raw = String(formData.get("feeCny") ?? "").trim();
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error("Biaya harus berupa angka >= 0");
  return Math.round(parsed);
}

// Warna halaman acara: hanya HEX #rrggbb yang diterima, apa pun selain itu jadi
// null (dipakai di <style> yang di-inline; validasi ini yang menjaga tidak ada
// yang bisa menyuntik CSS lewat kolom warna).
function parseHex(formData: FormData, key: string): string | null {
  const v = String(formData.get(key) ?? "").trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

// Kehadiran final pasca-acara: diketik manual (Zoom/webinar sering tanpa
// pendaftaran portal). Kosong = null (halaman pakai angka terdaftar seperti
// biasa); apa pun yang diisi harus bilangan cacah non-negatif dan muat di
// kolom `integer` Postgres (batas atas 2^31-1) — kalau tidak, insert-nya
// gagal di level DB dan seluruh simpanan admin hilang.
function parseFinalAttendeeCount(formData: FormData): number | null {
  const raw = String(formData.get("finalAttendeeCount") ?? "").trim();
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2_147_483_647) {
    throw new Error("Jumlah kehadiran harus berupa angka bulat antara 0 dan 2.147.483.647");
  }
  return parsed;
}

// Inline-validation shape shared by console event forms - mirrors
// ShortLinkFormState in short-links.ts.
export type EventFormState = { error?: string };

export async function createEvent(_prev: EventFormState, formData: FormData): Promise<EventFormState> {
  // Semua pengurus kabinet boleh membuat draf. Hanya BPH Kabinet yang acaranya
  // otomatis disetujui dan boleh langsung menjadwalkan rilis.
  const session = await auth();
  if (!session?.user?.id || !session.user.canCreateEvent) throw new Error("Forbidden");
  const actorId = session.user.id;
  const isFull = session.user.adminScope === "full";
  const title = String(formData.get("title") ?? "").trim();
  if (!title) return { error: "Judul wajib diisi." };
  // Same fee rule as updateEvent's parseFeeCny, but returned inline instead of
  // thrown - a thrown Error here would wipe everything the admin just typed.
  const rawFee = String(formData.get("feeCny") ?? "").trim();
  if (rawFee && (!Number.isFinite(Number(rawFee)) || Number(rawFee) < 0)) {
    return { error: "Biaya harus berupa angka >= 0" };
  }
  const locationUrlRaw = String(formData.get("locationUrl") ?? "").trim();
  const locationUrl2Raw = String(formData.get("locationUrl2") ?? "").trim();
  if (locationUrlRaw && !isValidHttpUrl(locationUrlRaw)) {
    return { error: "Link lokasi harus diawali http:// atau https://" };
  }
  if (locationUrl2Raw && !isValidHttpUrl(locationUrl2Raw)) {
    return { error: "Link lokasi (2) harus diawali http:// atau https://" };
  }
  const startAt = parseChinaLocalInput(formData.get("startAt"));
  const endAt = parseChinaLocalInput(formData.get("endAt"));
  // Waktu selesai dipakai kunci kepanitiaan (isCommitteeLocked) dan status
  // "sudah lewat"; selesai sebelum mulai membuat keduanya salah hitung.
  if (startAt && endAt && endAt <= startAt) {
    return { error: "Waktu selesai harus setelah waktu mulai." };
  }

  const scheduledPublishAt = isFull ? parseChinaLocalInput(formData.get("scheduledPublishAt")) : null;
  // "intent=draft" forces a plain draft even when a publish schedule is set;
  // otherwise a set schedule keeps the event in 'scheduled' (hidden) state.
  const intent = String(formData.get("intent") ?? "schedule");
  const status: (typeof events.status.enumValues)[number] =
    intent === "draft" ? "draft" : scheduledPublishAt ? "scheduled" : "draft";

  const [created] = await db
    .insert(events)
    .values({
      title,
      slug: slugify(title),
      description: String(formData.get("description") ?? "").trim() || null,
      category: String(formData.get("category") ?? "").trim() || null,
      location: String(formData.get("location") ?? "").trim() || null,
      locationUrl: locationUrlRaw || null,
      locationUrl2: locationUrl2Raw || null,
      coverImageUrl: String(formData.get("coverImageUrl") ?? "").trim() || null,
      startAt,
      endAt,
      registrationDeadline: parseChinaLocalInput(formData.get("registrationDeadline")),
      earlyBirdUntil: parseChinaLocalInput(formData.get("earlyBirdUntil")),
      capacity: formData.get("capacity") ? Number(formData.get("capacity")) : null,
      requiresSensus: formData.get("requiresSensus") === "on",
      requiresBiodata: formData.get("requiresBiodata") === "on",
      confirmationInfo: String(formData.get("confirmationInfo") ?? "").trim() || null,
      agenda: String(formData.get("agenda") ?? "").trim() || null,
      status,
      scheduledPublishAt,
      createdBy: actorId,
      approvedAt: isFull ? new Date() : null,
      approvedBy: isFull ? actorId : null,
      isPaid: formData.get("isPaid") === "on",
      feeCny: parseFeeCny(formData),
      paymentInstructions: String(formData.get("paymentInstructions") ?? "").trim() || null,
      paymentQrUrl: String(formData.get("paymentQrUrl") ?? "").trim() || null,
      alipayUid: String(formData.get("alipayUid") ?? "").trim() || null,
      certificateForParticipants: formData.get("certificateForParticipants") === "on",
      certificateRequiresAttendance: formData.get("certificateRequiresAttendance") === "on",
      evaluationAllowsAnonymous: formData.get("evaluationAllowsAnonymous") === "on",
      volunteerSignupOpen: formData.get("volunteerSignupOpen") === "on",
      themeBg: parseHex(formData, "themeBg"),
      themeAccent: parseHex(formData, "themeAccent"),
      themeAccent2: parseHex(formData, "themeAccent2"),
    })
    .returning();

  // Divisi Penanggung Jawab (opsional dari form buat acara). Divalidasi ke
  // tabel departments supaya id karangan tidak jadi FK error; baris PJ-lah yang
  // memberi divisi itu akses otomatis ke acara ini (event-access.ts).
  // Non-full admin hanya boleh menandai divisinya sendiri: baris PJ memberi
  // akses ke acara, dan mengubahnya untuk divisi lain adalah hak full admin
  // (lihat setEventResponsibleDepartments). Pengurus tanpa modul Kegiatan tidak
  // boleh menandai sama sekali: baris PJ juga membuka Oprek BPH bagi koordinator
  // divisi itu (getCoordinatorEventIds), padahal acaranya belum disetujui.
  const requestedDeptIds = hasModuleAccess(session.user.adminScope ?? null, "events")
    ? formData
        .getAll("departmentId")
        .map((v) => String(v))
        .filter((v) => UUID_RE.test(v))
    : [];
  if (requestedDeptIds.length > 0) {
    const validDepts = await db
      .select({ id: departments.id })
      .from(departments)
      .where(
        and(
          inArray(departments.id, requestedDeptIds),
          isFull
            ? undefined
            : inArray(
                departments.id,
                db
                  .select({ id: departmentMembers.departmentId })
                  .from(departmentMembers)
                  .where(eq(departmentMembers.userId, actorId)),
              ),
        ),
      );
    if (validDepts.length > 0) {
      await db
        .insert(eventResponsibleDepartments)
        .values(validDepts.map((d) => ({ eventId: created.id, departmentId: d.id })))
        .onConflictDoNothing();
    }
  }

  redirect(`/console/events/${created.id}`);
}

// Form edit acara dipecah per kartu di panel admin, masing-masing hanya
// menulis kolomnya sendiri (kartu lain tidak ikut tertimpa saat disimpan):
// - tab Acara: Info Acara (updateEventInfo) dan Deskripsi & Agenda (updateEventContent)
// - tab Formulir: Aturan Pendaftaran (updateEventRegistrationRules), Biaya &
//   Pembayaran (updateEventPayment), Setelah Mendaftar (updateEventAfterRegister)
// - tab Panitia: saklar volunteer (updateEventVolunteerSignup)
// - tab Pasca-Acara: Setelah Acara (updateEventPostReport)
// Wewenang per kartu lihat event-capabilities.ts. Status/publikasi lewat setEventStatus.

async function revalidateEventPaths(id: string, slug?: string | null) {
  revalidatePath(`/console/events/${id}`);
  if (slug) revalidatePath(`/events/${slug}`);
}

/** Kartu Info Acara (tab Acara): identitas, waktu, kapasitas, tampilan, jadwal rilis. */
export async function updateEventInfo(id: string, formData: FormData) {
  const access = await requireEventCapability(id, "event.editInfo");
  const title = String(formData.get("title") ?? "").trim();
  if (!title) throw new Error("Judul wajib diisi");
  const locationUrlRaw = String(formData.get("locationUrl") ?? "").trim();
  const locationUrl2Raw = String(formData.get("locationUrl2") ?? "").trim();
  if (locationUrlRaw && !isValidHttpUrl(locationUrlRaw)) {
    throw new Error("Link lokasi harus diawali http:// atau https://");
  }
  if (locationUrl2Raw && !isValidHttpUrl(locationUrl2Raw)) {
    throw new Error("Link lokasi (2) harus diawali http:// atau https://");
  }
  const startAt = parseChinaLocalInput(formData.get("startAt"));
  const endAt = parseChinaLocalInput(formData.get("endAt"));
  if (startAt && endAt && endAt <= startAt) {
    throw new Error("Waktu selesai harus setelah waktu mulai.");
  }

  const [before] = await db
    .select({ status: events.status, slug: events.slug, scheduledPublishAt: events.scheduledPublishAt, approvedAt: events.approvedAt })
    .from(events)
    .where(eq(events.id, id));

  // Jadwal rilis adalah cara lain menerbitkan, jadi tunduk pada izin yang sama.
  // Tanpa izin, nilai kiriman diabaikan dan jadwal lama dibiarkan.
  const scheduledPublishAt = !access.canRelease
    ? before?.scheduledPublishAt ?? null
    : parseChinaLocalInput(formData.get("scheduledPublishAt"));

  await db
    .update(events)
    .set({
      title,
      category: String(formData.get("category") ?? "").trim() || null,
      location: String(formData.get("location") ?? "").trim() || null,
      locationUrl: locationUrlRaw || null,
      locationUrl2: locationUrl2Raw || null,
      coverImageUrl: String(formData.get("coverImageUrl") ?? "").trim() || null,
      startAt,
      endAt,
      capacity: formData.get("capacity") ? Number(formData.get("capacity")) : null,
      scheduledPublishAt,
      themeBg: parseHex(formData, "themeBg"),
      themeAccent: parseHex(formData, "themeAccent"),
      themeAccent2: parseHex(formData, "themeAccent2"),
    })
    .where(eq(events.id, id));

  // Jadwal rilis diisi tapi acara masih draft -> "scheduled" supaya publik-nya
  // rilis otomatis saat waktunya tiba. Kebalikannya juga: jadwal dikosongkan
  // pada acara "scheduled" -> kembali "draft", supaya tidak nyangkut selamanya
  // (publishDueEvents menyaring scheduledPublishAt is not null).
  if (access.canRelease && scheduledPublishAt && before?.status === "draft") {
    // BPH Kabinet yang menjadwalkan acara sekaligus menyetujuinya.
    const stamp = access.isFullAdmin && !before.approvedAt ? { approvedAt: new Date(), approvedBy: access.session.user.id } : {};
    await db.update(events).set({ status: "scheduled", ...stamp }).where(eq(events.id, id));
  } else if (!scheduledPublishAt && before?.status === "scheduled") {
    await db.update(events).set({ status: "draft" }).where(eq(events.id, id));
  }

  await revalidateEventPaths(id, before?.slug);
}

/** Kartu Aturan Pendaftaran (tab Formulir): siapa boleh daftar dan apa yang ditanyakan sistem. */
export async function updateEventRegistrationRules(id: string, formData: FormData) {
  await requireEventCapability(id, "event.editInfo");
  const [before] = await db.select({ slug: events.slug }).from(events).where(eq(events.id, id));
  await db
    .update(events)
    .set({
      requiresSensus: formData.get("requiresSensus") === "on",
      requiresBiodata: formData.get("requiresBiodata") === "on",
      offersAttendanceMode: formData.get("offersAttendanceMode") === "on",
      askBranch: formData.get("askBranch") === "on",
      showRegistrantCount: formData.get("showRegistrantCount") === "on",
      registrationDeadline: parseChinaLocalInput(formData.get("registrationDeadline")),
    })
    .where(eq(events.id, id));
  await revalidateEventPaths(id, before?.slug);
}

/** Kartu Biaya & Pembayaran (tab Formulir): HTM, early bird, instruksi, QR bayar. */
export async function updateEventPayment(id: string, formData: FormData) {
  await requireEventCapability(id, "event.editInfo");
  const [before] = await db.select({ slug: events.slug }).from(events).where(eq(events.id, id));
  const isPaid = formData.get("isPaid") === "on";
  await db
    .update(events)
    .set({
      isPaid,
      feeCny: parseFeeCny(formData),
      earlyBirdUntil: parseChinaLocalInput(formData.get("earlyBirdUntil")),
      paymentInstructions: String(formData.get("paymentInstructions") ?? "").trim() || null,
      paymentQrUrl: String(formData.get("paymentQrUrl") ?? "").trim() || null,
      alipayUid: String(formData.get("alipayUid") ?? "").trim() || null,
    })
    .where(eq(events.id, id));

  // An event can go free -> paid after people already registered (fee often
  // isn't known until a sponsor is confirmed). Anyone still "not_required"
  // now owes money and needs to show up in the verification queue. Only widens
  // tracking, never narrows it.
  if (isPaid) {
    await db
      .update(eventRegistrations)
      .set({ paymentStatus: "unpaid" })
      .where(and(eq(eventRegistrations.eventId, id), eq(eventRegistrations.paymentStatus, "not_required")));
  }

  await revalidateEventPaths(id, before?.slug);
}

/** Saklar pendaftaran volunteer publik (tab Panitia). */
export async function updateEventVolunteerSignup(id: string, formData: FormData) {
  await requireEventCapability(id, "event.editInfo");
  const [before] = await db.select({ slug: events.slug }).from(events).where(eq(events.id, id));
  await db
    .update(events)
    .set({ volunteerSignupOpen: formData.get("volunteerSignupOpen") === "on" })
    .where(eq(events.id, id));
  await revalidateEventPaths(id, before?.slug);
}

/** Aturan sertifikat & evaluasi, di tab Pasca-Acara. Wewenang yang sama dengan kartu Info Acara (event.editInfo). */
export async function updateEventCertificateSettings(id: string, formData: FormData) {
  await requireEventCapability(id, "event.editInfo");
  const [before] = await db.select({ slug: events.slug }).from(events).where(eq(events.id, id));
  await db
    .update(events)
    .set({
      certificateForParticipants: formData.get("certificateForParticipants") === "on",
      certificateRequiresAttendance: formData.get("certificateRequiresAttendance") === "on",
      evaluationAllowsAnonymous: formData.get("evaluationAllowsAnonymous") === "on",
    })
    .where(eq(events.id, id));
  await revalidateEventPaths(id, before?.slug);
}

/** URL gambar QR yang dirender sebagai <img> di tiket: hanya https:// atau path situs, selain itu dibuang. */
function imageUrlOrNull(value: FormDataEntryValue | null): string | null {
  const v = String(value ?? "").trim();
  return v.startsWith("https://") || (v.startsWith("/") && !v.startsWith("//")) ? v : null;
}

/** Kartu Deskripsi & Agenda (tab Acara). Fitur DASAR panitia. */
export async function updateEventContent(id: string, formData: FormData) {
  await requireEventCapability(id, "event.editContent");
  const [before] = await db.select({ slug: events.slug }).from(events).where(eq(events.id, id));
  await db
    .update(events)
    .set({
      description: String(formData.get("description") ?? "").trim() || null,
      // Disanitasi lagi di sini walau EventDescriptionEditor cuma pernah
      // mengirim HTML dari toolbarnya sendiri - server action tidak boleh
      // percaya begitu saja formData datang dari UI yang dia kira dipakai.
      // Sanitasi KEDUA (defense in depth) ada tepat sebelum render di halaman
      // publik - lihat descriptionHtml di events/[slug]/page.tsx.
      descriptionHtml: (() => {
        const raw = String(formData.get("descriptionHtml") ?? "").trim();
        if (!raw) return null;
        const clean = sanitizeDescriptionHtml(raw);
        // TipTap prints an empty doc as "<p></p>" - treat that the same as
        // no content, matching how a blank plain description saves as null.
        return /^(<p><\/p>\s*)+$/.test(clean) ? null : clean;
      })(),
      agenda: String(formData.get("agenda") ?? "").trim() || null,
    })
    .where(eq(events.id, id));
  await revalidateEventPaths(id, before?.slug);
}

/** Kartu Setelah Mendaftar (tab Formulir): info dan QR yang tampil di tiket. Fitur DASAR panitia. */
export async function updateEventAfterRegister(id: string, formData: FormData) {
  await requireEventCapability(id, "event.editContent");
  const [before] = await db.select({ slug: events.slug }).from(events).where(eq(events.id, id));
  await db
    .update(events)
    .set({
      confirmationInfo: String(formData.get("confirmationInfo") ?? "").trim() || null,
      confirmationContactQr1Url: String(formData.get("confirmationContactQr1Url") ?? "").trim() || null,
      confirmationContactQr2Url: String(formData.get("confirmationContactQr2Url") ?? "").trim() || null,
      groupQrOnlineUrl: imageUrlOrNull(formData.get("groupQrOnlineUrl")),
      groupQrOfflineUrl: imageUrlOrNull(formData.get("groupQrOfflineUrl")),
    })
    .where(eq(events.id, id));
  await revalidateEventPaths(id, before?.slug);
}

/** Bagian 4: kehadiran final + dokumentasi pasca-acara. Fitur DASAR panitia. */
export async function updateEventPostReport(id: string, formData: FormData) {
  await requireEventCapability(id, "event.postEventReport");
  const recapVideoRaw = String(formData.get("recapVideoUrl") ?? "").trim();
  if (recapVideoRaw && !isValidHttpUrl(recapVideoRaw)) {
    throw new Error("Link video recap harus diawali http:// atau https://");
  }
  const [before] = await db.select({ slug: events.slug }).from(events).where(eq(events.id, id));

  await db
    .update(events)
    .set({
      finalAttendeeCount: parseFinalAttendeeCount(formData),
      attendanceNote: String(formData.get("attendanceNote") ?? "").trim() || null,
      recapVideoUrl: recapVideoRaw || null,
    })
    .where(eq(events.id, id));

  // Album dokumentasi: galleryAlbums.eventId adalah tautannya. "" = lepas tautan;
  // UUID valid = tautkan; nilai lain = jangan sentuh (mencegah error sintaks
  // UUID Postgres menggagalkan aksi). Penautan HANYA menerima album yang belum
  // tertaut atau sudah milik acara ini — tanpa ini panitia mana pun bisa
  // "mencuri" album acara lain dengan mem-POST UUID-nya.
  const albumIdRaw = String(formData.get("documentationAlbumId") ?? "").trim();
  if (albumIdRaw === "" || UUID_RE.test(albumIdRaw)) {
    await db.update(galleryAlbums).set({ eventId: null }).where(eq(galleryAlbums.eventId, id));
    if (albumIdRaw) {
      await db
        .update(galleryAlbums)
        .set({ eventId: id })
        .where(and(eq(galleryAlbums.id, albumIdRaw), or(isNull(galleryAlbums.eventId), eq(galleryAlbums.eventId, id))));
    }
  }

  await revalidateEventPaths(id, before?.slug);
  revalidatePath("/console/content");
  revalidatePath("/gallery");
}

// Quick status change from the event list (e.g. a "Jadikan Draft" button).
// Accepts FormData so it can be wired directly to a <form action> without .bind().
export async function setEventStatus(formData: FormData) {
  const id = String(formData.get("eventId") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!id || !status) throw new Error("eventId dan status wajib diisi");

  const [before] = await db
    .select({ status: events.status, slug: events.slug, approvedAt: events.approvedAt })
    .from(events)
    .where(eq(events.id, id));

  // "Buka / tutup pendaftaran" = tukar published <-> registration_closed. Itu
  // fitur DASAR panitia (event.registrationToggle). Perubahan status lain
  // (rilis, jadwalkan, selesai, batal) tetap wewenang BPH Panitia (event.publish).
  const isRegistrationToggle =
    (before?.status === "published" && status === "registration_closed") ||
    (before?.status === "registration_closed" && status === "published");
  const { session, canRelease, isFullAdmin } = await requireEventCapability(
    id,
    isRegistrationToggle ? "event.registrationToggle" : "event.publish",
  );
  const actorId = session.user.id;

  // Selain buka/tutup pendaftaran, status baru boleh berubah setelah disetujui BPH Kabinet.
  // Ini sengaja menahan "cancelled" juga: halaman publik acara batal tetap bisa dibuka lewat tautan.
  if (!isRegistrationToggle && !canRelease) throw new Error("Acara ini belum disetujui BPH Kabinet.");
  // Kalau BPH sendiri yang menerbitkan, itu sekaligus persetujuannya.
  const stamp =
    isFullAdmin && before && !before.approvedAt && isReleaseTransition(before.status, status)
      ? { approvedAt: new Date(), approvedBy: actorId }
      : {};

  await db
    .update(events)
    .set({ status: status as (typeof events.status.enumValues)[number], ...stamp })
    .where(eq(events.id, id));

  const auditAction =
    status === "published" && before?.status !== "published"
      ? "event.published"
      : before?.status === "published" && HIDDEN_EVENT_STATUSES.includes(status)
        ? "event.unpublished"
        : "event.status";
  await logEventAudit(actorId, id, auditAction, { before: { status: before?.status }, after: { status } });

  // Menandai acara Selesai TIDAK lagi menerbitkan sertifikat otomatis: sertifikat
  // tidak boleh terbit tanpa tautan berkas, dan tautannya per orang, jadi
  // penerbitannya dilakukan panitia di section "Sertifikat" konsol acara.
  revalidatePath("/console/events");
  revalidatePath(`/console/events/${id}`);
  if (before?.slug) revalidatePath(`/events/${before.slug}`);
}

// ---------- Persetujuan BPH Kabinet ----------

// Hanya BPH sungguhan yang dikabari. Divisi Teknologi juga boleh memutuskan
// (adminScope "full"), tapi bukan pemilik keputusan ini.
async function notifyBphOfApprovalRequest(eventId: string, eventTitle: string, requester: { id: string; name?: string | null }) {
  const bph = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(roles.accessTier, "full"), eq(users.status, "active")));
  const results = await Promise.allSettled(
    bph
      .filter((user) => user.id !== requester.id)
      .map((user) =>
        createTemplatedNotification({
          userId: user.id,
          templateKey: "event_approval_requested",
          variables: { eventTitle, requesterName: requester.name || "Seorang pengurus" },
          relatedEntityType: "event_approval",
          relatedEntityId: eventId,
        }),
      ),
  );
  // Pengajuannya sudah tersimpan dan tampil di antrean, jadi notifikasi gagal tidak membatalkannya.
  for (const result of results) {
    if (result.status === "rejected") console.error("[event-approval] notify failed:", result.reason);
  }
}

export async function requestEventApproval(formData: FormData) {
  const eventId = String(formData.get("eventId") ?? "");
  if (!UUID_RE.test(eventId)) throw new Error("Acara tidak valid.");
  const { session } = await requireEventCapability(eventId, "event.publish");

  const [requested] = await db
    .update(events)
    .set({ approvalRequestedAt: new Date(), approvalRequestedBy: session.user.id })
    .where(and(eq(events.id, eventId), eq(events.status, "draft"), isNull(events.approvedAt), isNull(events.approvalRequestedAt)))
    .returning({ title: events.title });
  // Sudah diajukan atau sudah disetujui (klik ganda, tab lama): tidak ada yang perlu dilakukan.
  if (!requested) return;

  await logEventAudit(session.user.id, eventId, "event.approval_requested");
  await notifyBphOfApprovalRequest(eventId, requested.title, session.user);
  revalidatePath(`/console/events/${eventId}`);
  revalidatePath("/console/events");
  revalidatePath("/console");
}

// Tombol di formnya mengirim decision=approve atau decision=reject. Menolak wajib
// beralasan karena alasannya diteruskan ke pengaju lewat notifikasi.
export async function reviewEventApproval(formData: FormData) {
  const eventId = String(formData.get("eventId") ?? "");
  if (!UUID_RE.test(eventId)) throw new Error("Acara tidak valid.");
  const { session } = await requireEventCapability(eventId, "event.approve");

  const decision = String(formData.get("decision") ?? "");
  if (decision !== "approve" && decision !== "reject") throw new Error("Keputusan tidak valid.");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
  if (decision === "reject" && reason.length < 3) throw new Error("Tulis alasan penolakan supaya pengaju tahu kenapa.");

  const pending = and(eq(events.id, eventId), eq(events.status, "draft"), isNull(events.approvedAt), isNotNull(events.approvalRequestedAt));
  const [row] = await db.select({ title: events.title, requestedBy: events.approvalRequestedBy }).from(events).where(pending);
  // Pengajuan dibaca dulu karena menolak mengosongkan kolom pengaju. Syaratnya diulang saat
  // menulis: kalau dua BPH memutuskan bersamaan, hanya yang pertama yang berlaku dan memberi kabar.
  const approve = decision === "approve";
  const [decided] = row
    ? await db
        .update(events)
        .set(approve ? { approvedAt: new Date(), approvedBy: session.user.id } : { approvalRequestedAt: null, approvalRequestedBy: null })
        .where(pending)
        .returning({ id: events.id })
    : [];

  if (decided) {
    await logEventAudit(session.user.id, eventId, approve ? "event.approved" : "event.approval_rejected", approve ? undefined : { after: { reason } });
    try {
      await createTemplatedNotification({
        userId: row.requestedBy,
        templateKey: approve ? "event_approval_approved" : "event_approval_rejected",
        variables: approve ? { eventTitle: row.title } : { eventTitle: row.title, reasonLine: ` Alasan: ${reason}` },
        relatedEntityType: "event_approval",
        relatedEntityId: eventId,
      });
    } catch (err) {
      // Keputusan dan alasannya sudah tersimpan, dan terlihat di halaman acara.
      console.error("[event-approval] notify failed:", err);
    }
  }

  revalidatePath(`/console/events/${eventId}`);
  revalidatePath("/console/events");
  revalidatePath("/console");
}

// ---------- Pertanyaan pendaftaran kustom per-acara ----------

const QUESTION_TYPES = ["text", "textarea", "select", "radio", "multiselect", "file"] as const;

function parseQuestionOptions(formData: FormData, type: string): string | null {
  const raw = String(formData.get("options") ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
  // Pilihan tanpa opsi = pertanyaan yang tidak bisa dijawab - tolak di sini,
  // bukan saat peserta kebingungan menghadapi dropdown kosong.
  if ((type === "select" || type === "radio" || type === "multiselect") && !raw) {
    throw new Error("Tipe pilihan butuh minimal satu opsi (satu per baris)");
  }
  return raw || null;
}

/** Tambah / ubah satu pertanyaan. Ada `id` = ubah; tanpa `id` = tambah di urutan terakhir. */
export async function saveEventQuestion(formData: FormData) {
  const eventId = String(formData.get("eventId") ?? "");
  await requireEventCapability(eventId, "event.registrationForm");
  const label = String(formData.get("label") ?? "").trim();
  const type = String(formData.get("type") ?? "text");
  if (!eventId || !label) throw new Error("Acara dan label pertanyaan wajib diisi");
  if (!QUESTION_TYPES.includes(type as (typeof QUESTION_TYPES)[number])) {
    throw new Error("Tipe pertanyaan tidak valid");
  }
  const values = {
    eventId,
    label,
    type: type as (typeof QUESTION_TYPES)[number],
    options: parseQuestionOptions(formData, type),
    required: formData.get("required") === "on",
  };

  const id = String(formData.get("id") ?? "").trim();
  if (id) {
    // `id` + `eventId` bersama: mengedit pertanyaan acara LAIN dengan meng-POST
    // id-nya = no-op (0 baris), bukan pembajakan.
    await db.update(eventQuestions).set(values).where(and(eq(eventQuestions.id, id), eq(eventQuestions.eventId, eventId)));
  } else {
    const [{ maxOrder }] = await db
      .select({ maxOrder: sql`coalesce(max(${eventQuestions.orderIndex}), 0)` })
      .from(eventQuestions)
      .where(eq(eventQuestions.eventId, eventId));
    await db.insert(eventQuestions).values({ ...values, orderIndex: Number(maxOrder) + 1 });
  }
  revalidatePath(`/console/events/${eventId}`);
}

export async function deleteEventQuestion(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const [row] = await db
    .select({ eventId: eventQuestions.eventId })
    .from(eventQuestions)
    .where(eq(eventQuestions.id, id));
  if (!row) return;
  await requireEventCapability(row.eventId, "event.registrationForm");
  await db.delete(eventQuestions).where(eq(eventQuestions.id, id));
  revalidatePath(`/console/events/${row.eventId}`);
}

// ---------- Kategori tarif per-acara (event_fee_options) ----------

function parseAmountCny(formData: FormData): number {
  const raw = String(formData.get("amountCny") ?? "").trim();
  const parsed = Number(raw);
  if (!raw || !Number.isFinite(parsed) || parsed < 0) throw new Error("Nominal harus berupa angka >= 0");
  return Math.round(parsed);
}

// Kuota per kategori tarif: kosong = tanpa batas per-kategori (hanya kapasitas
// acara yang berlaku). Diisi = bilangan cacah yang muat di kolom `integer`.
function parseFeeOptionQuota(formData: FormData): number | null {
  const raw = String(formData.get("quota") ?? "").trim();
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2_147_483_647) {
    throw new Error("Kuota harus berupa angka bulat antara 0 dan 2.147.483.647, atau dikosongkan");
  }
  return parsed;
}

// Tarif early bird per kategori: kosong = kategori ini tidak diskon (selalu
// bayar nominal normal). Diisi = bilangan cacah non-negatif.
function parseEarlyBirdAmountCny(formData: FormData): number | null {
  const raw = String(formData.get("earlyBirdAmountCny") ?? "").trim();
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2_147_483_647) {
    throw new Error("Tarif early bird harus berupa angka bulat >= 0, atau dikosongkan");
  }
  return parsed;
}

/** Tambah / ubah satu kategori tarif. Ada `id` = ubah; tanpa = tambah di urutan terakhir. */
export async function saveFeeOption(formData: FormData) {
  const eventId = String(formData.get("eventId") ?? "");
  const label = String(formData.get("label") ?? "").trim();
  if (!eventId || !label) throw new Error("Acara dan label kategori wajib diisi");
  await requireEventCapability(eventId, "event.feeTiers");
  const amountCny = parseAmountCny(formData);
  const quota = parseFeeOptionQuota(formData);
  const earlyBirdAmountCny = parseEarlyBirdAmountCny(formData);
  const registrationDeadline = parseChinaLocalInput(formData.get("registrationDeadline"));

  const id = String(formData.get("id") ?? "").trim();
  if (id) {
    await db
      .update(eventFeeOptions)
      .set({ label, amountCny, quota, earlyBirdAmountCny, registrationDeadline })
      .where(and(eq(eventFeeOptions.id, id), eq(eventFeeOptions.eventId, eventId)));
  } else {
    const [{ maxOrder }] = await db
      .select({ maxOrder: sql`coalesce(max(${eventFeeOptions.orderIndex}), 0)` })
      .from(eventFeeOptions)
      .where(eq(eventFeeOptions.eventId, eventId));
    await db
      .insert(eventFeeOptions)
      .values({ eventId, label, amountCny, quota, earlyBirdAmountCny, registrationDeadline, orderIndex: Number(maxOrder) + 1 });
  }
  revalidatePath(`/console/events/${eventId}`);
}

export async function deleteFeeOption(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const [row] = await db
    .select({ eventId: eventFeeOptions.eventId })
    .from(eventFeeOptions)
    .where(eq(eventFeeOptions.id, id));
  if (!row) return;
  await requireEventCapability(row.eventId, "event.feeTiers");
  // Baris pendaftaran yang menunjuk opsi ini otomatis jadi NULL (ON DELETE SET
  // NULL) - riwayat siapa daftar tidak hilang, cuma kategori tarifnya kosong.
  await db.delete(eventFeeOptions).where(eq(eventFeeOptions.id, id));
  revalidatePath(`/console/events/${row.eventId}`);
}

// Hadir dicatat SETELAH orangnya sudah mengisi evaluasi (mis. panitia
// menandai hadir belakangan untuk yang lupa di-scan): sertifikat peserta
// langsung terbit kalau folder-nya sudah disimpan. Saat acara berlangsung
// folder biasanya belum ada, jadi ini berhenti di satu query. Gagal di sini
// tidak boleh menggagalkan check-in.
async function issueCertificateAfterCheckIn(eventId: string, userId: string | null) {
  if (!userId) return;
  try {
    await issueParticipantCertificateIfEligible(eventId, userId);
  } catch (error) {
    console.error("[check-in] certificate issue failed:", error);
  }
}

export async function checkInRegistration(
  registrationId: string,
  eventId: string,
): Promise<
  { ok: true; already: boolean } | { ok: false; reason: "notfound" | "cancelled" | "unpaid" | "closed" }
> {
  const { session, isFullAdmin } = await requireEventCapability(eventId, "event.scanAttendance");
  const [registration] = await db
    .select({
      userId: eventRegistrations.userId,
      status: eventRegistrations.status,
      paymentStatus: eventRegistrations.paymentStatus,
    })
    .from(eventRegistrations)
    // Pendaftaran HARUS milik acara yang scanAttendance-nya barusan dicek —
    // tanpa filter eventId, pemegang grant scan acara A bisa menandai hadir
    // pendaftar acara B lewat registrationId-nya.
    .where(and(eq(eventRegistrations.id, registrationId), eq(eventRegistrations.eventId, eventId)));
  if (!registration) return { ok: false, reason: "notfound" };
  const [event] = await db
    .select({ title: events.title, isPaid: events.isPaid, status: events.status, startAt: events.startAt, endAt: events.endAt })
    .from(events)
    .where(eq(events.id, eventId));

  if (registration.status === "attended") return { ok: true, already: true };

  // Pintu check-in menutup otomatis setelah acara berakhir — kecuali BPH Kabinet
  // / Divisi Teknologi (isFullAdmin), yang tetap bisa mengoreksi kehadiran kapan
  // pun, sama seperti kunci 2-minggu.
  if (!isFullAdmin && event && checkInClosedReason(event)) return { ok: false, reason: "closed" };

  // Tombol check-in manual harus tunduk pada aturan yang sama dengan pintu QR:
  // acara berbayar wajib pembayaran terverifikasi dulu.
  const blocked = checkInBlockReason(registration, event?.isPaid ?? false);
  if (blocked) return { ok: false, reason: blocked };

  await db
    .update(eventRegistrations)
    .set({ status: "attended", checkedInAt: new Date(), checkedInBy: session.user.id })
    .where(and(eq(eventRegistrations.id, registrationId), eq(eventRegistrations.eventId, eventId)));
  scheduleLiveSheetSync(eventId, ["pendaftar"]);
  await issueCertificateAfterCheckIn(eventId, registration.userId);

  if (registration.userId) {
    await createTemplatedNotification({
      userId: registration.userId,
      templateKey: "event_checkin",
      variables: { eventTitle: event?.title ?? "acara" },
      relatedEntityType: "event_registration",
      relatedEntityId: registrationId,
    });
  }

  revalidatePath(`/console/events/${eventId}`);
  return { ok: true, already: false };
}

// Batalkan / pulihkan pendaftaran peserta — BPH Kabinet + Divisi Teknologi
// (isFullAdmin) DAN BPH Panitia acara ini sendiri (ketua/wakil/sekretaris/
// supervisor - lihat event.manageRegistrants di event-capabilities.ts).
// Panitia biasa (Divisi Acara/Logistik/dst, tanpa jabatan BPH) tetap TIDAK
// bisa, sama seperti mereka tidak lihat biodata lengkap pendaftar - lihat
// canSeeRegistrantDetail di console/events/[id]/page.tsx, gerbang yang
// SENGAJA terpisah dari ini. Untuk kasus "panitia keburu daftar sebagai
// peserta", salah kategori, dsb. SOFT: status -> "cancelled" (baris tetap
// ada, tidak dihitung ke kuota/kapasitas, QR check-in mati lewat
// checkInBlockReason). Pulihkan mengembalikan ke "confirmed" (atau "pending"
// kalau bayarnya belum beres) — status "attended" yang lama tidak bisa
// dipulihkan otomatis.
export async function setRegistrationCancelled(
  registrationId: string,
  eventId: string,
  cancelled: boolean,
): Promise<{ ok: true } | { ok: false; reason: "forbidden" | "notfound" }> {
  const access = await getEventAccess(eventId);
  if (!access.session || !access.can("event.manageRegistrants")) return { ok: false, reason: "forbidden" };

  const [reg] = await db
    .select({ status: eventRegistrations.status, paymentStatus: eventRegistrations.paymentStatus })
    .from(eventRegistrations)
    .where(and(eq(eventRegistrations.id, registrationId), eq(eventRegistrations.eventId, eventId)));
  if (!reg) return { ok: false, reason: "notfound" };

  const next = cancelled
    ? "cancelled"
    : reg.paymentStatus === "verified" || reg.paymentStatus === "not_required"
      ? "confirmed"
      : "pending";
  if (next === reg.status) return { ok: true };

  await db
    .update(eventRegistrations)
    .set({ status: next })
    .where(and(eq(eventRegistrations.id, registrationId), eq(eventRegistrations.eventId, eventId)));
  scheduleLiveSheetSync(eventId, ["pendaftar"]);

  await logEventAudit(
    access.session.user.id,
    eventId,
    cancelled ? "registration.cancelled" : "registration.restored",
    { before: { status: reg.status }, after: { status: next } },
  );
  revalidatePath(`/console/events/${eventId}`);
  return { ok: true };
}

// Check-in by the QR token scanned from a ticket. Separated from the scan page
// render so the db write happens in a server action (triggered client-side
// after the page loads) rather than during the Server Component render - doing
// a mutation inside a render breaks RSC streaming in production.
//
// dryRun ("Mode Latihan" on the scan page): runs every real lookup/validation
// check below on a REAL ticket, but stops right before the write + notification.
// Lets panitia (and, by extension, worried peserta who ask them to try it)
// confirm a real QR actually scans without touching real attendance data -
// added after a real ticket-vs-form deploy scare made people nervous the
// scanner itself might not work on the day. Per-event, not tied to one event.
export async function checkInByToken(token: string, eventId: string, dryRun = false) {
  const { session, isFullAdmin } = await requireEventCapability(eventId, "event.scanAttendance");

  const [registration] = await db
    .select({
      id: eventRegistrations.id,
      userId: eventRegistrations.userId,
      status: eventRegistrations.status,
      paymentStatus: eventRegistrations.paymentStatus,
    })
    .from(eventRegistrations)
    .where(and(eq(eventRegistrations.qrCodeToken, token), eq(eventRegistrations.eventId, eventId)));

  if (!registration) return { ok: false as const };

  if (registration.status === "attended") {
    return { ok: true as const, already: true as const };
  }

  const [event] = await db
    .select({ title: events.title, isPaid: events.isPaid, status: events.status, startAt: events.startAt, endAt: events.endAt })
    .from(events)
    .where(eq(events.id, eventId));

  // Pintu check-in menutup otomatis setelah acara berakhir (BPH Kabinet / Divisi
  // Teknologi tetap bisa mengoreksi kapan pun).
  if (!isFullAdmin && event && checkInClosedReason(event)) return { ok: false as const, reason: "closed" as const };

  // Jaring pengaman: normalnya pendaftaran berbayar yang belum lunas tidak
  // punya QR sama sekali, tapi kalau pembayaran sempat terverifikasi (QR terbit)
  // lalu dibatalkan/ditolak, QR-nya masih hidup - blokir di sini juga.
  const blocked = checkInBlockReason(registration, event?.isPaid ?? false);
  if (blocked) return { ok: false as const, reason: blocked };

  if (dryRun) return { ok: true as const, already: false as const, dryRun: true as const };

  await db
    .update(eventRegistrations)
    .set({ status: "attended", checkedInAt: new Date(), checkedInBy: session.user.id })
    .where(eq(eventRegistrations.id, registration.id));
  scheduleLiveSheetSync(eventId, ["pendaftar"]);
  await issueCertificateAfterCheckIn(eventId, registration.userId);
  if (registration.userId) {
    await createTemplatedNotification({
      userId: registration.userId,
      templateKey: "event_checkin",
      variables: { eventTitle: event?.title ?? "acara" },
      relatedEntityType: "event_registration",
      relatedEntityId: registration.id,
    });
  }

  return { ok: true as const, already: false as const };
}

// Check-in PANITIA lewat QR tiket kepanitiaan (token di event_committee.
// attendance_token, dibuat lazily oleh halaman /events/[slug]/committee).
// Pola persis checkInByToken (termasuk dryRun) - hanya tabel dan kolom
// waktunya yang beda.
export async function checkInCommitteeByToken(token: string, eventId: string, dryRun = false) {
  const { session, isFullAdmin } = await requireEventCapability(eventId, "event.scanAttendance");

  const [assignment] = await db
    .select({ id: eventCommittee.id, userId: eventCommittee.userId, checkedInAt: eventCommittee.checkedInAt })
    .from(eventCommittee)
    .where(and(eq(eventCommittee.attendanceToken, token), eq(eventCommittee.eventId, eventId)));

  if (!assignment) return { ok: false as const };
  if (assignment.checkedInAt) return { ok: true as const, already: true as const };

  const [event] = await db
    .select({ title: events.title, status: events.status, startAt: events.startAt, endAt: events.endAt })
    .from(events)
    .where(eq(events.id, eventId));

  // Pintu check-in menutup otomatis setelah acara berakhir (BPH Kabinet / Divisi
  // Teknologi tetap bisa mengoreksi kapan pun).
  if (!isFullAdmin && event && checkInClosedReason(event)) return { ok: false as const, reason: "closed" as const };

  if (dryRun) return { ok: true as const, already: false as const, dryRun: true as const };

  await db
    .update(eventCommittee)
    .set({ checkedInAt: new Date(), checkedInBy: session.user.id })
    .where(eq(eventCommittee.id, assignment.id));

  if (assignment.userId) {
    await createTemplatedNotification({
      userId: assignment.userId,
      templateKey: "event_checkin",
      variables: { eventTitle: event?.title ?? "acara" },
      relatedEntityType: "event_committee",
      relatedEntityId: assignment.id,
    });
  }

  revalidatePath(`/console/events/${eventId}`);
  return { ok: true as const, already: false as const };
}

// Check-in manual (cari-nama) — untuk peserta/panitia yang HP-nya mati, tidak
// bawa QR, atau QR-nya belum sempat dibuat. Sama persis validasinya dengan
// checkInByToken, hanya jalur pencariannya beda: (eventId, userId) langsung,
// bukan lewat token QR. dryRun tetap didukung supaya konsisten dengan Mode
// Latihan di jalur scan.
export async function checkInByUserId(eventId: string, userId: string, dryRun = false) {
  const { session, isFullAdmin } = await requireEventCapability(eventId, "event.scanAttendance");

  const [registration] = await db
    .select({
      id: eventRegistrations.id,
      userId: eventRegistrations.userId,
      status: eventRegistrations.status,
      paymentStatus: eventRegistrations.paymentStatus,
    })
    .from(eventRegistrations)
    .where(and(eq(eventRegistrations.userId, userId), eq(eventRegistrations.eventId, eventId)));

  if (!registration) return { ok: false as const };
  if (registration.status === "attended") return { ok: true as const, already: true as const };

  const [event] = await db
    .select({ title: events.title, isPaid: events.isPaid, status: events.status, startAt: events.startAt, endAt: events.endAt })
    .from(events)
    .where(eq(events.id, eventId));

  if (!isFullAdmin && event && checkInClosedReason(event)) return { ok: false as const, reason: "closed" as const };

  const blocked = checkInBlockReason(registration, event?.isPaid ?? false);
  if (blocked) return { ok: false as const, reason: blocked };

  if (dryRun) return { ok: true as const, already: false as const, dryRun: true as const };

  await db
    .update(eventRegistrations)
    .set({ status: "attended", checkedInAt: new Date(), checkedInBy: session.user.id })
    .where(eq(eventRegistrations.id, registration.id));
  scheduleLiveSheetSync(eventId, ["pendaftar"]);
  await issueCertificateAfterCheckIn(eventId, registration.userId);
  await createTemplatedNotification({
    userId: registration.userId!,
    templateKey: "event_checkin",
    variables: { eventTitle: event?.title ?? "acara" },
    relatedEntityType: "event_registration",
    relatedEntityId: registration.id,
  });

  revalidatePath(`/events/${eventId}/scan`);
  return { ok: true as const, already: false as const };
}

// Pola persis checkInByUserId, tabel event_committee.
export async function checkInCommitteeByUserId(eventId: string, userId: string, dryRun = false) {
  const { session, isFullAdmin } = await requireEventCapability(eventId, "event.scanAttendance");

  const [assignment] = await db
    .select({ id: eventCommittee.id, userId: eventCommittee.userId, checkedInAt: eventCommittee.checkedInAt })
    .from(eventCommittee)
    .where(and(eq(eventCommittee.userId, userId), eq(eventCommittee.eventId, eventId)));

  if (!assignment) return { ok: false as const };
  if (assignment.checkedInAt) return { ok: true as const, already: true as const };

  const [event] = await db
    .select({ title: events.title, status: events.status, startAt: events.startAt, endAt: events.endAt })
    .from(events)
    .where(eq(events.id, eventId));

  if (!isFullAdmin && event && checkInClosedReason(event)) return { ok: false as const, reason: "closed" as const };

  if (dryRun) return { ok: true as const, already: false as const, dryRun: true as const };

  await db
    .update(eventCommittee)
    .set({ checkedInAt: new Date(), checkedInBy: session.user.id })
    .where(eq(eventCommittee.id, assignment.id));
  await createTemplatedNotification({
    userId: assignment.userId!,
    templateKey: "event_checkin",
    variables: { eventTitle: event?.title ?? "acara" },
    relatedEntityType: "event_committee",
    relatedEntityId: assignment.id,
  });

  revalidatePath(`/events/${eventId}/scan`);
  return { ok: true as const, already: false as const };
}

// Cari nama untuk check-in manual — cocokkan ke nama akun ATAU nama sensus
// (banyak yang akunnya nickname, bukan nama asli) di peserta DAN panitia acara
// ini sekaligus. Minimal 2 karakter supaya tidak query tiap ketikan huruf
// pertama.
export async function searchCheckInCandidates(eventId: string, query: string) {
  await requireEventCapability(eventId, "event.scanAttendance");
  const q = query.trim();
  if (q.length < 2) return [];
  const pattern = `%${q}%`;

  // Kelompok/warna WIF 2026 - lookup statis, khusus acara ini.
  const [eventRow] = await db.select({ slug: events.slug, isPaid: events.isPaid }).from(events).where(eq(events.id, eventId));
  const isWif2026 = eventRow?.slug === "wif-2026";

  const participants = await db
    .select({
      userId: eventRegistrations.userId,
      status: eventRegistrations.status,
      paymentStatus: eventRegistrations.paymentStatus,
      accountName: users.name,
      sensusFullName: sensusProfiles.fullName,
    })
    .from(eventRegistrations)
    .leftJoin(users, eq(eventRegistrations.userId, users.id))
    .leftJoin(sensusProfiles, eq(eventRegistrations.userId, sensusProfiles.userId))
    .where(
      and(
        eq(eventRegistrations.eventId, eventId),
        or(ilike(users.name, pattern), ilike(sensusProfiles.fullName, pattern))
      )
    )
    .limit(15);

  const committee = await db
    .select({
      userId: eventCommittee.userId,
      checkedInAt: eventCommittee.checkedInAt,
      divisionName: eventDivisions.name,
      role: eventCommittee.role,
      accountName: users.name,
      sensusFullName: sensusProfiles.fullName,
    })
    .from(eventCommittee)
    .leftJoin(eventDivisions, eq(eventCommittee.divisionId, eventDivisions.id))
    .leftJoin(users, eq(eventCommittee.userId, users.id))
    .leftJoin(sensusProfiles, eq(eventCommittee.userId, sensusProfiles.userId))
    .where(
      and(
        eq(eventCommittee.eventId, eventId),
        or(ilike(users.name, pattern), ilike(sensusProfiles.fullName, pattern))
      )
    )
    .limit(15);

  return [
    ...participants.map((p) => {
      const name = p.sensusFullName ?? p.accountName ?? "(tanpa nama)";
      const entry = isWif2026 ? WIF_2026_KELOMPOK[normalizeNameForKelompok(name)] ?? null : null;
      return {
        kind: "participant" as const,
        userId: p.userId!,
        name,
        label: null as string | null,
        alreadyAttended: p.status === "attended",
        // Aturan yang sama dengan check-in-nya sendiri: petugas melihat SEBELUM mengetuk
        // bahwa peserta ini belum bisa masuk (belum lunas / dibatalkan), bukan sesudahnya.
        blocked: p.status === "attended" ? null : checkInBlockReason({ status: p.status, paymentStatus: p.paymentStatus }, eventRow?.isPaid ?? false),
        kelompok: entry ? { kelompok: entry.kelompok, warna: entry.warna } : null,
      };
    }),
    ...committee.map((c) => ({
      kind: "committee" as const,
      userId: c.userId!,
      name: c.sensusFullName ?? c.accountName ?? "(tanpa nama)",
      label: c.divisionName ? `${c.divisionName} · ${c.role}` : c.role,
      alreadyAttended: !!c.checkedInAt,
      blocked: null as CheckInBlock | null,
      kelompok: null as { kelompok: number; warna: string } | null,
    })),
  ];
}

// Batalkan check-in yang salah ketuk. Petugas pintu hanya boleh membatalkan
// check-in buatannya sendiri dalam UNDO_WINDOW_MS; pemegang event.manageRegistrants
// (BPH panitia, BPH Kabinet) boleh kapan pun. Sertifikat yang terbit saat check-in
// tidak dicabut (shortcut: itu hanya terjadi kalau evaluasi sudah diisi, jarang di hari-H).
const UNDO_WINDOW_MS = 10 * 60 * 1000;

export async function undoCheckIn(
  eventId: string,
  kind: "participant" | "committee",
  userId: string,
): Promise<{ ok: true } | { ok: false; reason: "forbidden" | "notfound" | "expired" }> {
  const access = await getEventAccess(eventId);
  if (!access.session || !access.can("event.scanAttendance")) return { ok: false, reason: "forbidden" };
  const me = access.session.user.id;
  const canCorrectAny = access.can("event.manageRegistrants");
  const mayUndo = (by: string | null, at: Date | null) =>
    canCorrectAny || (by === me && at != null && Date.now() - at.getTime() <= UNDO_WINDOW_MS);

  if (kind === "committee") {
    const [row] = await db
      .select({ id: eventCommittee.id, checkedInAt: eventCommittee.checkedInAt, checkedInBy: eventCommittee.checkedInBy })
      .from(eventCommittee)
      .where(and(eq(eventCommittee.eventId, eventId), eq(eventCommittee.userId, userId)));
    if (!row?.checkedInAt) return { ok: false, reason: "notfound" };
    if (!mayUndo(row.checkedInBy, row.checkedInAt)) return { ok: false, reason: "expired" };
    await db.update(eventCommittee).set({ checkedInAt: null, checkedInBy: null }).where(eq(eventCommittee.id, row.id));
  } else {
    const [row] = await db
      .select({
        id: eventRegistrations.id,
        status: eventRegistrations.status,
        paymentStatus: eventRegistrations.paymentStatus,
        checkedInAt: eventRegistrations.checkedInAt,
        checkedInBy: eventRegistrations.checkedInBy,
      })
      .from(eventRegistrations)
      .where(and(eq(eventRegistrations.eventId, eventId), eq(eventRegistrations.userId, userId)));
    if (!row || row.status !== "attended") return { ok: false, reason: "notfound" };
    if (!mayUndo(row.checkedInBy, row.checkedInAt)) return { ok: false, reason: "expired" };
    await db
      .update(eventRegistrations)
      .set({
        status: row.paymentStatus === "verified" || row.paymentStatus === "not_required" ? "confirmed" : "pending",
        checkedInAt: null,
        checkedInBy: null,
      })
      .where(eq(eventRegistrations.id, row.id));
    scheduleLiveSheetSync(eventId, ["pendaftar"]);
  }
  await logEventAudit(me, eventId, "checkin.undone", { before: { kind, userId } });
  revalidatePath(`/console/events/${eventId}`);
  return { ok: true };
}

// Jalur dari daftar pendaftar di konsol (baris hanya membawa id pendaftaran). Aturan siapa
// yang boleh tetap satu: lihat undoCheckIn.
export async function undoCheckInRegistration(
  registrationId: string,
  eventId: string,
): Promise<{ ok: true } | { ok: false; reason: "forbidden" | "notfound" | "expired" }> {
  const [reg] = await db
    .select({ userId: eventRegistrations.userId })
    .from(eventRegistrations)
    .where(and(eq(eventRegistrations.id, registrationId), eq(eventRegistrations.eventId, eventId)));
  if (!reg) return { ok: false, reason: "notfound" };
  return undoCheckIn(eventId, "participant", reg.userId);
}

// Sampah (soft delete). Tidak ada peran kepanitiaan yang boleh menghapus
// acara — hanya BPH "full" (lolos lewat isFullAdmin di getEventAccess).
// "Hapus" kini hanya memindahkan acara ke Sampah: deleted_at diisi, status dan
// semua data turunannya (pendaftar, panitia, evaluasi, album yang tertaut)
// dibiarkan utuh. getEventAccess menolak acara di Sampah untuk siapa pun dan
// semua halaman/daftar publik menyaring deleted_at, jadi efeknya bagi pengguna
// sama dengan terhapus — bedanya bisa dipulihkan. Pembuat acara juga boleh membuang
// drafnya sendiri selama belum disetujui, supaya draf percobaan tidak menumpuk.
export async function deleteEvent(eventId: string) {
  const access = await getEventAccess(eventId);
  const session = access.session;
  if (!session) redirect("/login");
  if (!access.can("event.delete") && !access.canDeleteOwnDraft) redirect("/console?akses=fitur");
  const [moved] = await db
    .update(events)
    .set({ deletedAt: new Date(), deletedBy: session.user.id })
    .where(and(eq(events.id, eventId), isNull(events.deletedAt)))
    .returning({ title: events.title, status: events.status });
  if (moved) {
    await logEventAudit(session.user.id, eventId, "event.trashed", { before: { title: moved.title, status: moved.status } });
  }
  revalidateEventSurfaces();
  redirect("/console/events");
}

// Pulihkan & hapus permanen hanya untuk BPH "full" dan hanya untuk acara yang
// SUDAH di Sampah. getEventAccess menolak semua akses ke acara di Sampah, jadi
// dua aksi ini memeriksa adminScope langsung, bukan lewat kapabilitas acara.
async function requireTrashedEventForFullAdmin(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  if (session.user.adminScope !== "full") redirect("/console/events");
  const eventId = String(formData.get("eventId") ?? "").trim();
  if (!UUID_RE.test(eventId)) throw new Error("Acara tidak valid.");
  const [row] = await db
    .select({ title: events.title, status: events.status, deletedAt: events.deletedAt })
    .from(events)
    .where(eq(events.id, eventId));
  if (!row) throw new Error("Acara sudah tidak ada.");
  if (!row.deletedAt) throw new Error("Acara ini tidak ada di Sampah.");
  return { userId: session.user.id, eventId, row };
}

export async function restoreEvent(formData: FormData) {
  const { userId, eventId, row } = await requireTrashedEventForFullAdmin(formData);
  await db.update(events).set({ deletedAt: null, deletedBy: null }).where(eq(events.id, eventId));
  await logEventAudit(userId, eventId, "event.restored", { after: { title: row.title, status: row.status } });
  revalidateEventSurfaces();
}

// Hapus permanen: perilaku "Hapus" lama. Tidak bisa dibatalkan — pendaftar,
// panitia, evaluasi, dst. ikut terhapus (cascade).
export async function deleteEventPermanently(formData: FormData) {
  const { userId, eventId, row } = await requireTrashedEventForFullAdmin(formData);
  // Dicatat SEBELUM dihapus; audit_logs.entity_id tidak ber-FK ke events jadi
  // recordnya tetap ada setelah acaranya hilang.
  await logEventAudit(userId, eventId, "event.deleted", { before: { title: row.title, status: row.status } });
  // Gallery albums are curated by the content team and merely *link* to an event
  // (galleryAlbums.eventId, set from the "Setelah Acara" dropdown). Deleting the
  // event must NOT destroy the album or its photos — just unlink it. The FK has
  // no cascade, so do it explicitly before removing the event; eventRegistrations
  // cascade from events automatically.
  await db.update(galleryAlbums).set({ eventId: null }).where(eq(galleryAlbums.eventId, eventId));
  await db.delete(events).where(and(eq(events.id, eventId), isNotNull(events.deletedAt)));
  revalidateEventSurfaces();
}

// Acara masuk/keluar Sampah mengubah apa yang tampil di semua daftar acara.
function revalidateEventSurfaces() {
  revalidatePath("/console/events");
  revalidatePath("/console/content");
  revalidatePath("/console");
  revalidatePath("/events");
  revalidatePath("/");
  revalidatePath("/gallery");
}


// Divisi kabinet penanggung jawab acara (proker). Satu acara biasanya milik satu
// divisi; proker gabungan boleh lebih dari satu. Menyentuh tabel terpisah
// (event_responsible_departments) — events.department_id lama dibiarkan.
//
// HANYA full admin (BPH Kabinet + Divisi Teknologi): kolom ini yang menentukan
// siapa yang mendapat akses ke acara (event-access.ts), jadi tidak boleh
// diubah oleh pemegang jembatan modul yang justru diatur olehnya.
export async function setEventResponsibleDepartments(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  if (session.user.adminScope !== "full") {
    throw new Error("Hanya BPH Kabinet/Divisi Teknologi yang bisa mengubah Divisi Penanggung Jawab.");
  }
  const eventId = String(formData.get("eventId") ?? "");
  if (!UUID_RE.test(eventId)) redirect("/console/events");
  const [eventExists] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt)));
  if (!eventExists) redirect("/console/events");

  const rawIds = formData
    .getAll("departmentId")
    .map((v) => String(v))
    .filter((v) => UUID_RE.test(v));
  const valid = rawIds.length
    ? await db.select({ id: departments.id }).from(departments).where(inArray(departments.id, rawIds))
    : [];
  const ids = valid.map((d) => d.id);

  const before = await db
    .select({ departmentId: eventResponsibleDepartments.departmentId })
    .from(eventResponsibleDepartments)
    .where(eq(eventResponsibleDepartments.eventId, eventId));

  // neon-http tidak mendukung transaction interaktif — delete+insert dibungkus
  // db.batch (satu transaksi implisit; kalau tidak ada pilihan, cukup delete).
  if (ids.length > 0) {
    await db.batch([
      db.delete(eventResponsibleDepartments).where(eq(eventResponsibleDepartments.eventId, eventId)),
      db
        .insert(eventResponsibleDepartments)
        .values(ids.map((departmentId) => ({ eventId, departmentId })))
        .onConflictDoNothing(),
    ]);
  } else {
    await db.delete(eventResponsibleDepartments).where(eq(eventResponsibleDepartments.eventId, eventId));
  }

  await logEventAudit(session.user.id, eventId, "event.responsible_departments", {
    before: { departments: before.map((r) => r.departmentId) },
    after: { departments: ids },
  });
  revalidatePath(`/console/events/${eventId}`);
}
