-- Migrasi 0064 — saklar per acara untuk jumlah pendaftar di halaman publik.
--
-- show_registrant_count: TRUE (bawaan, perilaku lama) = halaman acara
-- menampilkan jumlah terdaftar, bar kapasitas, dan sisa slot. FALSE = semuanya
-- disembunyikan dari halaman publik (konsol tetap menampilkan).
--
-- Hanya menambah kolom dengan nilai bawaan TRUE, jadi semua acara yang ada
-- berperilaku persis seperti sebelumnya. Aman dijalankan ulang. Jalankan SEBELUM
-- kode yang membaca kolom ini ter-deploy.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "show_registrant_count" boolean NOT NULL DEFAULT true;
