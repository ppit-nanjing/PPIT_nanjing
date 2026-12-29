import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  date,
  jsonb,
  real,
  doublePrecision,
  primaryKey,
  uniqueIndex,
  index,
  customType,
  AnyPgColumn,
} from "drizzle-orm/pg-core";

// ---------- Enums ----------
export const userStatusEnum = pgEnum("user_status", ["invited", "active", "inactive", "suspended"]);
export const sensusCompletionEnum = pgEnum("sensus_completion_status", ["incomplete", "complete"]);
export const orgDocTypeEnum = pgEnum("org_document_type", ["ad_art", "guideline", "other"]);
export const branchRegionEnum = pgEnum("branch_region", ["north", "east", "south", "central", "west"]);
export const eventStatusEnum = pgEnum("event_status", [
  "draft",
  "scheduled",
  "published",
  "registration_closed",
  "completed",
  "cancelled",
]);
export const eventRegistrationStatusEnum = pgEnum("event_registration_status", [
  "pending",
  "confirmed",
  "attended",
  "cancelled",
]);
// Pembayaran acara diverifikasi bendahara, bukan lewat payment gateway: Alipay/
// WeChat Pay butuh merchant account berbadan hukum Tiongkok dan QR pribadi tidak
// punya webhook (lihat catatan di src/lib/email.ts & halaman donasi).
export const paymentStatusEnum = pgEnum("payment_status", ["not_required", "unpaid", "submitted", "verified", "rejected"]);
// "archived" = pernah tayang lalu dipensiunkan. Beda dari "draft" (belum pernah
// tayang): dipakai untuk membedakan berita lama yang sengaja disimpan dari draf
// yang belum selesai. Hanya newsArticles yang memakai enum ini.
export const publishStatusEnum = pgEnum("publish_status", ["draft", "published", "archived"]);
export const jobTypeEnum = pgEnum("job_type", ["internship", "full_time", "part_time", "volunteer"]);
export const jobPostingStatusEnum = pgEnum("job_posting_status", ["open", "closed"]);
export const jobApplicationStatusEnum = pgEnum("job_application_status", [
  "submitted",
  "under_review",
  "interview",
  "offered",
  "rejected",
]);
export const mentorshipStatusEnum = pgEnum("mentorship_status", ["pending", "matched", "rejected"]);
export const membershipApplicationStatusEnum = pgEnum("membership_application_status", [
  "pending",
  "reviewed",
  "accepted",
  "rejected",
]);
// One source of truth for an item's physical state across inventoryItems,
// itemContributions and externalLoans. Expanded 2026-08-15 from the original
// 3 values (good/damaged/retired) - backwards compatible, the 3 old values
// remain valid.
export const inventoryConditionEnum = pgEnum("inventory_condition", [
  "new", // baru / belum pernah dipakai
  "good", // baik / masih bagus
  "fair", // cukup baik - ada tanda pakai, tapi masih layak fungsi
  "damaged", // rusak
  "retired", // dipensiunkan / tidak dipakai lagi
]);
export const borrowRequestStatusEnum = pgEnum("borrow_request_status", [
  "pending",
  "approved",
  "rejected",
  "borrowed",
  "returned",
  "overdue",
]);
export const inventoryAuditActionEnum = pgEnum("inventory_audit_action", [
  "added",
  "adjusted",
  "damaged",
  "retired",
  "lent_external",
  "returned_external",
]);

export const externalLoanStatusEnum = pgEnum("external_loan_status", ["active", "returned", "overdue"]);
export const itemReservationStatusEnum = pgEnum("item_reservation_status", ["active", "released"]);
export const reportTypeEnum = pgEnum("report_type", [
  "event_attendance",
  "inventory_audit",
  "sensus_summary",
  "student_export",
  "custom",
]);
export const notificationChannelEnum = pgEnum("notification_channel", ["email", "in_app", "push"]);
export const feedbackCategoryEnum = pgEnum("feedback_category", ["bug", "design", "feature", "general"]);
export const feedbackStatusEnum = pgEnum("feedback_status", ["new", "in_review", "resolved"]);
// See docs/Data Dictionary.md "Admin Access Rule" - sourced from the 2026/2027 recruitment guidebook.
export const accessTierEnum = pgEnum("access_tier", ["full", "scoped", "advisory"]);
// Suka/tidak suka atas satu jawaban chatbot. Satu baris ai_query_log = satu
// jawaban yang benar-benar dilihat pengguna, jadi cache hit pun bisa dinilai.
export const aiFeedbackVoteEnum = pgEnum("ai_feedback_vote", ["up", "down"]);

// ---------- 1. Identity & Access ----------

export const roles = pgTable("roles", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull().unique(), // e.g. "Ketua Umum", "Koordinator Divisi", "Anggota Divisi"
  // Drives admin-console authorization (checked in app middleware, not Postgres RLS):
  // 'full' = sees every admin module regardless of department.
  // 'scoped' = sees only the modules listed in their department's adminModuleScope.
  // 'advisory' = Dewan Pembina - no operational admin access.
  accessTier: accessTierEnum("access_tier").notNull().default("scoped"),
  description: text("description"),
});

export const permissions = pgTable("permissions", {
  id: uuid("id").defaultRandom().primaryKey(),
  key: text("key").notNull().unique(), // e.g. "event.publish", "user.manage"
  description: text("description"),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
    permissionId: uuid("permission_id").notNull().references(() => permissions.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })]
);

// Doubles as the Auth.js "users" table (adapter expects id/name/email/emailVerified/image).
export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: timestamp("email_verified", { mode: "date" }),
  image: text("image"),
  avatarUrl: text("avatar_url"),
  roleId: uuid("role_id").references(() => roles.id),
  phone: text("phone"),
  wechatId: text("wechat_id"),
  // All optional social links - "kalau ada yang punya" (confirmed 2026-08-15).
  // No separate public contact-email column: users.email (login identity) IS
  // the public contact address, on purpose.
  linkedinUrl: text("linkedin_url"),
  instagramUrl: text("instagram_url"),
  githubUrl: text("github_url"),
  spotifyUrl: text("spotify_url"),
  tiktokUrl: text("tiktok_url"),
  status: userStatusEnum("status").notNull().default("active"),
  // Null = never asked yet (triggers the first-login onboarding prompt). True/false
  // once the user has answered. Opt-in by design - never defaults to true.
  emailSubscribed: boolean("email_subscribed"),
  // "id" | "en" (see src/lib/i18n/config.ts LOCALES). Null = never chosen
  // explicitly - render falls back to the NEXT_LOCALE cookie, then
  // Accept-Language, then "id". Nullable on purpose, same pattern as
  // emailSubscribed above: "never chosen" must stay distinguishable from
  // "deliberately chose id".
  locale: text("locale"),
  // bcrypt hash of the user's password for the email/password (Credentials) sign-in
  // path. Null for Google-OAuth-only accounts (they have no password). Never returned
  // to the client and never logged - see src/lib/password.ts.
  passwordHash: text("password_hash"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastLoginAt: timestamp("last_login_at"),
});

// Property names for the 6 token fields must be exact snake_case - the
// @auth/drizzle-adapter's PostgresDrizzleAdapter accesses accountsTable.refresh_token
// etc. directly as JS properties (matching OAuth2 response field names), not just
// the underlying DB column name. camelCase properties here type-check fine on
// their own but fail DrizzleAdapter's DefaultPostgresAccountsTable shape and,
// worse, would silently write undefined for these columns at runtime.
export const accounts = pgTable(
  "accounts",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })]
);

export const sessions = pgTable("sessions", {
  sessionToken: text("session_token").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })]
);

// "Lupa password" untuk akun email/password. Tabel terpisah dari
// verification_tokens (dipakai adapter Auth.js) supaya tidak bentrok. Yang
// disimpan HANYA sha256 dari token - token mentahnya cuma ada di tautan email,
// tidak pernah di database. Satu permintaan reset baru menghapus yang lama
// (createResetToken), jadi hanya tautan terakhir yang berlaku.
export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const sensusProfiles = pgTable("sensus_profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),

  // BIODATA
  fullName: text("full_name"),
  // Nama Mandarin (中文名) — diminta form chapter "Sensus PPIT Nanjing", form
  // PPI Tiongkok pusat tidak. Tetap opsional (form chapter: "isi kalau punya").
  mandarinName: text("mandarin_name"),
  // UNIQUE: satu orang = satu baris sensus, ditegakkan lewat nomor paspor.
  // `user_id` yang unik saja tidak cukup — satu orang bisa punya dua akun
  // Google (pribadi + kampus), mengisi sensus dua kali, lalu terhitung dua
  // anggota di sini DAN terkirim dobel ke pusat. Nomor paspor adalah satu-
  // satunya identitas yang benar-benar unik per orang di form ini (email tidak
  // ada di form pusat sama sekali). NULL boleh berulang — profil yang belum
  // diisi memang belum punya nomor paspor, dan Postgres mengizinkan banyak NULL
  // pada kolom unique, jadi itu persis perilaku yang diinginkan.
  passportNumber: text("passport_number").unique(),
  gender: text("gender"),
  passportExpiry: date("passport_expiry"),
  province: text("province"),
  birthDate: date("birth_date"),

  // DATA MAHASISWA
  branch: text("branch"),
  studentStatus: text("student_status"),
  university: text("university"),
  degreeLevel: text("degree_level"),
  major: text("major"),
  // Bahasa pengantar kuliah (Chinese-taught / English-taught / Hybrid) &
  // kemampuan Mandarin (skala HSK 1–9) — form chapter Nanjing menandainya wajib
  // (REQUIRED_BY_STEP), form pusat tidak punya field ini. Kolom nullable hanya
  // untuk baris sensus lama yang diisi sebelum field ini ada.
  mediumOfInstruction: text("medium_of_instruction"),
  mandarinAbility: text("mandarin_ability"),
  fundingSource: text("funding_source"),
  entryYear: integer("entry_year"),
  graduationYear: integer("graduation_year"),

  // KONTAK
  // Email aktif yang ditulis manual — form chapter Nanjing memintanya terpisah
  // dari email akun (form pusat tidak punya field email sama sekali) dan
  // menandainya wajib (REQUIRED_BY_STEP).
  activeEmail: text("active_email"),
  wechatId: text("wechat_id"),
  phoneActive: text("phone_active"),
  whatsappNumber: text("whatsapp_number"),

  // PENANGANAN DARURAT — blok dari form chapter "Sensus PPIT Nanjing". Form PPI
  // Tiongkok pusat tidak memintanya, tapi form chapter menandai keduanya wajib,
  // jadi masuk REQUIRED_BY_STEP (form chapter = superset form pusat). Rekap ke
  // pusat tetap hanya membaca kolom form pusat. Kolom nullable hanya untuk baris
  // sensus lama.
  emergencyContact: text("emergency_contact"),
  chinaAddress: text("china_address"),

  // Dokumen bukti & persetujuan
  // Kartu Tanda Mahasiswa - bukti mahasiswa aktif di Tiongkok (pengganti foto
  // profil sebagai verifikasi identitas, sesuai form PPIT Tiongkok).
  studentCardUrl: text("student_card_url"),
  agreeTerms: boolean("agree_terms").notNull().default(false),
  // Opt-in newsletter — field terakhir di form PPI Tiongkok pusat, satu-satunya
  // yang TIDAK wajib di sana. Disimpan supaya rekap yang dikirim ke pusat bisa
  // ikut membawa preferensi ini, bukan menebaknya.
  subscribeNewsletter: boolean("subscribe_newsletter").notNull().default(false),

  completionStatus: sensusCompletionEnum("completion_status").notNull().default("incomplete"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ---------- 2. Organization ----------

export const departments = pgTable("departments", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  parentDepartmentId: uuid("parent_department_id").references((): AnyPgColumn => departments.id),
  // set null (not the default no-action) so deleting a user who happens to be
  // a department head doesn't fail with a raw FK-violation error - app code
  // (deleteUser in admin-users.ts, assignUserDepartment) also clears this
  // proactively, but this is the backstop for any path that doesn't.
  headUserId: uuid("head_user_id").references(() => users.id, { onDelete: "set null" }),
  orderIndex: integer("order_index").notNull().default(0),
  description: text("description"),
  // True only for Divisi Teknologi: every member of this department gets full admin
  // access regardless of their own role's accessTier ("anggota di divisi teknologi
  // bisa pegang full akses juga" - they build/maintain the system).
  grantsFullAdminAccess: boolean("grants_full_admin_access").notNull().default(false),
  // Admin module keys this department's 'scoped' members can access, e.g. ["events"],
  // ["content", "gallery"], ["inventory"]. Inferred from each division's stated duties in
  // the recruitment guidebook - confirm/adjust with PPIT Nanjing before enforcing in prod.
  adminModuleScope: text("admin_module_scope").array().notNull().default([]),
});

export const departmentMembers = pgTable(
  "department_members",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
    position: text("position"),
    joinedAt: timestamp("joined_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.departmentId] })]
);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id"),
  action: text("action").notNull(),
  beforeJson: jsonb("before_json"),
  afterJson: jsonb("after_json"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const organizationDocuments = pgTable("organization_documents", {
  id: uuid("id").defaultRandom().primaryKey(),
  type: orgDocTypeEnum("type").notNull(),
  title: text("title").notNull(),
  fileUrl: text("file_url").notNull(),
  version: text("version"),
  departmentId: uuid("department_id").references(() => departments.id),
  publishedBy: uuid("published_by").references(() => users.id),
  publishedAt: timestamp("published_at").notNull().defaultNow(),
});

// National PPI Tiongkok branch directory (Nanjing is one of 32) - not FK-linked to `departments`,
// which models this portal's own internal structure. See docs/Data Dictionary.md.
export const regionalBranches = pgTable("regional_branches", {
  id: uuid("id").defaultRandom().primaryKey(),
  cityName: text("city_name").notNull(),
  region: branchRegionEnum("region").notNull(),
  memberCount: integer("member_count"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  contactInfo: text("contact_info"),
});

// Daftar kampus per cabang PPI Tiongkok, sumber untuk dropdown bertingkat
// "Asal Cabang" → "Nama Universitas" di form Sensus (form pusat mengunci field
// universitas sampai cabangnya dipilih: "Pilih Cabang terlebih dahulu").
//
// SENGAJA TERPISAH dari tabel `universities`. Yang itu direktori kampus di
// 9 kota naungan PPIT Nanjing untuk halaman publik /universities (punya logo,
// koordinator, deskripsi, flag `published`); yang ini cuma daftar pilihan
// se-Tiongkok untuk satu dropdown. Menggabungkannya akan menyeret ±300 kampus
// nasional ke halaman direktori Nanjing.
//
// `name` selalu nama Inggris — label field-nya sendiri berbunyi "Nama
// Universitas (Dalam Bahasa Inggris)", dan itulah bentuk yang direkap pusat.
export const branchUniversities = pgTable(
  "branch_universities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => regionalBranches.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameZh: text("name_zh"),
    abbreviation: text("abbreviation"),
    orderIndex: integer("order_index").notNull().default(0),
  },
  // Satu kampus hanya boleh muncul sekali per cabang — bikin seed idempoten dan
  // mencegah dua baris "Nanjing University" yang tak bisa dibedakan di dropdown.
  (t) => [uniqueIndex("branch_universities_branch_name_idx").on(t.branchId, t.name)]
);

// ---------- 3. Events ----------

export const events = pgTable("events", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  // Fallback teks polos - dipertahankan buat konsumen yang butuh teks murni
  // (ShareEventButton, AIImproveButton, notifikasi/ekspor) dan sebagai isi
  // acara lama yang belum pernah disentuh editor rich text di bawah.
  description: text("description"),
  // Rich text (EventDescriptionEditor, TipTap) untuk kartu deskripsi di
  // halaman acara publik - Bold/Miring/rata teks/font/ukuran per rentang teks
  // yang diblok, bukan satu gaya untuk seluruh deskripsi (versi sebelumnya,
  // digantikan kolom ini). null = acara lama, tampil dari `description` polos
  // di atas lewat whitespace-pre-wrap. HTML-nya disanitasi dua kali - lihat
  // sanitizeDescriptionHtml() di src/lib/sanitize-description-html.ts - sekali
  // di server action sebelum disimpan, sekali lagi persis sebelum
  // dangerouslySetInnerHTML di halaman publik.
  descriptionHtml: text("description_html"),
  coverImageUrl: text("cover_image_url"),
  category: text("category"),
  location: text("location"),
  // Link peta untuk `location` di atas - opsional, dipakai buat bikin teks
  // lokasi bisa diklik langsung ke petunjuk arah. Dua slot karena lokasi di
  // China lazimnya dibagikan lewat DUA app peta sekaligus (mis. Amap +
  // Baidu Maps - orang biasanya cuma pasang salah satu). NULL keduanya =
  // location tampil sebagai teks biasa seperti sebelumnya.
  locationUrl: text("location_url"),
  locationUrl2: text("location_url_2"),
  startAt: timestamp("start_at"),
  endAt: timestamp("end_at"),
  registrationDeadline: timestamp("registration_deadline"),
  // Batas harga early bird. Sampai/di titik ini, peserta yang mendaftar kena
  // tarif early bird (event_fee_options.earlyBirdAmountCny); setelahnya tarif
  // normal (amountCny). NULL = tidak ada tahap early bird, semua bayar normal.
  // Tier ditentukan dari event_registrations.registeredAt vs kolom ini — tidak
  // disalin ke baris pendaftaran, jadi memundurkan/memajukan tanggal ini ikut
  // menggeser tarif orang yang sudah daftar (sengaja: sejalan dengan "harga
  // dibaca live, bisa dikoreksi panitia").
  earlyBirdUntil: timestamp("early_bird_until"),
  capacity: integer("capacity"),
  // When true, only users who have completed the sensus (verified as Indonesian
  // students in China) may register. Regular events only require login.
  requiresSensus: boolean("requires_sensus").notNull().default(false),
  // Freeform schedule, one item per line (e.g. "18:00 - Registrasi") - rendered as
  // a timeline on the event detail page when set. Not structured jsonb since the
  // admin form is a single textarea, matching description's freeform pattern.
  agenda: text("agenda"),
  status: eventStatusEnum("status").notNull().default("draft"),
  // When set and status is 'scheduled', the event is auto-published (status ->
  // 'published') once this time passes. Lets admins prepare an event fully and
  // have it go live automatically at a chosen moment.
  scheduledPublishAt: timestamp("scheduled_publish_at"),
  // Jendela pengisian evaluasi panitia (kolom di tabel acara, bukan tabel
  // terpisah — satu acara punya tepat satu jendela). Dua-duanya NULL = belum
  // dijadwalkan. Status jendela dihitung dari waktu saat ini oleh
  // committeeEvalWindowState() (src/lib/committee-evaluation.ts) — tidak butuh
  // cron — dan BPH bisa membuka/menutup manual kapan pun lewat konsol kegiatan.
  committeeEvalOpensAt: timestamp("committee_eval_opens_at"),
  committeeEvalClosesAt: timestamp("committee_eval_closes_at"),
  // Sampah (soft delete). Terisi = acara dipindah ke Sampah oleh BPH Kabinet:
  // hilang dari situs publik, daftar konsol, dan akses panitia, tapi semua
  // datanya (pendaftar, panitia, evaluasi, dst.) tetap utuh sampai dipulihkan
  // atau dihapus permanen dari bagian Sampah di /console/events. Setiap query
  // yang menampilkan/menerima acara harus menyaring isNull(events.deletedAt);
  // status acara TIDAK diubah, jadi pemulihan mengembalikan status semula.
  deletedAt: timestamp("deleted_at"),
  deletedBy: uuid("deleted_by").references(() => users.id, { onDelete: "set null" }),
  departmentId: uuid("department_id").references(() => departments.id),
  createdBy: uuid("created_by").references(() => users.id),
  // Persetujuan BPH Kabinet (migrasi 0059). Semua pengurus kabinet boleh membuat
  // draf, tapi draf baru bisa diterbitkan/dijadwalkan setelah approvedAt terisi.
  // Ditolak = approvalRequestedAt dikosongkan lagi; alasannya ada di audit_logs.
  approvalRequestedAt: timestamp("approval_requested_at"),
  approvalRequestedBy: uuid("approval_requested_by").references(() => users.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at"),
  approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
  // The HTM ("berbayar") toggle itself - kept separate from feeCny because the
  // fee is often unknown at creation (depends on whether a sponsor comes
  // through): an admin can mark an event paid and fill the amount in later.
  // Every "is this a paid event" check in the codebase reads this flag, never
  // feeCny directly - feeCny being null just means "amount not decided yet".
  isPaid: boolean("is_paid").notNull().default(false),
  feeCny: integer("fee_cny"),
  paymentInstructions: text("payment_instructions"),
  // Gambar QR Alipay milik bendahara acara, diunggah admin lewat form HTM.
  // Peserta scan ini di halaman tiket; alipayUid di bawah adalah ALTERNATIF
  // deeplink yang mengisi nominal otomatis - keduanya boleh dipasang bersamaan.
  paymentQrUrl: text("payment_qr_url"),
  // Alipay numeric member ID (2088...) of this event's bendahara, used to build
  // an alipays:// deep link that pre-fills the fee + a memo on the ticket page
  // (see src/lib/alipay-deeplink.ts). Unofficial/reverse-engineered scheme, not
  // a real payment API - still 100% manual verification, just less typing for
  // the participant. Null = no auto-fill, only the free-text instructions show.
  alipayUid: text("alipay_uid"),
  // Sertifikat kehadiran (peserta): hampir semua acara memberikannya ke SEMUA
  // peserta, jadi default NYALA dan checkbox di form acara yang bisa
  // mematikannya (mis. lomba tanpa sertifikat partisipasi). Flag ini cuma
  // saklar ketersediaannya - penerbitan manual per orang dari roster
  // "Sertifikat Peserta" (tautan berkas wajib), bukan otomatis saat selesai.
  certificateForParticipants: boolean("certificate_for_participants").notNull().default(true),
  // Aturan hadir untuk sertifikat peserta. NYALA (bawaan) = harus tercatat hadir
  // lewat QR (status "attended") DAN sudah mengisi evaluasi dengan akun. MATIKAN
  // untuk acara tanpa absen QR (Zoom, Nanjing Diaries): cukup terdaftar
  // (terkonfirmasi) DAN sudah mengisi evaluasi dengan akun.
  certificateRequiresAttendance: boolean("certificate_requires_attendance").notNull().default(true),
  // Evaluasi peserta boleh dikirim anonim. NYALA (bawaan) = ada kotak "kirim
  // sebagai anonim" (akun tetap tercatat untuk sertifikat, hanya namanya
  // disembunyikan dari rekap panitia). MATIKAN = evaluasi selalu atas nama
  // (nama dari isian, atau dari sensus/akun bila dikosongkan).
  evaluationAllowsAnonymous: boolean("evaluation_allows_anonymous").notNull().default(true),
  // Folder sertifikat (biasanya Google Drive) berisi semua PDF peserta/panitia,
  // diisi panitia dari section sertifikat; dipakai tombol "Terbitkan semua yang
  // berhak" supaya tautannya tidak ditempel per orang. NULL = belum diisi
  // (terbit massal nonaktif; roster per-orang tetap bisa).
  certificateFolderPesertaUrl: text("certificate_folder_peserta_url"),
  certificateFolderPanitiaUrl: text("certificate_folder_panitia_url"),
  // Buka pendaftaran VOLUNTEER publik: orang luar PPIT bisa melamar sendiri di
  // halaman acara tanpa akun; admin yang menerima, barulah dibuatkan akun
  // undangan + ditugaskan ke divisinya.
  volunteerSignupOpen: boolean("volunteer_signup_open").notNull().default(false),
  // Kumpulkan biodata lengkap peserta saat mendaftar (nama, paspor, WeChat, no.
  // HP Tiongkok, kota/ranting, universitas, angkatan, bukti mahasiswa aktif) -
  // dipakai acara seperti WIF yang perlu menyetor daftar peserta lengkap.
  // Peserta yang sensusnya sudah lengkap tidak mengetik ulang: nilainya
  // di-snapshot dari sensus. Lihat event_registrations.biodataJson.
  requiresBiodata: boolean("requires_biodata").notNull().default(false),
  // Info yang muncul di halaman tiket SETELAH orang mendaftar - mis. "add WeChat
  // ini untuk masuk grup", tautan rundown, alamat lengkap. Bukan di halaman
  // acara publik: cuma pendaftar yang perlu lihat. Freeform, whitespace
  // dipertahankan saat render.
  confirmationInfo: text("confirmation_info"),
  // Foto QR "tambahkan sebagai kontak" (screenshot dari WeChat/Alipay dsb),
  // ditampilkan berdampingan dengan confirmationInfo di halaman tiket - mis.
  // WIF menggantikan instruksi "add WeChat ID ini" jadi QR yang bisa discan
  // langsung. Dua slot tetap (bukan tabel/array) karena kebutuhannya memang
  // sekadar 1-2 orang kontak per acara; tambah acara lain butuh lebih banyak,
  // baru layak jadi tabel seperti event_fee_options.
  confirmationContactQr1Url: text("confirmation_contact_qr1_url"),
  confirmationContactQr2Url: text("confirmation_contact_qr2_url"),
  // Pilihan hadir online/offline (migrasi 0060, mis. NYALA). Saklar NYALA = form
  // pendaftaran menanyakan "Online atau Offline?" (wajib), jawabannya disimpan di
  // event_registrations.attendance_mode, dan tiket menampilkan QR grup yang
  // cocok: groupQrOnlineUrl atau groupQrOfflineUrl. Keduanya QR gambar (blob
  // folder "events"), sama pola dengan confirmationContactQr*.
  offersAttendanceMode: boolean("offers_attendance_mode").notNull().default(false),
  // Tanyakan cabang PPI ke peserta yang sensusnya belum lengkap (migrasi 0062).
  askBranch: boolean("ask_branch").notNull().default(true),
  // Halaman publik menampilkan jumlah pendaftar, bar kapasitas, dan sisa slot.
  showRegistrantCount: boolean("show_registrant_count").notNull().default(true),
  groupQrOnlineUrl: text("group_qr_online_url"),
  groupQrOfflineUrl: text("group_qr_offline_url"),
  // Warna halaman acara (opsional) - biar halaman terasa senada dengan poster.
  // Ketiganya HEX (#rrggbb). Semua null = pakai tema situs seperti biasa.
  //  themeBg      : latar halaman (warna terang, mis. krem poster)
  //  themeAccent  : aksen utama - gradien hero, garis+titik timeline agenda, chip
  //  themeAccent2 : aksen kedua - sorotan/hover
  // Tombol daftar TETAP pakai warna primary situs (kontras aman); ketiga warna
  // ini dipakai untuk permukaan & dekorasi saja.
  themeBg: text("theme_bg"),
  themeAccent: text("theme_accent"),
  themeAccent2: text("theme_accent_2"),
  // ---------- Pasca-acara ----------
  // Halaman acara punya dua wajah: pra-acara (kapasitas X/Y, tombol daftar) dan
  // pasca-acara (kehadiran nyata, dokumentasi). Yang membedakan: status
  // "completed" ATAU startAt sudah lewat. Field di bawah ini yang mengisi wajah
  // kedua - semuanya opsional, panitia isi belakangan lewat "Setelah Acara".
  //
  // Kehadiran final: diketik manual, BUKAN dari check-in QR. Banyak acara (Zoom,
  // webinar) tidak pakai pendaftaran portal sama sekali - panitia cuma tahu
  // "80 orang hadir". `finalAttendeeCount` null = pakai angka terdaftar seperti
  // biasa. `attendanceNote` untuk rincian bebas mis. "80 online · 40 offline".
  finalAttendeeCount: integer("final_attendee_count"),
  attendanceNote: text("attendance_note"),
  // Tautan video recap / rekaman acara (YouTube, Bilibili, Drive - apa saja).
  // Tidak di-embed (CSP + audiens daratan Tiongkok), hanya tombol keluar.
  recapVideoUrl: text("recap_video_url"),
});

// `feeCny` null = acara gratis; > 0 = peserta perlu membayar dan mengunggah bukti.
export const eventRegistrations = pgTable(
  "event_registrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: eventRegistrationStatusEnum("status").notNull().default("pending"),
    qrCodeToken: text("qr_code_token").unique(),
    registeredAt: timestamp("registered_at").notNull().defaultNow(),
    // Cabang PPI yang dijawab peserta saat mendaftar, ATAU
    // NON_STUDENT_BRANCH kalau dia bukan mahasiswa Indonesia di Tiongkok.
    // Hanya ditanyakan ke orang yang sensusnya belum lengkap — tanpa ini,
    // "Nanjinger yang belum isi sensus" dan "tamu dari luar" sama-sama muncul
    // sebagai baris kosong dan tidak bisa dibedakan. Jawaban sekali-pakai untuk
    // acara ini saja: TIDAK disalin ke profil user dan tidak dipakai untuk
    // rekap ke pusat (sensus yang berwenang, lihat effectiveBranch()).
    // NULL = pendaftaran lama, sebelum pertanyaan ini ada.
    branch: text("branch"),
    checkedInAt: timestamp("checked_in_at"),
    // Petugas (akun) yang men-scan / menandai hadir. Tiap petugas pakai akunnya
    // sendiri supaya waktu kehadiran bisa ditelusuri ke orangnya.
    checkedInBy: uuid("checked_in_by").references((): AnyPgColumn => users.id),
    // Pembayaran: peserta mengunggah bukti, bendahara acara memverifikasi.
    paymentStatus: paymentStatusEnum("payment_status").notNull().default("not_required"),
    paymentProofUrl: text("payment_proof_url"),
    paymentNote: text("payment_note"),
    paymentVerifiedAt: timestamp("payment_verified_at"),
    paymentVerifiedBy: uuid("payment_verified_by").references((): AnyPgColumn => users.id),
    // Jawaban pertanyaan kustom acara (event_questions): { [questionId]: string }.
    // Multiselect digabung koma. JSON, bukan tabel anak, karena bentuknya bebas
    // per acara dan selalu dibaca bersama registrasinya; pertanyaan yang sudah
    // dihapus menyisakan kunci mati di sini - tidak masalah, diabaikan saat render.
    answersJson: jsonb("answers_json").$type<Record<string, string>>().default({}),
    // Kategori tarif yang dipilih peserta (event_fee_options). NULL = acara
    // gratis, tarif tunggal (events.feeCny), atau pendaftaran lama. Nominal yang
    // wajib dibayar dibaca dari opsinya, bukan disalin ke sini - harga bisa
    // dikoreksi panitia sebelum ada yang bayar.
    feeOptionId: uuid("fee_option_id").references((): AnyPgColumn => eventFeeOptions.id, { onDelete: "set null" }),
    // Snapshot biodata peserta saat mendaftar, HANYA untuk acara requiresBiodata.
    // Diambil dari sensus bila lengkap, dari form bila tidak - dibekukan di sini
    // supaya ekspor daftar peserta selalu utuh tanpa peduli jalur mana dan tanpa
    // ikut berubah kalau sensus orangnya di-update belakangan.
    biodataJson: jsonb("biodata_json").$type<EventBiodata>(),
    // "online" | "offline" - hanya terisi untuk acara offersAttendanceMode
    // (migrasi 0060). NULL = acara tanpa pilihan itu, atau pendaftaran lama.
    attendanceMode: text("attendance_mode"),
  },
  (t) => [uniqueIndex("event_user_unique").on(t.eventId, t.userId)]
);

// Bentuk tetap biodata peserta acara (event_registrations.biodataJson). Cermin
// field data-diri form PPI Tiongkok pusat / sensus, plus tahun angkatan.
// `source` menandai apakah barisnya berasal dari sensus lengkap atau diketik
// sendiri di form pendaftaran.
export type EventBiodata = {
  fullName: string;
  passportNumber: string;
  wechatId: string;
  chinaPhone: string;
  branch: string;
  university: string;
  major: string;
  entryYear: string;
  studentProofUrl: string;
  source: "sensus" | "form";
};

// Kategori tarif per-acara. Nol baris = tarif tunggal events.feeCny (atau
// gratis). >= 1 baris = peserta memilih salah satu saat mendaftar dan nominal
// itulah yang harus dibayar. Contoh: WIF -> "Freshmen" ¥15 / "Non-freshmen"
// ¥25; booth Wonders -> satu baris flat; olahraga Champions -> satu baris per
// nomor (tunggal/ganda/campuran).
export const eventFeeOptions = pgTable("event_fee_options", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  amountCny: integer("amount_cny").notNull(),
  // Tarif early bird kategori ini — dipakai untuk pendaftar yang mendaftar
  // sebelum events.earlyBirdUntil. NULL = kategori ini tidak punya diskon early
  // bird (selalu bayar amountCny, walau acaranya sedang tahap early bird).
  earlyBirdAmountCny: integer("early_bird_amount_cny"),
  // Batas jumlah pendaftar yang boleh memilih kategori ini. NULL = tanpa batas
  // per-kategori (hanya events.capacity yang berlaku). Begitu satu kategori
  // penuh, pendaftaran kategori itu saja yang tertutup — kategori lain jalan
  // terus. Contoh WIF 2026: Freshmen 130, Non-freshmen 20 (jumlahnya = 150 =
  // events.capacity). Boleh dijumlah di bawah events.capacity kalau memang ada
  // sisa kursi yang diurus di luar portal (mis. jatah panitia).
  quota: integer("quota"),
  // Batas pendaftaran kategori ini saja (migrasi 0063). NULL = ikut batas acara.
  // Contoh NYALA: Offline tutup 1 Des, Online ikut batas acara 4 Des.
  registrationDeadline: timestamp("registration_deadline"),
  orderIndex: integer("order_index").notNull().default(0),
});

// Pertanyaan tambahan pada form pendaftaran SATU acara. Tidak semua acara
// butuh - kosong berarti form publik persis seperti dulu (cuma cabang bila
// perlu). Tipe dibatasi yang benar-benar terpakai untuk acara, bukan seluruh
// 18 tipe form keanggotaan yang penuh fitur kuis/grid. `file` = unggah satu
// berkas (PDF/dokumen/gambar) lewat /api/upload; jawabannya URL blob-nya.
export const eventQuestionTypeEnum = pgEnum("event_question_type", [
  "text",
  "textarea",
  "select",
  "radio",
  "multiselect",
  "file",
]);

export const eventQuestions = pgTable("event_questions", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  type: eventQuestionTypeEnum("type").notNull().default("text"),
  // Pilihan untuk select/radio/multiselect, satu opsi per baris.
  options: text("options"),
  required: boolean("required").notNull().default(false),
  orderIndex: integer("order_index").notNull().default(0),
});

// Lamaran volunteer untuk SATU acara, dari orang yang BELUM tentu punya akun
// (justru itu intinya - kekurangan orang biasanya dikejar ke luar PPIT).
// Email wajib karena itulah kunci pembuatan akun undangan saat diterima.
export const volunteerStatusEnum = pgEnum("volunteer_status", ["pending", "approved", "rejected"]);

export const eventVolunteers = pgTable(
  "event_volunteers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    whatsapp: text("whatsapp"),
    // Divisi yang diminati saat melamar; nullable = "bebas". Set null saat
    // divisinya dihapus - lamarannya tetap ada, tinggal dipindah manual.
    divisionId: uuid("division_id").references((): AnyPgColumn => eventDivisions.id, { onDelete: "set null" }),
    note: text("note"),
    status: volunteerStatusEnum("status").notNull().default("pending"),
    // Terisi saat lamaran disetujui: akun (baru invited / sudah ada) yang
    // menerima penugasan kepanitiaannya.
    assignedUserId: uuid("assigned_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  // Satu email satu lamaran per acara - menekan kirim dua kali tidak
  // menggandakan baris.
  (t) => [uniqueIndex("event_volunteer_unique").on(t.eventId, t.email)]
);

// ---------- 4. Content ----------

export const newsArticles = pgTable("news_articles", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  content: text("content"),
  // Rich text versi artikel. `content` di atas sengaja tetap berupa teks polos
  // untuk kartu berita, email, pencarian, dan artikel lama; null berarti
  // artikel belum pernah disimpan lewat editor rich text.
  contentHtml: text("content_html"),
  coverImageUrl: text("cover_image_url"),
  // Freeform tag (e.g. "Pengumuman", "Komunitas") - backs the /news category filter
  // tabs (Goal.md Tier 1 #12), same pattern as events.category.
  category: text("category"),
  authorId: uuid("author_id").references(() => users.id),
  // Acara yang artikel ini liput — NULL untuk berita kabinet biasa. Terisi kalau
  // artikelnya ditulis panitia lewat grant "Post artikel" divisi; grant itu
  // hanya mengizinkan artikel dengan eventId = acara mereka. onDelete set null:
  // acara dihapus, artikelnya tetap ada sebagai berita lepas.
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  status: publishStatusEnum("status").notNull().default("draft"),
  publishedAt: timestamp("published_at"),
});

export const galleryAlbums = pgTable("gallery_albums", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  eventId: uuid("event_id").references(() => events.id),
  coverImageUrl: text("cover_image_url"),
  // Public pages only render highlight photos; this link (usually a Google
  // Drive folder) is where visitors get the full set for an event.
  driveUrl: text("drive_url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const galleryPhotos = pgTable("gallery_photos", {
  id: uuid("id").defaultRandom().primaryKey(),
  albumId: uuid("album_id").notNull().references(() => galleryAlbums.id, { onDelete: "cascade" }),
  imageUrl: text("image_url").notNull(),
  caption: text("caption"),
  // Only highlighted photos appear on public gallery pages; the rest are
  // reachable through the album's driveUrl instead.
  isHighlight: boolean("is_highlight").notNull().default(false),
  uploadedBy: uuid("uploaded_by").references(() => users.id),
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
});

// ---------- 5. Career ----------

export const jobPostings = pgTable("job_postings", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  company: text("company").notNull(),
  location: text("location"),
  type: jobTypeEnum("type").notNull(),
  description: text("description"),
  requirements: text("requirements"),
  applicationDeadline: date("application_deadline"),
  postedBy: uuid("posted_by").references(() => users.id),
  status: jobPostingStatusEnum("status").notNull().default("open"),
  // NULL = melamar lewat form PPIT. Terisi = lamaran dikerjakan di situs
  // perusahaan (https saja, dicek saat disimpan); form PPIT dimatikan.
  applyUrl: text("apply_url"),
  // Klik "Lamar di situs perusahaan" dari anggota yang login. Satu-satunya
  // ukuran untuk lowongan tautan eksternal, karena lamarannya tidak lewat PPIT.
  externalClicks: integer("external_clicks").notNull().default(0),
  // Poster/gambar lowongan (opsional, URL blob publik folder "jobs") -
  // ditampilkan di halaman detail publik dan console.
  imageUrl: text("image_url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const jobApplications = pgTable("job_applications", {
  id: uuid("id").defaultRandom().primaryKey(),
  jobId: uuid("job_id").notNull().references(() => jobPostings.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  resumeUrl: text("resume_url"),
  coverLetter: text("cover_letter"),
  status: jobApplicationStatusEnum("status").notNull().default("submitted"),
  // Catatan internal pengurus; tidak pernah ditampilkan ke pelamar.
  reviewNote: text("review_note"),
  appliedAt: timestamp("applied_at").notNull().defaultNow(),
});

export const careerGuideArticles = pgTable("career_guide_articles", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  content: text("content"),
  category: text("category"),
  authorId: uuid("author_id").references(() => users.id),
  publishedAt: timestamp("published_at"),
});

export const mentorshipApplications = pgTable("mentorship_applications", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  motivation: text("motivation"),
  background: text("background"),
  preferredField: text("preferred_field"),
  status: mentorshipStatusEnum("status").notNull().default("pending"),
  appliedAt: timestamp("applied_at").notNull().defaultNow(),
});

// ---------- 6. Membership ----------

export const recruitmentPeriods = pgTable("recruitment_periods", {
  id: uuid("id").defaultRandom().primaryKey(),
  isOpen: boolean("is_open").notNull().default(false),
  opensAt: timestamp("opens_at"),
  closesAt: timestamp("closes_at"),
  batchLabel: text("batch_label"),
});

export const membershipApplications = pgTable("membership_applications", {
  id: uuid("id").defaultRandom().primaryKey(),
  recruitmentPeriodId: uuid("recruitment_period_id").references(() => recruitmentPeriods.id),
  userId: uuid("user_id").references(() => users.id),
  fullName: text("full_name").notNull(),
  email: text("email").notNull(),
  whatsapp: text("whatsapp"),
  university: text("university"),
  major: text("major"),
  expectedGraduation: text("expected_graduation"),
  divisionInterest: text("division_interest"),
  motivation: text("motivation"),
  commitment: text("commitment"),
  status: membershipApplicationStatusEnum("status").notNull().default("pending"),
  note: text("note"),
  submittedAt: timestamp("submitted_at").notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
  responses: jsonb("responses"),
});

export const membershipFieldTypeEnum = pgEnum("membership_field_type", [
  "text",
  "textarea",
  "email",
  "tel",
  "number",
  "select",
  "radio",
  "multiselect",
  "date",
  "checkbox",
  "rating",
  "image",
  "url",
  "section",
  "time",
  "linear_scale",
  "grid_radio",
  "grid_checkbox",
  "file",
]);

// Configurable fields for the public membership application form (Join Us).
// Admin edits these from /console/membership/form. Core keys map onto the
// structured columns above; any extra custom fields live only in `responses`.
export const membershipFormFields = pgTable("membership_form_fields", {
  id: uuid("id").defaultRandom().primaryKey(),
  key: text("key").notNull().unique(),
  label: text("label").notNull(),
  type: membershipFieldTypeEnum("type").notNull().default("text"),
  placeholder: text("placeholder"),
  helpText: text("help_text"),
  required: boolean("required").notNull().default(false),
  options: text("options"),
  // Extra per-type settings, e.g. rating scale { min, max, lowLabel, highLabel }.
  config: jsonb("config"),
  orderIndex: integer("order_index").notNull().default(0),
  isCore: boolean("is_core").notNull().default(false),
});

// Single-row settings for the membership form itself (the "Setelan" panel):
// title, description, confirmation message, banner toggle, quiz mode, etc.
export const membershipFormMeta = pgTable("membership_form_meta", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull().default("Formulir Pendaftaran Anggota PPIT Nanjing"),
  description: text("description").notNull().default(
    "Formulir ini digunakan untuk mendata mahasiswa Indonesia yang ingin bergabung sebagai anggota resmi PPIT Nanjing. Pastikan data yang diisi valid.",
  ),
  bannerEnabled: boolean("banner_enabled").notNull().default(false),
  confirmationMessage: text("confirmation_message").notNull().default(
    "Terima kasih! Pendaftaran kamu sudah kami terima.",
  ),
  isQuiz: boolean("is_quiz").notNull().default(false),
  collectEmail: boolean("collect_email").notNull().default(true),
  shuffle: boolean("shuffle").notNull().default(false),
  showProgress: boolean("show_progress").notNull().default(false),
  defaultRequired: boolean("default_required").notNull().default(false),
  spreadsheetUrl: text("spreadsheet_url"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type MembershipFormMetaRow = typeof membershipFormMeta.$inferSelect;

// ---------- 7. Inventory & Borrowing ----------

export const contributionTypeEnum = pgEnum("contribution_type", ["donate", "lend_to_org"]);
export const contributionStatusEnum = pgEnum("contribution_status", ["pending", "approved", "rejected"]);

export const procurementUrgencyEnum = pgEnum("procurement_urgency", ["low", "medium", "high"]);
export const procurementStatusEnum = pgEnum("procurement_status", ["pending", "approved", "rejected", "fulfilled"]);

export const inventoryItems = pgTable("inventory_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  category: text("category"),
  description: text("description"),
  imageUrl: text("image_url"),
  totalQuantity: integer("total_quantity").notNull().default(0),
  availableQuantity: integer("available_quantity").notNull().default(0),
  condition: inventoryConditionEnum("condition").notNull().default("good"),
  location: text("location"),
  // Person currently responsible for the item day-to-day (e.g. "STEFAN") -
  // distinct from location (which koper/box it lives in). Sourced from the
  // "PEMEGANG" column when the physical inventory spreadsheet was imported.
  custodian: text("custodian"),
});

export const borrowRequests = pgTable("borrow_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  itemId: uuid("item_id").notNull().references(() => inventoryItems.id, { onDelete: "cascade" }),
  // NULL untuk peminjam EKSTERNAL (pihak luar tanpa akun PPIT). Kontaknya di
  // kolom borrower* di bawah. Diisi hanya untuk peminjam internal (mahasiswa
  // tersensus yang login).
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  // Kontak peminjam eksternal (dari Form Pengajuan Peminjaman Aset). NULL untuk
  // peminjam internal - datanya ada di akun users-nya.
  borrowerName: text("borrower_name"),
  borrowerEmail: text("borrower_email"),
  borrowerWechat: text("borrower_wechat"),
  borrowerPhone: text("borrower_phone"),
  quantity: integer("quantity").notNull().default(1),
  purpose: text("purpose"),
  // Di mana aset akan dipakai (SOP: "lokasi penggunaan"). Beda dari
  // inventory_items.location yang menyatakan di koper/box mana aset disimpan.
  usageLocation: text("usage_location"),
  requestedFrom: date("requested_from"),
  requestedTo: date("requested_to"),
  // URL berkas "Pernyataan Peminjam" yang sudah diunduh, diisi, dan
  // ditandatangani peminjam lalu diunggah kembali (SOP langkah 1). Wajib untuk
  // pengajuan baru; NULL = pengajuan lama sebelum kolom ini ada.
  statementUrl: text("statement_url"),
  status: borrowRequestStatusEnum("status").notNull().default("pending"),
  approvedBy: uuid("approved_by").references(() => users.id),
  requestedAt: timestamp("requested_at").notNull().defaultNow(),
  returnedAt: timestamp("returned_at"),
  // Set when the borrower clicks "Kembalikan" on their profile - flags the row
  // for the console queue ("Konfirmasi Pengembalian") without adding a new
  // enum value. Cleared by markReturned().
  returnRequestedAt: timestamp("return_requested_at"),
});

// Blokir sebuah aset untuk periode tertentu karena akan dipakai acara PPIT
// (SOP langkah 2: "cek jadwal guna menghindari tabrakan waktu"). Versi simpel:
// satu reservasi aktif memblokir SELURUH aset itu sepanjang [reservedFrom,
// reservedTo] — pengajuan peminjaman yang rentang tanggalnya beririsan ditolak.
export const itemReservations = pgTable("item_reservations", {
  id: uuid("id").defaultRandom().primaryKey(),
  itemId: uuid("item_id").notNull().references(() => inventoryItems.id, { onDelete: "cascade" }),
  // Tautan opsional ke acara; kalau acaranya dihapus reservasinya tetap ada
  // (alasannya sudah tersimpan sebagai teks).
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  reason: text("reason").notNull(),
  reservedFrom: date("reserved_from").notNull(),
  reservedTo: date("reserved_to").notNull(),
  status: itemReservationStatusEnum("status").notNull().default("active"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const inventoryAuditLogs = pgTable("inventory_audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  itemId: uuid("item_id").notNull().references(() => inventoryItems.id, { onDelete: "cascade" }),
  performedBy: uuid("performed_by").references(() => users.id),
  action: inventoryAuditActionEnum("action").notNull(),
  quantityDelta: integer("quantity_delta").notNull().default(0),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Member-donated / member-loaned personal items (§4a). Stays a separate table
// from inventoryItems until an admin approves it into the org's own catalog -
// a contributed item is NOT org property until then.
export const itemContributions = pgTable("item_contributions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category"),
  description: text("description"),
  imageUrl: text("image_url"),
  condition: inventoryConditionEnum("condition").notNull().default("good"),
  contributionType: contributionTypeEnum("contribution_type").notNull(),
  expectedReturnDate: date("expected_return_date"), // only when contributionType = lend_to_org
  status: contributionStatusEnum("status").notNull().default("pending"),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Member-requested procurement (§4b) - asking PPIT to buy a new item, distinct
// from donating/lending a personal one (§4a).
export const procurementRequests = pgTable("procurement_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  itemName: text("item_name").notNull(),
  category: text("category"),
  justification: text("justification"),
  imageUrl: text("image_url"), // optional reference photo supplied by the requester
  estimatedCost: integer("estimated_cost"), // whole-number RMB (no decimals) per 2026-08-15 decision
  urgency: procurementUrgencyEnum("urgency").notNull().default("medium"),
  status: procurementStatusEnum("status").notNull().default("pending"),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  fulfilledAt: timestamp("fulfilled_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// PPIT lending its OWN assets to an external (non-registered) party (§4c). This
// is an admin-only action; borrowerName is free text (not a users FK) because
// the borrower is by definition outside the org. recordedBy captures which PPIT
// member ran the transaction.
export const externalLoans = pgTable("external_loans", {
  id: uuid("id").defaultRandom().primaryKey(),
  itemId: uuid("item_id").notNull().references(() => inventoryItems.id, { onDelete: "cascade" }),
  borrowerName: text("borrower_name").notNull(),
  borrowerContact: text("borrower_contact"),
  purpose: text("purpose"),
  quantity: integer("quantity").notNull().default(1),
  conditionOut: inventoryConditionEnum("condition_out"),
  conditionIn: inventoryConditionEnum("condition_in"), // filled on return
  loanedAt: timestamp("loaned_at").notNull().defaultNow(),
  expectedReturnAt: date("expected_return_at"),
  returnedAt: timestamp("returned_at"),
  // Nullable (unlike a normal owning-row userId) because this is a "who did
  // this" audit reference like authorId/approvedBy/reviewedBy elsewhere in
  // this file, not the row's owner - deleteUser() (admin-users.ts) nulls it
  // out before deleting a user, same as those.
  recordedBy: uuid("recorded_by").references(() => users.id),
  status: externalLoanStatusEnum("status").notNull().default("active"),
  notes: text("notes"),
});

// ---------- 8. Admin & System ----------

export const reports = pgTable("reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  type: reportTypeEnum("type").notNull(),
  generatedBy: uuid("generated_by").references(() => users.id),
  parametersJson: jsonb("parameters_json"),
  fileUrl: text("file_url"),
  generatedAt: timestamp("generated_at").notNull().defaultNow(),
});

export const notificationTemplates = pgTable("notification_templates", {
  id: uuid("id").defaultRandom().primaryKey(),
  key: text("key").notNull().unique(),
  channel: notificationChannelEnum("channel").notNull(),
  subject: text("subject"),
  bodyTemplate: text("body_template").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const notifications = pgTable("notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: uuid("template_id").references(() => notificationTemplates.id),
  title: text("title").notNull(),
  body: text("body"),
  isRead: boolean("is_read").notNull().default(false),
  relatedEntityType: text("related_entity_type"),
  relatedEntityId: uuid("related_entity_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const helpArticles = pgTable("help_articles", {
  id: uuid("id").defaultRandom().primaryKey(),
  section: text("section").notNull(),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  content: text("content"),
  authorId: uuid("author_id").references(() => users.id),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  // Artikel Help Center defaultnya internal (cuma kebaca pengurus di
  // /console/docs). Nyalakan ini untuk yang relevan buat anggota/pengguna
  // umum - baru muncul di halaman publik /help. Default false = semua artikel
  // lama (panduan operasional console) tetap tertutup, tanpa migrasi data.
  isPublic: boolean("is_public").notNull().default(false),
  // --- Guidebook maba (docs/Guidebook Maba.md) ---
  // Topik guidebook = artikel yang `phase`-nya terisi. `content` tetap yang
  // disunting pengurus dan jadi sumber kebenaran; `parsed_markdown` cuma
  // ditulis script ingest supaya panel merge bisa membandingkan versi PDF
  // dengan versi yang sudah diedit.
  phase: text("phase"),
  sortOrder: integer("sort_order").notNull().default(0),
  sourceLabel: text("source_label"),
  sourceDocSlug: text("source_doc_slug"),
  parsedMarkdown: text("parsed_markdown"),
  reviewedAt: timestamp("reviewed_at"),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  expiresAt: timestamp("expires_at"),
  // Terjemahan Inggris untuk /help publik. Diisi script ingest dari berkas
  // docs/guidebook/en/*.md (title_en/section_en dari manifest); null artinya
  // belum ada terjemahan dan halaman jatuh ke teks Indonesia.
  titleEn: text("title_en"),
  sectionEn: text("section_en"),
  contentEn: text("content_en"),
}, (t) => [
  index("help_articles_phase_idx").on(t.phase, t.sortOrder),
]);

export const releaseNotes = pgTable("release_notes", {
  id: uuid("id").defaultRandom().primaryKey(),
  version: text("version").notNull(),
  summary: text("summary").notNull(),
  details: text("details"),
  publishedBy: uuid("published_by").references(() => users.id),
  publishedAt: timestamp("published_at").notNull().defaultNow(),
});

// In-app feedback widget submissions (floating widget + element picker on every
// page). userId is nullable - feedback can be submitted while logged out.
export const feedback = pgTable("feedback", {
  id: uuid("id").defaultRandom().primaryKey(),
  category: feedbackCategoryEnum("category").notNull(),
  message: text("message").notNull(),
  status: feedbackStatusEnum("status").notNull().default("new"),
  userId: uuid("user_id").references(() => users.id),
  userEmail: text("user_email"), // snapshot at submit time, survives account deletion
  pagePath: text("page_path").notNull(),
  // Element-picker capture: which DOM node the reporter clicked, described in
  // multiple redundant ways since a CSS selector alone can drift as the UI changes.
  elementSelector: text("element_selector"),
  elementDescription: text("element_description"),
  elementRect: jsonb("element_rect"), // { x, y, width, height } at capture time
  viewport: jsonb("viewport"), // { width, height }
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ---------- Relations (for Drizzle's relational query API) ----------

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  sensusProfile: one(sensusProfiles, { fields: [users.id], references: [sensusProfiles.userId] }),
  departmentMemberships: many(departmentMembers),
  eventRegistrations: many(eventRegistrations),
  jobApplications: many(jobApplications),
  borrowRequests: many(borrowRequests),
}));

export const regionalBranchesRelations = relations(regionalBranches, ({ many }) => ({
  universities: many(branchUniversities),
}));

export const branchUniversitiesRelations = relations(branchUniversities, ({ one }) => ({
  branch: one(regionalBranches, {
    fields: [branchUniversities.branchId],
    references: [regionalBranches.id],
  }),
}));

export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
  rolePermissions: many(rolePermissions),
}));

export const departmentsRelations = relations(departments, ({ one, many }) => ({
  parent: one(departments, { fields: [departments.parentDepartmentId], references: [departments.id] }),
  members: many(departmentMembers),
  events: many(events),
}));

export const eventsRelations = relations(events, ({ one, many }) => ({
  department: one(departments, { fields: [events.departmentId], references: [departments.id] }),
  registrations: many(eventRegistrations),
  galleryAlbums: many(galleryAlbums),
  feeOptions: many(eventFeeOptions),
}));

export const eventFeeOptionsRelations = relations(eventFeeOptions, ({ one }) => ({
  event: one(events, { fields: [eventFeeOptions.eventId], references: [events.id] }),
}));

export const inventoryItemsRelations = relations(inventoryItems, ({ many }) => ({
  borrowRequests: many(borrowRequests),
  auditLogs: many(inventoryAuditLogs),
}));

export const jobPostingsRelations = relations(jobPostings, ({ many }) => ({
  applications: many(jobApplications),
}));

// ---------- Konten kota Nanjing (Places, Universities) ----------
// Mirrors what the Chongqing chapter site offers under "Discover", adapted to
// Nanjing. See docs/Perbandingan dengan PPIT Chongqing.md.

export const placeCategoryEnum = pgEnum("place_category", [
  "tourism",
  "spiritual",
  "practical",
  "culture",
  "nature",
  "food",
  "shopping",
]);

// Tempat wisata / ibadah / fasilitas penting, dikelompokkan per distrik Nanjing.
export const places = pgTable("places", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  nameZh: text("name_zh"),
  // Auto-diisi Groq saat admin submit dalam Bahasa Indonesia (lihat
  // translateFields() di lib/groq.ts + city-content.ts) - null berarti belum
  // diterjemahkan atau AI gagal, halaman publik fallback ke kolom ID-nya.
  // Admin bisa menimpa manual lewat form edit; sekali diisi manual, submit
  // berikutnya TIDAK menerjemahkan ulang (lihat catatan di createPlace/updatePlace).
  nameEn: text("name_en"),
  category: placeCategoryEnum("category").notNull().default("tourism"),
  district: text("district"),
  description: text("description"),
  descriptionEn: text("description_en"),
  address: text("address"),
  addressZh: text("address_zh"),
  addressEn: text("address_en"),
  imageUrl: text("image_url"),
  mapUrl: text("map_url"),
  orderIndex: integer("order_index").notNull().default(0),
  published: boolean("published").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Direktori kampus. `district` sengaja teks bebas, bukan enum: daftar distrik
// Nanjing bisa berubah dan admin harus bisa menambah tanpa migrasi.
export const universities = pgTable("universities", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  nameZh: text("name_zh"),
  abbreviation: text("abbreviation"),
  // Sumbu pengelompokan yang benar adalah KOTA, bukan distrik: kampus-kampus ini
  // tersebar di 9 kota naungan (lihat coverageCities), bukan cuma di Nanjing.
  // `district` tetap ada untuk kampus Nanjing yang diketahui distriknya.
  city: text("city"),
  district: text("district"),
  // Nama penanggung jawab & kontaknya diisi pengurus - tidak boleh ditebak.
  coordinatorName: text("coordinator_name"),
  coordinatorEmail: text("coordinator_email"),
  description: text("description"),
  descriptionEn: text("description_en"),
  websiteUrl: text("website_url"),
  logoUrl: text("logo_url"),
  studentCount: integer("student_count"),
  isPartner: boolean("is_partner").notNull().default(false),
  orderIndex: integer("order_index").notNull().default(0),
  published: boolean("published").notNull().default(true),
});

// Teks pengantar per distrik pada halaman Universities (Chongqing memberi tiap
// distrik satu paragraf konteks). Dipisah dari `universities` supaya tidak
// diulang di setiap baris kampus.
export const districts = pgTable("districts", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull().unique(),
  nameZh: text("name_zh"),
  // Auto-diisi Groq (lihat translateFields() di lib/groq.ts) - `name` distrik
  // sengaja tidak punya varian *_en (nama distrik/geografis, tidak diterjemahkan).
  // Tampil di /map saat distriknya dipilih (src/components/map/district-explorer.tsx).
  description: text("description"),
  descriptionEn: text("description_en"),
  orderIndex: integer("order_index").notNull().default(0),
});

// ---------- Catalogue (merchandise, sponsorship, donasi) ----------

export const merchandiseStatusEnum = pgEnum("merchandise_status", ["available", "preorder", "unavailable"]);

// Etalase, bukan toko: tidak ada keranjang atau pembayaran. Chongqing pun
// menandai seluruh itemnya "Unavailable".
export const merchandise = pgTable("merchandise", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  // Auto-diisi Groq - lihat catatan di places.nameEn.
  nameEn: text("name_en"),
  description: text("description"),
  descriptionEn: text("description_en"),
  priceCny: integer("price_cny"),
  imageUrl: text("image_url"),
  status: merchandiseStatusEnum("status").notNull().default("unavailable"),
  contactNote: text("contact_note"),
  orderIndex: integer("order_index").notNull().default(0),
  published: boolean("published").notNull().default(true),
});

export const sponsorTierEnum = pgEnum("sponsor_tier", ["platinum", "gold", "silver", "partner"]);

export const sponsors = pgTable("sponsors", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  tier: sponsorTierEnum("tier").notNull().default("partner"),
  logoUrl: text("logo_url"),
  websiteUrl: text("website_url"),
  description: text("description"),
  // Auto-diisi Groq - lihat catatan di places.nameEn. `name` sponsor sengaja
  // TIDAK punya varian *_en: nama organisasi/merek adalah nama diri, tidak
  // pernah diterjemahkan.
  descriptionEn: text("description_en"),
  orderIndex: integer("order_index").notNull().default(0),
  published: boolean("published").notNull().default(true),
});

export const donationStatusEnum = pgEnum("donation_status", ["pending", "verified", "rejected"]);

// Donasi dicatat, BUKAN diproses. Alipay/WeChat Pay tidak bisa diintegrasikan
// tanpa merchant account berbadan hukum Tiongkok, dan QR pribadi tidak punya
// webhook - jadi donatur mengirim lewat QR lalu melaporkannya di sini, dan
// admin memverifikasi manual. Aplikasi tidak pernah menyentuh uang.
export const donations = pgTable("donations", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").references(() => users.id),
  donorName: text("donor_name").notNull(),
  amountCny: integer("amount_cny"),
  method: text("method"),
  message: text("message"),
  proofUrl: text("proof_url"),
  anonymous: boolean("anonymous").notNull().default(false),
  status: donationStatusEnum("status").notNull().default("pending"),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  verifiedAt: timestamp("verified_at"),
});

// Nomor/QR tujuan donasi, dikelola admin. Satu baris per kanal supaya bisa
// ditambah (Alipay, WeChat, transfer bank Indonesia) tanpa ubah kode.
export const donationChannels = pgTable("donation_channels", {
  id: uuid("id").defaultRandom().primaryKey(),
  label: text("label").notNull(),
  accountName: text("account_name"),
  accountDetail: text("account_detail"),
  qrImageUrl: text("qr_image_url"),
  instructions: text("instructions"),
  orderIndex: integer("order_index").notNull().default(0),
  published: boolean("published").notNull().default(true),
});

// ---------- Panitia acara, sertifikat, pembayaran ----------
// Menutup "Work Ledger", "Daftar jadi panitia + sertifikat", dan "Verifikasi
// Pembayaran" dari Website Ideas. Lihat Obsidian: Projects/PPIT Nanjing/Status Pekerjaan.

// Peran panitia bersifat PER-ACARA, bukan per-kabinet: bendahara sebuah acara
// belum tentu bendahara kabinet (ini keluhan eksplisit di dokumen ide). Karena
// itu tabelnya terpisah dari departmentMembers.
// Peran seseorang DI DALAM unitnya, bukan nama unitnya. Digabung dengan nama
// divisi inilah sebutan lengkapnya terbentuk: "ketua" + divisi "Perlengkapan"
// = Ketua Departemen Perlengkapan; "ketua" tanpa divisi = Ketua Pelaksana.
//
// `role` menentukan TINGKAT akses konsol per-acara (lihat src/lib/event-access.ts
// + event-capabilities.ts): ketua/wakil/sekretaris/supervisor = BPH Panitia
// (semua fitur acaranya); selain itu = panitia biasa (fitur dasar saja). Fitur
// KHUSUS (scan, sertifikat, galeri, keuangan, pinjam aset, artikel) dicentang
// per divisi di `eventDivisions.grantedCapabilities`, bukan lewat peran.
// "humas"/"acara"/"logistik"/"dokumentasi" = label peran fungsional untuk
// tampilan + sertifikat, tidak memberi akses ekstra sendiri. "anggota" = panitia
// biasa.
export const eventCommitteeRoleEnum = pgEnum("event_committee_role", [
  "ketua",
  "wakil",
  "sekretaris",
  "bendahara",
  // Supervisory Committee — pengawas dari kabinet yang tidak memegang jabatan
  // pelaksana di acaranya, tapi harus tercatat sebagai bagian kepanitiaan.
  "supervisor",
  "humas",
  "acara",
  "logistik",
  "dokumentasi",
  "anggota",
  // Kadiv (Ketua Divisi) acara — dipilih lewat Oprek Kadiv, lalu ikut mengelola
  // Oprek anggota (satu formulir untuk semua divisi). Akses acaranya sama dengan
  // panitia biasa (fitur dasar + grant divisinya); bukan BPH Panitia.
  // Ditambahkan migrasi 0052 (ADD VALUE ditaruh di akhir enum).
  "kadiv",
]);

// Struktur kepanitiaan SATU acara: Departemen → sub-tim, mis. "Perlengkapan"
// yang menaungi "Konsumsi", "Perlengkapan", dan "Sound System".
//
// Bertingkat lewat `parentDivisionId` ke dirinya sendiri, pola yang sama dengan
// `departments.parentDepartmentId` — sengaja, supaya kedalamannya tidak dikunci
// dua tingkat. Nama divisinya teks bebas, BUKAN enum: tiap acara boleh punya
// susunan sendiri (WIF cuma satu contoh; acara berikutnya belum tentu sama),
// dan menambah enum tiap kali ada acara baru akan berarti migrasi tiap kali.
//
// Sengaja TERPISAH dari `departments` (struktur kepengurusan kabinet). Itulah
// inti keluhan yang mendasari fitur ini: bendahara acara ≠ bendahara kabinet,
// dan seseorang bisa jadi Ketua Departemen Perlengkapan di satu acara tanpa
// memegang jabatan struktural apa pun.
//
// Belum ada lapisan template ("simpan struktur WIF, pakai ulang tahun depan").
// Baris ini sudah berdiri sendiri per acara, jadi template nanti cukup jadi
// tabel baru yang MENYALIN ke sini — tidak perlu memigrasikan data yang ada.
export const eventDivisions = pgTable("event_divisions", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  parentDivisionId: uuid("parent_division_id").references((): AnyPgColumn => eventDivisions.id, {
    onDelete: "cascade",
  }),
  name: text("name").notNull(),
  // Target jumlah orang, mis. "(2 orang)" di slide job description. Nullable —
  // tidak semua divisi punya target, dan menebak angkanya lebih buruk daripada
  // mengosongkan. Dipakai untuk menampilkan "masih kurang N".
  quota: integer("quota"),
  // Jobdesc bebas, satu poin per baris — pola yang sama dengan `events.agenda`,
  // karena formulir adminnya juga satu textarea. Sebelumnya isi slide seperti
  // "Menyiapkan konsumsi saat acara" hidup di PowerPoint saja dan panitianya
  // tidak bisa membukanya di portal.
  jobDescription: text("job_description"),
  orderIndex: integer("order_index").notNull().default(0),
  // Kapabilitas khusus yang dicentang BPH Panitia untuk divisi ini — subset dari
  // GRANTABLE_CAPABILITIES (src/lib/event-capabilities.ts): "event.issueCertificates",
  // "event.manageGallery", "event.manageFinance", "event.borrowAssets",
  // "event.postArticle", "event.scanAttendance". Semua anggota divisi ikut dapat.
  // [] = anggotanya hanya fitur dasar.
  grantedCapabilities: text("granted_capabilities").array().notNull().default([]),
});

export const eventCommittee = pgTable(
  "event_committee",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // Divisi tempat orang ini ditempatkan di acara tsb. NULL = ditugaskan
    // sebelum struktur divisi ada, atau memang panitia inti tanpa divisi.
    // onDelete "set null": menghapus divisi tidak boleh ikut menghapus catatan
    // bahwa orangnya pernah jadi panitia acara itu.
    divisionId: uuid("division_id").references((): AnyPgColumn => eventDivisions.id, { onDelete: "set null" }),
    // Peran fungsional orang ini di kepanitiaan acara — DAN kunci hak akses
    // konsol untuk acara ini (src/lib/event-access.ts). `divisionId` di atas
    // hanya menempatkannya di bagan; `role` yang menentukan dia bisa apa.
    role: eventCommitteeRoleEnum("role").notNull().default("anggota"),
    // Catatan tugas spesifik, mis. "PJ konsumsi". Bebas supaya tidak perlu
    // menambah enum tiap kali ada peran baru.
    note: text("note"),
    assignedAt: timestamp("assigned_at").notNull().defaultNow(),
    // Absensi kehadiran panitia lewat scan QR (pola yang sama dengan tiket
    // peserta). Token dibuat lazily saat panitia membuka halaman tiket
    // kepanitiannya - bukan saat penugasan - supaya baris lama tidak perlu
    // backfill dan semua jalur penugasan (Work Ledger maupun approve volunteer)
    // otomatis tercakup.
    attendanceToken: text("attendance_token").unique(),
    checkedInAt: timestamp("checked_in_at"),
    // Petugas Pendataan (akun) yang men-scan tiket kepanitiaan ini.
    checkedInBy: uuid("checked_in_by").references((): AnyPgColumn => users.id),
  },
  // Satu orang satu peran per acara; ganti peran = update, bukan baris baru.
  (t) => [uniqueIndex("event_committee_unique").on(t.eventId, t.userId)],
);

// Kredit / arsip kepanitiaan — FITUR TERPISAH dari event_committee (Spesifikasi
// §10). Diisi Sekretaris saat LPJ sebagai daftar "siapa saja panitianya" untuk
// ditampilkan di halaman acara publik. Mengisi baris di sini TIDAK memberi akses
// apa pun — event_committee yang mengatur akses selama acara berjalan; ini murni
// tampilan. `userId` opsional (boleh nama bebas untuk orang tanpa akun);
// `displayName` selalu terisi sebagai snapshot supaya kreditnya utuh walau akun
// dihapus.
export const eventCredits = pgTable("event_credits", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  displayName: text("display_name").notNull(),
  // Label peran bebas untuk tampilan, mis. "Ketua Pelaksana", "Divisi Acara".
  roleLabel: text("role_label"),
  orderIndex: integer("order_index").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Sertifikat tidak dibuat otomatis: file-nya diunggah/dibuat di luar aplikasi,
// di sini hanya dicatat + ditautkan. `fileUrl` boleh berupa tautan Google Drive
// (dokumen ide menyebut ini eksplisit kalau storage terbatas).
export const certificateKindEnum = pgEnum("certificate_kind", ["peserta", "panitia", "pemateri", "lainnya"]);

export const certificates = pgTable("certificates", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  kind: certificateKindEnum("kind").notNull().default("peserta"),
  title: text("title").notNull(),
  fileUrl: text("file_url"),
  issuedAt: timestamp("issued_at").notNull().defaultNow(),
  issuedBy: uuid("issued_by").references(() => users.id),
});

export const eventDivisionsRelations = relations(eventDivisions, ({ one, many }) => ({
  event: one(events, { fields: [eventDivisions.eventId], references: [events.id] }),
  parent: one(eventDivisions, {
    fields: [eventDivisions.parentDivisionId],
    references: [eventDivisions.id],
    relationName: "divisionParent",
  }),
  children: many(eventDivisions, { relationName: "divisionParent" }),
  members: many(eventCommittee),
}));

export const eventCommitteeRelations = relations(eventCommittee, ({ one }) => ({
  event: one(events, { fields: [eventCommittee.eventId], references: [events.id] }),
  division: one(eventDivisions, { fields: [eventCommittee.divisionId], references: [eventDivisions.id] }),
  user: one(users, { fields: [eventCommittee.userId], references: [users.id] }),
}));

export const certificatesRelations = relations(certificates, ({ one }) => ({
  event: one(events, { fields: [certificates.eventId], references: [events.id] }),
  user: one(users, { fields: [certificates.userId], references: [users.id] }),
}));

// ---------- Wilayah naungan PPIT Nanjing ----------
// SENGAJA TERPISAH dari `regionalBranches`. Yang itu berisi 32 cabang PPI
// se-Tiongkok; yang ini 9 kota di bawah naungan PPIT Nanjing (Nanjing, Huai'an,
// Jurong, Lianyungang, Ma'anshan, Taizhou, Xuzhou, Yancheng, Zhenjiang) yang
// bahkan melintasi provinsi - Ma'anshan ada di Anhui, sisanya Jiangsu.
// Mencampur keduanya akan merusak peta cabang nasional yang sudah ada.
//
// Batas wilayahnya statis di src/data/nanjing-coverage.geo.json; tabel ini hanya
// menyimpan yang berubah: jumlah mahasiswa dan kontak. `slug` mencocokkan
// properties.id di berkas GeoJSON.
export const coverageCities = pgTable("coverage_cities", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  label: text("label").notNull(),
  memberCount: integer("member_count"),
  contactInfo: text("contact_info"),
  note: text("note"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ---------- Short link (custom redirect) ----------
// Tautan pendek khusus PPIT Nanjing, mis. nanjing.ppitiongkok.com/l/xxx yang
// meneruskan ke dokumen/berkas (Google Drive, Vercel Blob, dsb). Dipakai pengurus
// untuk menyebarkan dokumentasi & berkas selama satu periode kepengurusan.
// Grup per periode lewat tabel `managementPeriods` (FK opsional) supaya link bisa
// difilter/diarsipkan saat turnover kepengurusan berganti.
export const shortLinkCategoryEnum = pgEnum("short_link_category", [
  "documentation",
  "file",
  "form",
  "other",
]);

export const managementPeriods = pgTable("management_periods", {
  id: uuid("id").defaultRandom().primaryKey(),
  label: text("label").notNull().unique(),
  startsAt: timestamp("starts_at"),
  endsAt: timestamp("ends_at"),
  isCurrent: boolean("is_current").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const shortLinks = pgTable(
  "short_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull().unique(),
    targetUrl: text("target_url").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    category: shortLinkCategoryEnum("category").notNull().default("other"),
    managementPeriodId: uuid("management_period_id").references(() => managementPeriods.id),
    isActive: boolean("is_active").notNull().default(true),
    expiresAt: timestamp("expires_at"),
    clickCount: integer("click_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("short_links_slug_idx").on(t.slug)],
);

export const managementPeriodRelations = relations(managementPeriods, ({ many, one }) => ({
  links: many(shortLinks),
  creator: one(users, { fields: [managementPeriods.createdBy], references: [users.id] }),
}));

export const shortLinkRelations = relations(shortLinks, ({ one }) => ({
  managementPeriod: one(managementPeriods, {
    fields: [shortLinks.managementPeriodId],
    references: [managementPeriods.id],
  }),
  creator: one(users, { fields: [shortLinks.createdBy], references: [users.id] }),
}));

// ---------- Drive folder mapping ----------
// Pemetaan (periode, divisi) -> folder id di Google Drive, supaya kita tidak
// membuat ulang folder tiap kali dan tahu persis letak tiap folder untuk
// enforce akses (anggota boleh CRUD folder divisinya, divisi lain read-only).
export const driveFolders = pgTable(
  "drive_folders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    managementPeriodId: uuid("management_period_id").references(() => managementPeriods.id),
    departmentId: uuid("department_id").references(() => departments.id),
    name: text("name").notNull(),
    driveFolderId: text("drive_folder_id").notNull(),
    parentDriveFolderId: text("parent_drive_folder_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // Prevents resolveDriveFolder()'s select-then-insert race from forking a
    // (period, division) pair into two Drive folders + two DB rows. Two
    // partial indexes because Postgres treats NULL as distinct in a plain
    // unique index, which would let the period-level row (departmentId
    // NULL) duplicate freely otherwise.
    uniqueIndex("drive_folders_period_dept_idx")
      .on(t.managementPeriodId, t.departmentId)
      .where(sql`${t.departmentId} IS NOT NULL`),
    uniqueIndex("drive_folders_period_only_idx")
      .on(t.managementPeriodId)
      .where(sql`${t.departmentId} IS NULL`),
  ],
);

// ---------- Design lab vote (temporary) ----------
export const designVotes = pgTable("design_votes", {
  id: uuid("id").defaultRandom().primaryKey(),
  voterName: text("voter_name").notNull(),
  voterCity: text("voter_city"),
  voterToken: text("voter_token").notNull().unique(),
  rank1: text("rank_1").notNull(),
  rank2: text("rank_2").notNull(),
  rank3: text("rank_3").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ---------- Evaluasi acara (pasca-acara) ----------
// Satu baris = satu respons evaluasi. Dua audiens di satu tabel, dibedakan
// `audience`:
// - "peserta": respons peserta acara. Identitas boleh kosong; `anonymous`
//   menyembunyikan nama/kota di laporan. Token perangkat + unique (event,
//   token) mencegah isi dobel, tanpa perlu akun.
// - "panitia": evaluasi kolektif panitia acara ini (wajib login + tercatat di
//   event_committee). Identitasnya akun (userId), divisinya snapshot saat
//   mengisi (divisionId), token `panitia:<userId>` = kunci dedup per orang.
//   Jendela pengisiannya diatur BPH lewat events.committee_eval_opens_at /
//   committee_eval_closes_at (lihat src/lib/committee-evaluation.ts).
export const eventEvaluations = pgTable(
  "event_evaluations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    // Audiens respons; CHECK constraint-nya di drizzle/0046_committee_evaluation_on_builder.sql.
    audience: text("audience").notNull().default("peserta"),
    // 4 penilaian bawaan (template WIF / umum). NULL untuk respons acara yang
    // memakai pertanyaan buatan panitia: jawabannya ada di eventEvaluationAnswers.
    // Dipakai juga sebagai pembeda: ratingRegistration IS NULL = respons kustom.
    ratingRegistration: integer("rating_registration"),
    ratingFacilities: integer("rating_facilities"),
    ratingCgt: integer("rating_cgt"),
    ratingOverall: integer("rating_overall"),
    improveRegistration: text("improve_registration"),
    improveFacilities: text("improve_facilities"),
    cgtMessage: text("cgt_message"),
    improveService: text("improve_service"),
    overallMessage: text("overall_message"),
    heartwarming: text("heartwarming"),
    respondentName: text("respondent_name"),
    respondentCity: text("respondent_city"),
    anonymous: boolean("anonymous").notNull().default(false),
    responderToken: text("responder_token").notNull(),
    // Khusus audiens "panitia": pengisi (akun) + snapshot divisinya saat mengisi.
    // NULL di respons peserta. onDelete set null: evaluasi tetap ada walau akun
    // atau divisi dihapus — ini umpan balik internal, bukan arsip keanggotaan.
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    divisionId: uuid("division_id").references((): AnyPgColumn => eventDivisions.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("event_evaluations_event_token_idx").on(t.eventId, t.responderToken),
    // Satu orang satu evaluasi panitia per acara. Partial: respons peserta
    // (userId NULL) tidak ikut aturan ini.
    uniqueIndex("event_evaluations_committee_user_idx")
      .on(t.eventId, t.userId)
      .where(sql`${t.audience} = 'panitia'`),
  ],
);

// Pertanyaan evaluasi buatan panitia (pola sama dengan eventQuestions untuk form
// pendaftaran, tapi tabel terpisah supaya form pendaftaran tidak ikut berubah).
// Acara tanpa baris di sini memakai template tetap (event-evaluation-template.ts
// untuk peserta, committee-evaluation.ts untuk panitia). `type`: rating (1-10) |
// stars (1-5) | text | textarea | select | radio | multiselect. `audience`
// memisahkan form untuk peserta dan form untuk panitia pada acara yang sama.
export const eventEvaluationQuestions = pgTable(
  "event_evaluation_questions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    // "peserta" | "panitia"; CHECK constraint-nya di drizzle/0046_committee_evaluation_on_builder.sql.
    audience: text("audience").notNull().default("peserta"),
    label: text("label").notNull(),
    type: text("type").notNull(),
    // Pilihan untuk select/radio/multiselect, satu opsi per baris.
    options: text("options"),
    required: boolean("required").notNull().default(true),
    orderIndex: integer("order_index").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("event_evaluation_questions_event_idx").on(t.eventId, t.orderIndex)],
);

// Jawaban satu pertanyaan dalam satu respons. question_label/question_type adalah
// salinan saat dijawab: menghapus pertanyaan (question_id jadi NULL) tidak
// menghilangkan jawaban yang sudah terkumpul.
export const eventEvaluationAnswers = pgTable(
  "event_evaluation_answers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    evaluationId: uuid("evaluation_id")
      .notNull()
      .references(() => eventEvaluations.id, { onDelete: "cascade" }),
    questionId: uuid("question_id").references(() => eventEvaluationQuestions.id, { onDelete: "set null" }),
    questionLabel: text("question_label").notNull(),
    questionType: text("question_type").notNull(),
    // Teks, atau pilihan (multiselect: satu opsi per baris).
    valueText: text("value_text"),
    // Nilai rating 1-10.
    valueNumber: integer("value_number"),
  },
  (t) => [
    index("event_evaluation_answers_evaluation_idx").on(t.evaluationId),
    index("event_evaluation_answers_question_idx").on(t.questionId),
  ],
);

// ---------- Guidebook maba (issue #65, docs/Guidebook Maba.md) ----------
// Migrasinya: drizzle/0057_guidebook.sql. `tsv` ikut dipetakan di sini walau
// tidak pernah dibaca lewat Drizzle: kalau tidak, `db:push` menganggapnya kolom
// asing dan menawarkan DROP, sementara query FTS-nya (P4) masih memakainya.
const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

// Provenance: PDF sumber tiap topik. Bukan sumber kebenaran, cuma jejak asal
// dan hash supaya ingest ulang bisa melewati file yang tidak berubah.
export const guideDocuments = pgTable("guide_documents", {
  slug: text("slug").primaryKey(),
  title: text("title").notNull(),
  sourceLabel: text("source_label").notNull(),
  pdfUrl: text("pdf_url"),
  pdfHash: text("pdf_hash"),
  pageCount: integer("page_count"),
  version: text("version"),
  ingestedAt: timestamp("ingested_at").notNull().defaultNow(),
});

// Potongan artikel untuk pencarian. Ordinalnya stabil per artikel, jadi
// chunker_version di guide_meta menandai kapan potongan lama perlu dibuang.
export const guideChunks = pgTable(
  "guide_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    articleId: uuid("article_id")
      .notNull()
      .references(() => helpArticles.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    heading: text("heading"),
    pageFrom: integer("page_from"),
    pageTo: integer("page_to"),
    text: text("text").notNull(),
    textStemmed: text("text_stemmed").notNull().default(""),
    // Ekspresinya harus sama persis dengan drizzle/0057_guidebook.sql, kalau
    // tidak `db:push` akan terus menganggap kolomnya berubah.
    tsv: tsvector("tsv").generatedAlwaysAs(
      sql`to_tsvector('simple'::regconfig, coalesce("heading", '') || ' ' || "text" || ' ' || "text_stemmed")`,
    ),
  },
  (t) => [
    uniqueIndex("guide_chunks_article_ordinal_idx").on(t.articleId, t.ordinal),
    index("guide_chunks_tsv_idx").using("gin", t.tsv),
  ],
);

// Satu baris (one_row selalu true). corpus_version = kunci cache jawaban,
// ai_enabled = kill switch tanpa deploy.
export const guideMeta = pgTable("guide_meta", {
  oneRow: boolean("one_row").primaryKey().default(true),
  corpusVersion: bigint("corpus_version", { mode: "number" }).notNull().default(1),
  chunkerVersion: integer("chunker_version").notNull().default(1),
  aiEnabled: boolean("ai_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Cache jawaban per versi korpus. Kuncinya menyertakan corpus_version, jadi
// konten yang berubah tidak perlu menghapus baris lama.
export const guideAnswers = pgTable(
  "guide_answers",
  {
    questionHash: text("question_hash").notNull(),
    corpusVersion: bigint("corpus_version", { mode: "number" }).notNull(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    chunkIds: uuid("chunk_ids").array().notNull(),
    hits: integer("hits").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.questionHash, t.corpusVersion] })],
);

// Kuota AI harian per akun.
export const aiUsage = pgTable(
  "ai_usage",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

// Checklist maba: hanya langkah yang sudah selesai yang disimpan.
export const guidebookProgress = pgTable(
  "guidebook_progress",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    articleId: uuid("article_id")
      .notNull()
      .references(() => helpArticles.id, { onDelete: "cascade" }),
    doneAt: timestamp("done_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.articleId] })],
);

// Log pertanyaan untuk KPI. question_redacted sudah disunting; teks mentahnya
// tidak pernah disimpan.
export const aiQueryLog = pgTable("ai_query_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  questionHash: text("question_hash").notNull(),
  questionRedacted: text("question_redacted"),
  chunkIds: uuid("chunk_ids").array(),
  scores: real("scores").array(),
  cacheHit: boolean("cache_hit").notNull().default(false),
  usedLlm: boolean("used_llm").notNull().default(false),
  degradedReason: text("degraded_reason"),
  latencyMs: integer("latency_ms"),
  model: text("model"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  // Suara pengguna atas jawaban yang dibalas baris ini (tombol suka/tidak suka
  // di widget chat). NULL = belum dinilai. Ditulis hanya lewat rateAnswerAction,
  // dan hanya oleh pemilik barisnya (user_id).
  feedback: aiFeedbackVoteEnum("feedback"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ---------- Formulir kabinet (Pemilu, Oprek BPH Acara, Oprek Kepanitiaan) ----------
// Bukan modul "Formulir generik" lama (form_templates — sudah dihapus, lihat
// drizzle/0047). Formulir di sini khusus pengurus kabinet: wajib login + punya
// baris department_members + akun tidak suspended. Form Oprek terikat SATU
// acara (events.id) dan keputusan "diterima" menulis penugasan ke
// event_committee. Dokumentasi: docs/Formulir & Oprek.md.

// oprek_kadiv (migrasi 0052): rekrutmen Kadiv per divisi acara, sebelum Oprek
// Kepanitiaan (anggota). Bentuknya sama dengan kepanitiaan (pilihan divisi 1/2).
//
// formulir (migrasi 0057): formulir kustom ala Google Forms (riset pasar, kuesioner).
// Dibuat pengurus kabinet atau panitia acara, boleh tanpa acara, dan SATU acara
// boleh punya banyak formulir. Jawabannya di form_responses, bukan form_applications.
export const formKindEnum = pgEnum("form_kind", ["pemilu", "oprek_bph_acara", "oprek_kepanitiaan", "oprek_kadiv", "survei"]);

export const formApplicationStatusEnum = pgEnum("form_application_status", [
  "pending",
  "accepted",
  "accepted_choice1",
  "accepted_choice2",
  "reassigned",
  "rejected",
]);

export const forms = pgTable(
  "forms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: formKindEnum("kind").notNull(),
    // Wajib untuk oprek_bph_acara & oprek_kepanitiaan (ditegakkan di Server
    // Action, bukan constraint); NULL untuk pemilu yang tidak terikat acara.
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    // Buka/tutup manual + rentang tanggal sebagai informasi. Penegakan hanya
    // lewat isOpen (seperti recruitment_periods) — tanggal tidak menutup sendiri.
    isOpen: boolean("is_open").notNull().default(false),
    // Migrasi 0053: form Oprek yang boleh diisi SEMUA akun yang login (bukan
    // hanya pengurus kabinet PPIT Nanjing) — untuk acara lintas cabang seperti
    // SKR, yang pelamarnya bisa dari PPIT lain. Pemilu selalu khusus kabinet.
    openToAllAccounts: boolean("open_to_all_accounts").notNull().default(false),
    // Migrasi 0057 (khusus formulir): boleh diisi TANPA login. Default false = wajib
    // login, satu akun satu jawaban. Tanpa login tidak ada batas satu jawaban per
    // orang, hanya pembatas laju (lihat src/app/actions/survey.ts).
    allowPublic: boolean("allow_public").notNull().default(false),
    // Migrasi 0057 (khusus formulir): minta biodata responden (nama, kampus, kota).
    // Akun dengan sensus lengkap diambil dari sensus, selain itu diisi manual.
    collectBiodata: boolean("collect_biodata").notNull().default(false),
    opensAt: timestamp("opens_at"),
    closesAt: timestamp("closes_at"),
    confirmationMessage: text("confirmation_message")
      .notNull()
      .default("Terima kasih! Jawabanmu sudah kami terima."),
    // Migrasi 0054: QR grup panitia (mis. grup WeChat) yang tampil di halaman
    // setelah mengirim. URL = blob publik folder "form-qr" (divalidasi di
    // updateFormSettings). Audience: "submitted" (semua yang sudah mengirim)
    // atau "accepted" (hanya pelamar yang diterima).
    groupQrUrl: text("group_qr_url"),
    groupQrNote: text("group_qr_note"),
    groupQrAudience: text("group_qr_audience").notNull().default("submitted"),
    // Posisi BPH Acara yang dibuka (oprek_bph_acara), subset label
    // event_committee_role: ketua/wakil/sekretaris/bendahara/supervisor.
    bphRoles: text("bph_roles").array().notNull().default([]),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("forms_kind_idx").on(t.kind),
    index("forms_event_idx").on(t.eventId),
    // Satu acara = satu form per jenis (Oprek BPH / Oprek Kepanitiaan);
    // event_id NULL (Pemilu) dikecualikan, begitu juga formulir (satu acara boleh
    // punya banyak formulir). Migrasi: 0050, dilonggarkan di 0057.
    uniqueIndex("forms_kind_event_unique_idx")
      .on(t.kind, t.eventId)
      .where(sql`${t.eventId} IS NOT NULL AND ${t.kind} <> 'survei'`),
  ],
);

export const formFields = pgTable(
  "form_fields",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    // Enum yang sama dengan membership_form_fields: tipe pertanyaan sudah
    // lengkap di sana (19 tipe, termasuk section/grid) dan builder-nya dipakai ulang.
    type: membershipFieldTypeEnum("type").notNull().default("text"),
    placeholder: text("placeholder"),
    helpText: text("help_text"),
    required: boolean("required").notNull().default(false),
    options: text("options"),
    // Extra per-tipe settings (skala, baris grid, kunci jawaban kuis) — bentuknya
    // sama dengan membership_form_fields.config karena buildernya dipakai ulang.
    config: jsonb("config").$type<Record<string, unknown>>(),
    orderIndex: integer("order_index").notNull().default(0),
  },
  (t) => [uniqueIndex("form_fields_form_key_idx").on(t.formId, t.key)],
);

export const formApplications = pgTable(
  "form_applications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Snapshot identitas saat mengirim: nama panjang (sensus.fullName ??
    // users.name) + nama divisi kabinet asal. Disalin, bukan dibaca live,
    // supaya arsip lamaran utuh walau orangnya pindah divisi.
    fullName: text("full_name").notNull(),
    cabinetDivision: text("cabinet_division").notNull(),
    // Posisi yang dilamar (oprek_bph_acara), label event_committee_role.
    positionApplied: text("position_applied"),
    // Oprek kepanitiaan: pilihan divisi 1 & 2 dari event_divisions acara, plus
    // divisi hasil penempatan (pilihan/reassign).
    choice1DivisionId: uuid("choice1_division_id").references((): AnyPgColumn => eventDivisions.id, {
      onDelete: "set null",
    }),
    choice2DivisionId: uuid("choice2_division_id").references((): AnyPgColumn => eventDivisions.id, {
      onDelete: "set null",
    }),
    assignedDivisionId: uuid("assigned_division_id").references((): AnyPgColumn => eventDivisions.id, {
      onDelete: "set null",
    }),
    // Role penempatan yang ditulis ke event_committee (default anggota untuk
    // kepanitiaan; untuk BPH = posisi yang dilamar). Reviewer bisa mengubahnya.
    assignedRole: eventCommitteeRoleEnum("assigned_role"),
    status: formApplicationStatusEnum("status").notNull().default("pending"),
    note: text("note"),
    // Jawaban pertanyaan kustom, satu nilai per form_fields.key (grid disimpan
    // sebagai objek {rowIndex: value}). Kolom sistem di atas TIDAK ikut di sini.
    responses: jsonb("responses").$type<Record<string, unknown>>(),
    submittedAt: timestamp("submitted_at").notNull().defaultNow(),
    reviewedAt: timestamp("reviewed_at"),
  },
  (t) => [
    // Satu orang satu kiriman per form (pola yang sama dengan lamaran lain).
    uniqueIndex("form_applications_form_user_idx").on(t.formId, t.userId),
    index("form_applications_form_idx").on(t.formId, t.submittedAt),
  ],
);

// Jawaban survei (forms.kind = 'survei', migrasi 0057). Satu baris = satu pengisi.
// user_id terisi untuk pengisi yang login (dasar satu akun satu jawaban) dan NULL
// untuk pengisi publik. Identitas hanya ikut ke hasil lewat `biodata` ketika formulir
// meminta biodata; user_id sendiri tidak pernah ditampilkan di hasil.
export type SurveyBiodata = { fullName: string; university: string; city: string };

export const formResponses = pgTable(
  "form_responses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id, { onDelete: "cascade" }),
    // Cascade (bukan set null): biodata memuat nama pengisi, jadi jawaban ikut terhapus
    // bersama akunnya, sama seperti form_applications. Jawaban publik (NULL) tidak terpengaruh.
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    // Snapshot saat mengirim (disalin, bukan dibaca live): dari sensus_profiles
    // untuk akun yang sensusnya lengkap ("sensus"), selain itu diisi pengisi
    // ("manual"). NULL kalau formulir tidak meminta biodata.
    biodata: jsonb("biodata").$type<SurveyBiodata>(),
    biodataSource: text("biodata_source"),
    // Satu nilai per form_fields.key; grid disimpan sebagai objek {rowIndex: nilai},
    // multiselect sebagai array, checkbox sebagai boolean.
    answers: jsonb("answers").$type<Record<string, unknown>>().notNull().default({}),
    submittedAt: timestamp("submitted_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("form_responses_form_user_idx")
      .on(t.formId, t.userId)
      .where(sql`${t.userId} IS NOT NULL`),
    index("form_responses_form_idx").on(t.formId, t.submittedAt),
  ],
);

export type FormResponseRow = typeof formResponses.$inferSelect;

// Divisi kabinet penanggung jawab acara (proker). Biasanya satu; proker
// gabungan boleh beberapa baris. Terpisah dari event_divisions (divisi
// KEPANITIAAN di dalam acara) — jangan tertukar.
export const eventResponsibleDepartments = pgTable(
  "event_responsible_departments",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.departmentId] })],
);

export const formsRelations = relations(forms, ({ one, many }) => ({
  event: one(events, { fields: [forms.eventId], references: [events.id] }),
  creator: one(users, { fields: [forms.createdBy], references: [users.id] }),
  fields: many(formFields),
  applications: many(formApplications),
}));

export const formFieldsRelations = relations(formFields, ({ one }) => ({
  form: one(forms, { fields: [formFields.formId], references: [forms.id] }),
}));

export const formApplicationsRelations = relations(formApplications, ({ one }) => ({
  form: one(forms, { fields: [formApplications.formId], references: [forms.id] }),
  user: one(users, { fields: [formApplications.userId], references: [users.id] }),
  choice1Division: one(eventDivisions, {
    fields: [formApplications.choice1DivisionId],
    references: [eventDivisions.id],
    relationName: "applicationChoice1",
  }),
  choice2Division: one(eventDivisions, {
    fields: [formApplications.choice2DivisionId],
    references: [eventDivisions.id],
    relationName: "applicationChoice2",
  }),
  assignedDivision: one(eventDivisions, {
    fields: [formApplications.assignedDivisionId],
    references: [eventDivisions.id],
    relationName: "applicationAssigned",
  }),
}));

export const eventResponsibleDepartmentsRelations = relations(eventResponsibleDepartments, ({ one }) => ({
  event: one(events, { fields: [eventResponsibleDepartments.eventId], references: [events.id] }),
  department: one(departments, {
    fields: [eventResponsibleDepartments.departmentId],
    references: [departments.id],
  }),
}));

export type FormRow = typeof forms.$inferSelect;
export type FormFieldRow = typeof formFields.$inferSelect;
export type FormApplicationRow = typeof formApplications.$inferSelect;
