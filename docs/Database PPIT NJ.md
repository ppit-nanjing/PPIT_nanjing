# Database PPIT NJ

> Bagian dari [Information Architecture](./Information%20Architecture.md).

`/database` menampilkan isi folder Google Drive 《Database PPIT NJ》 tanpa login: template kepanitiaan, LPJ, peraturan, dan dokumen lain. Tab-nya ada di navbar utama.

## Cara kerja

1. `getPublicDatabase()` di `src/lib/public-database.ts` membaca folder akar dan semua subfoldernya lewat service account (`GOOGLE_DRIVE_SA_JSON`).
2. Hasilnya disimpan di cache selama 5 menit. Setelah itu, kunjungan berikutnya memicu pembacaan ulang di background. Berkas baru muncul sendiri, tanpa deploy.
3. `src/app/database/page.tsx` menampilkan kartu folder (`?folder=<id>`) dan pencarian (`?q=`). Klik pada berkas membuka Google Drive di tab baru.

Halaman ini hanya membaca. Tidak ada tabel database dan tidak ada migrasi.

## Yang tampil

Halaman utamanya punya empat bagian:

1. **Tentang Database ini**: berkas di folder akar yang namanya memuat "Read Me".
2. **Dokumen utama**: folder di `FEATURED` (`src/app/database/page.tsx`), sesuai urutan dan icon di sana.
3. **Lainnya**: folder dan berkas lain di folder akar, termasuk folder baru di Drive.
4. **Akses terbatas**: folder teratas yang disembunyikan. Hanya namanya yang tampil, tanpa link.

Aturan lain:

- Folder kosong tidak ditampilkan sampai ada isinya.
- Nama folder dirapikan oleh `tidyFolderName()`: awalan `[DATABASE]` dihapus dan huruf kapital semua diubah, kecuali singkatan di `ACRONYMS`. Nama berkas tidak diubah.
- Nama yang diawali tahun, misalnya `[2026-2027]`, diurutkan dari yang terbaru.

## Menyembunyikan folder atau berkas

Tambahkan ID-nya ke environment variable `DATABASE_HIDDEN_IDS` di Vercel (dipisah koma), lalu deploy ulang. Daftarnya tidak disimpan di kode karena repo ini publik. Isi folder itu ikut tersembunyi, termasuk berkas yang ditambahkan nanti. Folder teratas pindah ke bagian "Akses terbatas", sedangkan folder dan berkas di dalam folder lain hilang dari halaman.

`DATABASE_HIDDEN_IDS` hanya mengatur tampilan di website. Orang yang punya link Drive tetap bisa membuka berkasnya, jadi berkas sensitif harus diberi Limited access di Google Drive. Berkas sensitif yang ditaruh di folder yang tampil akan ikut muncul di website.

## Kalau halaman tidak bisa dimuat

Halaman menampilkan "Database belum bisa dimuat" dan log server memuat `[database] gagal membaca Google Drive`. Periksa:

- `DATABASE_HIDDEN_IDS` terisi. Kalau kosong, halaman sengaja tidak menampilkan apa pun supaya folder internal tidak ikut muncul.
- `GOOGLE_DRIVE_SA_JSON` dan `GOOGLE_DRIVE_ROOT_FOLDER_ID` terisi di Vercel.
- Folder Database di Drive masih dibuka untuk siapa saja yang punya link.
- `ROOT_ID` masih sama dengan ID folder Database.
