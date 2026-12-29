# Event Flow

> Bagian dari [Information Architecture](./Information%20Architecture.md). Audit terhadap kode: **2026-09-09**.

## Alur pendaftaran

```mermaid
flowchart TD
    List["/events"] --> Detail["/events/:slug"]
    Detail -->|belum login| Login["/login → kembali"]
    Detail -->|requires_sensus & sensus belum lengkap| Sensus["/sensus"]
    Detail -->|"Daftar"| Reg["/events/:slug/register"]

    subgraph Wizard["Form pendaftaran (satu POST)"]
        Bio["Biodata — kalau requires_biodata<br/>(di-snapshot dari sensus bila lengkap)"]
        Qs["Pertanyaan: cabang PPI (bila ask_branch) + event_questions kustom"]
        Fee["Kategori tarif — kalau ada event_fee_options<br/>(harga early bird bila registered_at ≤ early_bird_until)<br/>+ info bayar & unggah bukti opsional"]
        Bio --> Qs --> Fee
    end
    Reg --> Wizard --> Submit["registerForEvent()"]

    Submit -->|gratis / tarif tunggal| Ticket["/events/:slug/ticket — QR check-in"]
    Submit -->|berbayar| Pending["Tiket: status pending, TANPA QR<br/>panduan bayar + deep-link Alipay opsional"]
    Pending -->|"unggah bukti transfer"| Proof["payment_status = submitted"]
    Proof -->|"bendahara acara verifikasi di /console/events/:id"| Verified["verified → status confirmed → QR terbit"]
    Verified --> Ticket

    Ticket --> Attend["Panitia scan QR di /console/events/:id/scan → attended"]
    Attend -->|setelah acara| Cert["E-Certificate di /profile"]
    Ticket -.-> History["/profile/submissions"]
```

## Rute

| Rute | Isi |
|---|---|
| `/events` | Listing, filter kategori, badge kapasitas/deadline |
| `/events/:slug` | Detail. Dua wajah: pra-acara (kapasitas X/Y, tombol daftar) vs pasca-acara (kehadiran nyata, dokumentasi, recap). |
| `/events/:slug/register` | `EventRegisterWizard` — per-section (Biodata → Pertanyaan → Tarif), Back/Next, satu `<form>` yang POST sekali |
| `/events/:slug/ticket` | Tiket peserta: QR check-in **atau** panduan bayar + unggah bukti. Menampilkan `confirmation_info` (mis. "add WeChat ini untuk masuk grup"). |
| `/events/:slug/committee` | Tiket kepanitiaan — QR absensi, muncul kalau user punya baris `event_committee` di acara ini |
| `/console/events/:id` | Sisi admin: pendaftar, verifikasi pembayaran, kategori tarif, "Setelah Acara" |
| `/console/events/:id/scan` | Scanner kamera — coba `qr_code_token` peserta dulu, fallback ke `attendance_token` panitia |

## Acara berbayar (HTM)

Kalau `events.is_paid`, pendaftaran masuk **`pending` tanpa QR**. Info bayar (instruksi + QR bayar panitia) sudah tampil **di form, sebelum submit**: di langkah Kategori tarif, di langkah Pembayaran untuk tarif tunggal, atau di langkah Pembayaran bersyarat untuk tarif yang ikut pilihan hadir (lihat bawah). Bukti transfer **wajib** diunggah di form kalau nominalnya sudah ditentukan (server memantulkan `?err=payment`), jadi pendaftaran berbayar masuk langsung sebagai `payment_status = submitted`. Halaman tiket hanya meminta unggah lagi kalau buktinya ditolak (atau untuk pendaftaran lama yang masih `unpaid`) → **bendahara acara** (bukan bendahara kabinet) memverifikasi di console. Set `verified` → pendaftaran naik ke `confirmed` → **QR check-in terbit seketika**. Itu satu-satunya pintu QR untuk acara berbayar.

Pembayaran **perorangan** — satu pendaftaran satu tanggungan. Tidak ada payment gateway: Alipay/WeChat Pay butuh merchant account berbadan hukum Tiongkok, QR pribadi tidak punya webhook. Deep-link `alipays://` yang mengisi nominal otomatis (`events.alipay_uid`) hanya mengurangi ketik, verifikasi tetap 100% manual.

## Kategori tarif & early bird

- Nol baris `event_fee_options` → tarif tunggal `events.fee_cny` (atau gratis).
- ≥1 baris → peserta memilih satu kategori saat mendaftar; nominal dibaca dari opsinya, tidak disalin ke pendaftaran.
- `event_fee_options.quota` membatasi per kategori — satu kategori penuh, kategori lain jalan terus.
- `event_fee_options.registration_deadline` (migrasi `0063`) menutup **satu kategori saja** setelah waktunya (mis. NYALA: Offline tutup 1 Des, Online ikut batas acara 4 Des). Kosong = ikut `events.registration_deadline`. Kategori yang lewat tampil "Ditutup" di formulir dan ditolak server (`?err=category_closed`); kalau semua kategori sudah ditutup atau penuh, acara dianggap lewat batas pendaftaran.
- Halaman acara menampilkan baris per kategori (jumlah, bar kuota, sisa kursi, tanggal tutup) kalau ada kategori yang punya kuota atau batas waktu. `events.capacity` tetap pagu **total** semua kategori; kosongkan kalau hanya satu kategori yang dibatasi (NYALA: kuota Offline 100, Online tanpa batas).
- Early bird: sampai `events.early_bird_until`, pendaftar kena `early_bird_amount_cny` (bila diisi). Tier dihitung live dari `registered_at`, jadi menggeser tanggal ikut menggeser harga pendaftar lama.

## Biodata lengkap (`requires_biodata`)

Acara seperti WIF perlu menyetor daftar peserta lengkap ke sistem pusat. Peserta yang sensusnya sudah lengkap **tidak mengetik ulang** — biodatanya di-snapshot dari `sensus_profiles` (`source:"sensus"`). Yang lain isi `EventBiodataFields` inline (`source:"form"`), di-prefill dari sensus/akun sebagian. Dibekukan di `event_registrations.biodata_json` supaya ekspor selalu utuh.

## Wajib sensus lengkap (`requires_sensus`)

Acara seperti Fun Hike hanya menerima pendaftar yang sensusnya lengkap. Karena datanya sudah ada, pertanyaan "Asal Kota di Tiongkok", "Asal Universitas/Kampus", dan "WeChat ID" **tidak ditanya ulang** di form — roster console dan ekspor CSV mengisi kota, kampus, serta WeChat dari `sensus_profiles` (kota fallback ke jawaban satu-kali di pendaftaran bila sensus tidak lengkap).

## Pertanyaan kustom

Admin bisa menambah pertanyaan per acara (`event_questions`): teks, textarea, select, radio, multiselect, `file` (unggah satu berkas). **Pertanyaan teks yang labelnya persis sama dengan isian sensus terisi otomatis** dari sensus pendaftar yang sudah lengkap (`src/lib/event-question-prefill.ts`): "Nama Lengkap"/"Nama", "Asal Kampus"/"Universitas", "Jurusan"/"Program Studi", "Angkatan"/"Tahun Masuk", "Kota Studi". Pencocokan label persis (bukan sebagian), dan hanya nilai awal: pendaftar masih bisa mengubahnya. Pertanyaan teks berlabel **LinkedIn, Instagram, GitHub, Spotify, atau TikTok** (juga "Akun/Link/URL/Username …") diisi dari tautan di profil akun, tanpa syarat sensus; label "Username Instagram/GitHub/TikTok" hanya mengambil namanya dari URL. Paspor, telepon, dan WeChat sengaja tidak ikut karena jawaban kustom terlihat seluruh panitia; untuk itu pakai biodata lengkap (`requires_biodata`). Jawaban di `event_registrations.answers_json`, tampil ke admin di daftar pendaftar & ekspor. Di console ada **Pratinjau form pendaftaran** (details di section Pertanyaan Pendaftaran) yang merender pertanyaan dengan komponen field yang sama dengan form publik (`src/components/events/event-question-fields.tsx`); semua kontrol nonaktif dan tidak ada data yang terkirim/tersimpan.

## Pilihan hadir online / offline (`offers_attendance_mode`)

Dipakai acara seperti NYALA yang bisa diikuti online maupun offline, dengan grup (WeChat) terpisah. Migrasi `0060_event_attendance_mode.sql` (**terapkan ke produksi sebelum kode dirilis**, lalu `npm run check:drift`).

- **Panitia**: di konsol acara, centang "Tanyakan hadir online atau offline saat mendaftar" (tab Formulir → Aturan Pendaftaran), lalu unggah **QR Grup Online** dan **QR Grup Offline** di tab Formulir → Setelah Mendaftar. Kolom QR selalu tampil supaya menyimpan form dengan saklar mati tidak menghapusnya.
- **Peserta**: form pendaftaran menampilkan pilihan **Online / Offline** (wajib) di langkah Pertanyaan. `runRegistration` memvalidasi ulang di server (galat `?err=attendance`) dan menyimpannya di `event_registrations.attendance_mode` (`online` | `offline`). Acara tanpa saklar mengabaikan kiriman itu.
- **Tarif ikut pilihan hadir**: kalau acara berbayar punya kategori tarif yang namanya persis **Online** dan **Offline** (NYALA: Offline ¥10, Online ¥0), langkah Kategori tarif dilewati dan pilihan hadir tampil **tanpa harga**. Server memilih kategori dari `attendance_mode` (`feeOptionsByMode`). Yang memilih mode berbayar mendapat halaman berikutnya **Pembayaran** (nominal, instruksi, QR bayar, unggah bukti), lewat `showWhen` di `FlowStep` (`event-register-flow.tsx`); yang memilih mode gratis langsung submit di halaman pertama.
- **Tiket**: kartu "Langkah Berikutnya" menampilkan **hanya QR grup sesuai pilihan** peserta, **langsung setelah mendaftar**, seperti Google Form, tanpa menunggu verifikasi bendahara (bukti bayar sudah wajib di formulir). QR check-in tetap baru terbit setelah verifikasi. Kalau QR-nya belum diunggah, muncul catatan "belum tersedia". Pendaftaran lama (tanpa pilihan) tidak mendapat kartu ini.
- **Konsol & ekspor**: kolom "Hadir Via" muncul di tabel pendaftar, CSV, dan Google Sheet bila ada yang memilih.
- Pilihan ini **tidak mengubah** QR check-in: panitia tetap memakai status pendaftaran seperti biasa. Untuk acara yang pesertanya online tidak perlu di-scan, matikan "Sertifikat hanya untuk yang tercatat hadir" di Pasca-Acara.
- Kode: `src/lib/event-attendance-mode.ts`, `src/app/actions/events.ts` (`runRegistration`), `src/app/events/[slug]/register/page.tsx`, `src/app/events/[slug]/ticket/page.tsx`, `updateEvent`/`updateEventContent` di `src/app/actions/admin-events.ts`.

## Membatalkan & mendaftar ulang

- **Peserta** bisa membatalkan sendiri dari halaman tiket (tombol "Batalkan Pendaftaran", dengan konfirmasi) **hanya** kalau pendaftarannya tidak melibatkan uang (`payment_status = not_required`, mis. NYALA Online), belum check-in, dan acara belum mulai (`canSelfCancel` di `src/lib/event-checkin.ts`, action `cancelOwnRegistration`). Pendaftaran berbayar menampilkan "hubungi panitia", karena pengembalian uang diurus bendahara.
- **Panitia** tetap bisa membatalkan atau memulihkan siapa pun dari tab Pendaftar.
- Pendaftaran berstatus `cancelled` (oleh siapa pun) **boleh diisi ulang** dari formulir: halaman acara kembali menampilkan tombol Daftar, dan `runRegistration` menimpa baris lama (satu akun satu baris per acara) dengan jawaban, status bayar, waktu daftar, dan QR check-in yang baru. Data bayar lama dicatat dulu di Riwayat Audit sebagai `registration.reregistered`.
- Tiket pendaftaran yang dibatalkan menampilkan "Pendaftaran Dibatalkan" dan tidak lagi menampilkan QR.

## Pertanyaan cabang PPI (`ask_branch`)

Peserta yang sensusnya belum lengkap ditanya "Kamu dari cabang PPI mana?" (jawaban di `event_registrations.branch`). Saklar "Tanyakan cabang PPI ke peserta yang belum isi sensus" di tab Formulir → Aturan Pendaftaran bisa mematikannya per acara (mis. NYALA). Migrasi `0062_event_ask_branch.sql`, bawaan `true` (**terapkan ke produksi sebelum kode dirilis**, lalu `npm run check:drift`).

## Mode Latihan (uji form pendaftaran)

Panitia/admin bisa mencoba form pendaftaran tanpa mendaftar sungguhan: buka `/events/<slug>/register?practice=1` (tombol **Coba Form Pendaftaran (Mode Latihan)** di kotak "Panitia" pada halaman acara). Syaratnya akses konsol acara itu (BPH/modul Kegiatan atau peran panitia); untuk orang lain `?practice=1` diabaikan dan form berjalan normal.

- Validasi **sama persis** dengan pendaftaran asli (`runRegistration` di `src/app/actions/events.ts`, dipakai bersama oleh `registerForEvent` dan `registerForEventPractice`): pertanyaan wajib, kategori tarif, kuota total/per kategori, kelengkapan biodata.
- **Tidak ditulis apa pun**: tidak ada baris `event_registrations`, tidak ada notifikasi, tidak ada pencerminan biodata ke `sensus_profiles`. Satu pengecualian: berkas yang diunggah lewat field `file`/bukti mahasiswa tetap masuk penyimpanan Blob.
- Jalan di status acara apa pun (draf, ditutup, selesai), melewati pantulan "sudah terdaftar", "wajib sensus", "penuh" dan "lewat tenggat" yang berlaku untuk peserta.
- Hasil kembali sebagai `?practice=1&done=confirmed|pending|full` (QR langsung terbit / menunggu verifikasi pembayaran / kuota penuh); galat validasi memakai `?err=` yang sama dengan form asli. Padanan untuk scan kehadiran: `/events/<slug>/scan?practice=1`.

## Setelah acara: sertifikat & riwayat

### Aturan sertifikat

1. **Tidak ada sertifikat tanpa tautan berkas.** Aplikasi tidak membuat PDF; PDF dibuat di luar (Canva/Word) dan **tautannya wajib ada saat sertifikat diterbitkan**. Barisnya baru dibuat saat tautan disimpan, jadi tidak pernah ada sertifikat kosong. Tautan harus `https://` (ditampilkan sebagai `<a href>` di profil penerima, jadi `http:`, `javascript:`, dan `data:` ditolak server; lihat `src/lib/certificate-links.ts`). Pakai penyimpanan yang bisa dibuka dari Tiongkok: Google Drive sering terblokir tanpa VPN.
2. **Sertifikat peserta = hadir + isi evaluasi** (sejak 2026-10-15): status pendaftaran `attended` (QR sudah di-scan; `confirmed` saja tidak cukup) **dan** sudah mengisi evaluasi acara itu dengan akunnya (`event_evaluations.user_id`, audiens peserta). Karena itu, di acara yang memberi e-sertifikat peserta, halaman `/events/:slug/evaluasi` **wajib login**: evaluasinya dicatat ke akun (token `peserta:<userId>` menggantikan token perangkat, jadi satu akun sekali isi), pilihan anonim tetap menyembunyikan nama di rekap panitia. Evaluasi lama tanpa akun tidak dihitung. Logika kelayakan satu-satunya ada di `certificateCandidates` (`src/lib/certificate-issuing.ts`).
   - **Acara tanpa absen QR** (`events.certificate_requires_attendance = false`, migrasi `0056`, kotak "Sertifikat hanya untuk yang tercatat hadir" di Aturan Sertifikat & Evaluasi, tab Pasca-Acara): syarat "hadir" diganti "terdaftar" (status `confirmed` atau `attended`); syarat evaluasi dengan akun tetap. Dipakai Nanjing Diaries. Aturan status ada di `src/lib/certificate-eligibility.ts`.
3. **Sertifikat panitia** untuk semua anggota kepanitiaan acara itu (`event_committee`); judulnya dirakit dari peran + divisi + acara (`src/lib/certificate-title.ts`).
4. Menandai acara **Selesai tidak lagi menerbitkan** sertifikat otomatis (dulu ya): tautan berkasnya per orang, jadi tidak bisa dibuat otomatis.
5. Sertifikat tanpa berkas (sisa dari aturan lama) tetap tersimpan tapi **tidak tampil** di profil dan tidak dihitung terbit; menempel tautan padanya membuatnya terbit (tanpa notifikasi ulang).

### Cara menerbitkan (panitia)

Di konsol acara (kapabilitas `event.issueCertificates`: BPH Panitia, atau divisi yang diberi hak "Sertifikat", atau BPH Kabinet):

- Section **Sertifikat Peserta** dan **Sertifikat Panitia**: daftar orang yang berhak, tiap baris punya kolom tautan; tombol **Terbitkan** menyimpan tautan dan menerbitkan (notifikasi + muncul di profil). Menyimpan tautan lain pada yang sudah terbit hanya memperbarui tautannya.
- **Tempel banyak sekaligus**: satu orang per baris, `email atau nama lengkap` lalu tautan (dipisah tab/koma/spasi). Server mencocokkan ke daftar yang berhak, dan melaporkan per baris yang tidak ditemukan, ganda (pakai email), atau bukan yang berhak; maksimal 300 baris.
- **Folder sertifikat (massal)**: simpan satu tautan folder (`events.certificate_folder_peserta_url` / `_panitia_url`, migrasi `0045`) di section yang sama. **Menyimpan folder langsung menerbitkan** ke semua yang sudah berhak dan belum punya sertifikat (+ notifikasi). Sesudah itu penerbitan berjalan sendiri: peserta hadir yang mengisi evaluasi belakangan dapat saat evaluasinya terkirim, dan yang sudah mengisi evaluasi lalu baru dicatat hadir (check-in manual) dapat saat check-in-nya (`issueParticipantCertificateIfEligible`). **Terbitkan semua yang berhak** tetap ada untuk mengganti SEMUA tautan (termasuk per orang) ke folder itu, tanpa notifikasi ulang.
- Sertifikat lepas (pemateri, juara, dll.): **Work Ledger → Sertifikat**; tautan wajib juga di sana.
- Kode: `src/app/actions/committee.ts` (`issueCertificateWithLink`, `saveCertificateLinksBulk`, `updateCertificateFileUrl`, `issueCertificate`), UI di `src/components/console/certificate-roster.tsx` dan `certificate-bulk-form.tsx`.

### Yang dilihat peserta/panitia

- `/profile` menampilkan **E-Sertifikat** (hanya `certificates` user yang sudah bertautan berkas, dengan tautan untuk membukanya) + **Riwayat Acara** (semua `event_registrations`, terbaru dulu). Riwayat lintas-domain (pinjam barang, lamaran kerja) di `/profile/submissions`. Notifikasi "sertifikat terbit" dikirim saat sertifikat dibuat.

## Jumlah pendaftar di halaman publik (`show_registrant_count`)

Saklar "Tampilkan jumlah pendaftar di halaman publik" di tab Formulir → Aturan Pendaftaran. Bila dimatikan, jumlah terdaftar, bar kapasitas, dan sisa slot hilang dari halaman acara dan form daftar; status penuh/ditutup tetap tampil, konsol tidak berubah. Migrasi `0064_event_show_registrant_count.sql`, bawaan `true` (**terapkan ke produksi sebelum kode dirilis**, lalu `npm run check:drift`).

## Terkait

[Event Management](./Event%20Management.md) · [Entity Relationship Diagram](./Entity%20Relationship%20Diagram.md) § 3
