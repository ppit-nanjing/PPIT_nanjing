# 🗺️ PPIT Nanjing — Map of Content

> Hub navigasi utama proyek. Mulai dari [Overview](./Overview.md) kalau baru pertama kali buka folder ini.

## 📍 Overview

- [Overview](./Overview.md) — ringkasan proyek, status, langkah selanjutnya
- [Goal.md](./Goal.md) — working checklist prototype-parity, durable memory lintas context reset
- [Progress & Handoff.md](./Progress%20&%20Handoff.md) — living status doc, mulai di sini kalau ambil alih sesi/dev baru
- [Perbandingan dengan PPIT Chongqing.md](./Perbandingan%20dengan%20PPIT%20Chongqing.md) — audit fitur dibanding cabang lain
- [PRODUCT.md](../PRODUCT.md) — product truth (users, purpose, positioning, constraints, locked brand) — for the impeccable skill
- [DESIGN.md](../DESIGN.md) — the **real** visual system, rewritten for the Art Deco + Art Nouveau redesign (2026-10) and kept in step with `globals.css` + components. The `Design System/*` notes below that predate it describe superseded palettes and are history only

## 🧭 Information Architecture

- [Information Architecture](./Information%20Architecture.md) — peta 63 layar unik, rute usulan, peta navigasi

## 🎨 Design System

- [Design System Overview](./Design%20System%20Overview.md) — hub, termasuk temuan drift spek-vs-implementasi
- [Color System](./Color%20System.md)
- [Typography](./Typography.md)
- [Spacing System](./Spacing%20System.md)
- [Elevation & Shadows](./Elevation%20&%20Shadows.md)
- [Iconography & Imagery](./Iconography%20&%20Imagery.md)
- [Components](./Components.md)
- [Motion & Animation](./Motion%20&%20Animation.md)

## 🗄️ Data Model

- [Entity Relationship Diagram](./Entity%20Relationship%20Diagram.md) — 27 entitas, diagram Mermaid lengkap
- [Data Dictionary](./Data%20Dictionary.md) — kolom & enum lengkap per entitas

## ⚙️ Tech Stack

- [Tech Stack](./Tech%20Stack.md) — Next.js + Neon Postgres + Vercel, termasuk catatan reachability Tiongkok

## 🔧 Operations & Migration

- [Setup Env & Migrasi Akun.md](./Setup%20Env%20&%20Migrasi%20Akun.md) — daftar lengkap environment variable + urutan migrasi layanan (GitHub, Vercel, Neon, Google Cloud) ke akun Gmail organisasi
- [Migrasi Akun ke PPIT Nanjing.md](./Migrasi%20Akun%20ke%20PPIT%20Nanjing.md) — kondisi tiap layanan sebelum dipindah dari akun pribadi
- [Migrasi Subdomain ppitiongkok.md](./Migrasi%20Subdomain%20ppitiongkok.md) — status migrasi ke `nanjing.ppitiongkok.com`, menunggu DNS dari pusat

## 🖥️ Screens — Public Website

- [Homepage & Login](./Homepage%20&%20Login.md)
- [Organization & Regional Branches](./Organization%20&%20Regional%20Branches.md)
- [Database PPIT NJ](./Database%20PPIT%20NJ.md)
- [Event Flow](./Event%20Flow.md)
- [Evaluasi Acara](./Evaluasi%20Acara.md) — kuesioner pasca-acara (`/events/:slug/evaluasi`) + rekap & ekspor di console
- [Tampilan Tabel Konsol](./Tampilan%20Tabel%20Konsol.md) — tab Tabel (baca-saja, ala spreadsheet) untuk evaluasi acara dan daftar pendaftar: urut, cari, filter, pilih kolom, salin; kolom pribadi tersembunyi
- [Evaluasi Panitia Acara](./Evaluasi%20Panitia%20Acara.md) — evaluasi kolektif antar panitia per-acara (`/events/:slug/evaluasi-panitia`), jendela waktu diatur BPH di konsol acara
- [Sampah Kegiatan](./Sampah%20Kegiatan.md) — "Hapus" kegiatan = pindah ke Sampah (soft delete), pulihkan / hapus permanen di `/console/events`
- [Content Pages](./Content%20Pages.md) (News, Gallery, Legal)
- [Career Flow](./Career%20Flow.md) (Jobs, panduan, Mentorship, console lowongan, rencana akun perusahaan; `/career` dialihkan ke `/jobs`)
- [Join Us Flow](./Join%20Us%20Flow.md)
- [Formulir & Oprek](./Formulir%20&%20Oprek.md) — modul console: Pemilu, Oprek BPH Acara, Oprek Kepanitiaan (formulir internal kabinet) + riwayat modul Formulir lama
- [Formulir Kustom](./Formulir%20Kustom.md) — formulir buatan sendiri ala Google Forms (riset pasar, kuesioner) oleh pengurus kabinet / panitia acara: judul dan pertanyaan bebas, wajib login atau publik, biodata dari sensus, hasil berupa grafik + tabel + Google Sheet langsung + CSV/Excel (jam CST). `/formulir`, `/f/[id]`; kode `survei`
- [Equipment Lending Flow](./Equipment%20Lending%20Flow.md)
- [Rencana Peta Interaktif](./Rencana%20Peta%20Interaktif.md) — **tahap 1 dibangun dan disetujui, belum di-merge**: `/coverage` dan `/map` tersambung dan bisa diklik (wilayah → Nanjing → distrik → kampus & tempat), cara kerjanya, keadaan data, tahap berikutnya, dan yang perlu diputuskan
- [Sensus Profile Flow](./Sensus%20Profile%20Flow.md)
- [Guidebook Maba](./Guidebook%20Maba.md) — **rencana + sebagian jadi** (issue #65): panduan bertahap + checklist, isi dari PDF, jawaban AI hanya dari isi guidebook, jalur edit di console. Isi topiknya masuk ke database lewat `src/db/ingest-guide.ts` dari markdown di [`docs/guidebook/`](guidebook/). Yang sudah ada di branch `feat/chatbot`: skema `guide_chunks`/`guide_meta` (migrasi `0057_guidebook.sql`, sudah jalan di database lokal, belum di Neon produksi), chunker + renderer markdown, halaman `/console/docs/guidebook` untuk menulis topik sekaligus diagnostik korpus, 23 topik untuk maba (9 dari PDF + 8 topik pengetahuan sehari-hari + 6 topik celah 2026-10-14, sembilan belas di antaranya punya versi Inggris di [`docs/guidebook/en/`](guidebook/en/)), dan pencarian bantuan yang jawabannya cuma dari artikel publik. Mutu pencariannya dijaga `src/db/eval-guidebook.ts` dengan soal-soal di `docs/guidebook-golden.json` (recall@4 81/81 pada 2026-10-14)
- [Amap Place Mapping](./Amap%20Place%20Mapping.md) — daftar 16 rumah ibadah di korpus guidebook dengan kolom kosong untuk nama dan link POI Amap, diisi tangan karena Amap memakai ejaan nama sendiri

## 🛠️ Screens — Admin Console

- [Admin Dashboard](./Admin%20Dashboard.md)
- [Konten](./Konten.md) — `/console/content`: tab Berita dan Galeri berbentuk papan seperti Kegiatan, menu "⋯", album tanpa foto sorotan
- [Kota & Katalog](./Kota%20&%20Katalog.md) — `/console/katalog`: tujuh tab (Tempat, Kampus, Distrik, Wilayah Naungan, Merchandise, Sponsor, Donasi), pola daftar + form, aturan distrik
- [User & Role Management](./User%20&%20Role%20Management.md)
- [Konfirmasi Akses Admin.md](./Konfirmasi%20Akses%20Admin.md) — tabel `adminModuleScope` per divisi, dikonfirmasi langsung dari database produksi
- [Organization Management](./Organization%20Management.md)
- [Event Management](./Event%20Management.md)
- [Inventory Management](./Inventory%20Management.md)
- [Reports & Analytics](./Reports%20&%20Analytics.md)
- [Documentation & Help Center](./Documentation%20&%20Help%20Center.md)

## Cara membaca folder ini

```
Projects/PPIT Nanjing/
├── Overview.md                          ← mulai di sini
├── 🗺️ PPIT Nanjing MOC.md               ← kamu di sini
├── Information Architecture.md
├── Tech Stack.md
├── Design System/                       ← 8 note
├── Data Model/                          ← 2 note (ERD + Data Dictionary)
└── Screens/
    ├── Public/                          ← 8 note flow
    └── Admin/                           ← 7 note modul
```

Setiap note saling terhubung lewat wikilink — buka **Graph View** Obsidian dan filter ke folder `Projects/PPIT Nanjing/` untuk melihat peta relasinya secara visual.
