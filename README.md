# PRIDA EXAMBRO 2026

Sistem Ujian Digital Berbasis Web (PWA), Node.js, Supabase, Gemini AI, dan Android Native WebView untuk sekolah.

---

## Daftar Isi

1. [Gambaran Arsitektur](#1-gambaran-arsitektur)
2. [Menjalankan Aplikasi dengan Node.js](#2-menjalankan-aplikasi-dengan-nodejs)
3. [Cara Menambahkan Super Admin, Admin Pengelola, Guru, dan Siswa](#3-cara-menambahkan-super-admin-admin-pengelola-guru-dan-siswa)
4. [Panduan Penggunaan Lengkap per Peran](#4-panduan-penggunaan-lengkap-per-peran)
   - [A. Admin Pemilik (Super Admin)](#a-admin-pemilik-super-admin)
   - [B. Admin Pengelola (Operator Ujian)](#b-admin-pengelola-operator-ujian)
   - [C. Guru (Akun belajar.id)](#c-guru-akun-belajarid)
   - [D. Siswa (Peserta Ujian)](#d-siswa-peserta-ujian)
5. [Pemecahan Masalah (Troubleshooting)](#5-pemecahan-masalah-troubleshooting)

---

## 1. Gambaran Arsitektur

Aplikasi ini menggabungkan dua lapisan penyimpanan dan layanan:

- **Backend Node.js (`server.ts` & `server/store.ts`)**:
  - Menangani autentikasi **Admin Pemilik (Super Admin)**, **Admin Pengelola**, dan **Guru (`belajar.id`)** dengan hashing password `scrypt` dan token sesi HMAC.
  - Menyimpan akun guru, akun admin pengelola, paket soal CBT, dan hasil jawaban siswa ke Supabase (`settings` dengan ID `portal_store_v1`) serta cache lokal `data/exambro-store.json`.
  - Memproses pembuatan soal & koreksi esay **Gemini AI** di sisi server, ekstraksi file Word (`.doc` / `.docx` / `.rtf` / `.txt`), serta unduhan source project Android (`.zip`).
- **Frontend & Realtime Supabase (`public/exambro.html`, `public/cbt-exam.html`, `public/js/teacher-portal.js`)**:
  - Menangani login siswa, jadwal ujian (`exams`), database siswa (`users`), pengaturan global (`settings`), live monitoring kamera/WebRTC (`live`), log pelanggaran (`logs`), dan bank latihan (`ai_bank`).

> **Penting tentang Hosting / Deploy:**  
> Agar seluruh fitur (Login Super Admin, Admin Pengelola, Guru `belajar.id`, CBT, dan Gemini AI) berjalan penuh, aplikasi **wajib dijalankan menggunakan server Node.js (`npm start`)** pada port `3000` (misalnya AI Studio Deploy, Google Cloud Run, Railway, Render, atau VPS). Hosting statis murni seperti Firebase Hosting hanya menyajikan file di folder `public/` dan tidak menjalankan endpoint `/api/*`.

---

## 2. Menjalankan Aplikasi dengan Node.js

### Prasyarat
- **Node.js** versi `20` atau `22+`
- **npm**
- Kunci **Gemini API (`GEMINI_API_KEY`)** dari Google AI Studio (untuk fitur pembuat soal & koreksi esay AI)

### Konfigurasi Variabel Lingkungan (`.env` / Secrets)
Salin `.env.example` menjadi `.env` (atau atur di panel **Settings > Secrets** pada platform hosting/AI Studio):

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `GEMINI_API_KEY` | Ya (untuk AI) | API key Gemini untuk generator soal & asisten penilaian esay |
| `SUPER_ADMIN_PASSWORD` | Opsional | Jika diisi di server, login Admin Pemilik memakai password ini (username `superadmin`) dan form aktivasi pertama dinonaktifkan |
| `ADMIN_PASSWORD` | Opsional | Password cadangan Admin Pengelola jika belum ada akun Admin Pengelola yang dibuat oleh Super Admin |
| `SESSION_SECRET` | Opsional | Kunci rahasia penandatanganan token sesi (jika kosong, otomatis dibuat dan disimpan) |
| `SUPABASE_URL` | Opsional | Override URL project Supabase (default sudah terpasang) |
| `SUPABASE_ANON_KEY` | Opsional | Override anon key Supabase (default sudah terpasang) |

### Menjalankan Secara Lokal atau di Server Produksi

1. Instal seluruh dependensi:
   ```bash
   npm install
   ```
2. Bangun frontend Studio Android (`/android-studio`):
   ```bash
   npm run build
   ```
3. Jalankan server Node.js:
   - Mode produksi:
     ```bash
     NODE_ENV=production npm start
     ```
   - Mode pengembangan (development):
     ```bash
     npm run dev
     ```
4. Buka browser dan akses:
   - Halaman utama (Siswa & Guru): `http://localhost:3000/`
   - Portal Administrator (Admin Pengelola & Super Admin): `http://localhost:3000/admin`
   - Studio Android & Dokumentasi Build APK: `http://localhost:3000/android-studio`
   - Cek status server & koneksi Supabase: `http://localhost:3000/api/health`

---

## 3. Cara Menambahkan Super Admin, Admin Pengelola, Guru, dan Siswa

### A. Menambahkan / Mengaktifkan Super Admin (Admin Pemilik)

Ada **2 cara** yang bisa dipilih:

#### Cara 1 — Aktivasi Lewat Antarmuka Web (Tanpa Mengatur `SUPER_ADMIN_PASSWORD`)
1. Pastikan variabel `SUPER_ADMIN_PASSWORD` di `.env` / Secrets dalam keadaan kosong.
2. Buka `/admin` lalu klik tab **Admin Pemilik**.
3. Jika sistem belum memiliki pemilik, form aktivasi otomatis tampil. Isi:
   - **Nama Pemilik / Kepala Sistem** (contoh: `Kepala Sekolah`)
   - **Username Super Admin** (3–32 karakter huruf kecil/angka/titik/underscore, contoh: `superadmin`)
   - **Password** dan **Konfirmasi Password** (minimal 6 karakter)
4. Klik **Aktifkan & Masuk Super Admin**. Akun pemilik langsung tersimpan ke database Supabase (`portal_store_v1`) dan form aktivasi otomatis terkunci untuk selamanya.

#### Cara 2 — Ditetapkan Langsung Lewat Node.js Environment (`SUPER_ADMIN_PASSWORD`)
1. Isi `SUPER_ADMIN_PASSWORD` pada file `.env` atau menu **Secrets** di server Node.js Anda, lalu restart server.
2. Buka `/admin` -> tab **Admin Pemilik**.
3. Masukkan username `superadmin` dan password sesuai isi `SUPER_ADMIN_PASSWORD`, lalu klik **Masuk Dashboard Super Admin**.

---

### B. Menambahkan Admin Pengelola (Administrator Ujian)

Setiap Admin Pengelola **wajib menggunakan email resmi `belajar.id`** (`@*.belajar.id` atau `@belajar.id`).

#### Cara 1 — Lewat Dashboard Super Admin (Direkomendasikan)
1. Login sebagai **Admin Pemilik (Super Admin)** di `/admin`.
2. Di sidebar kiri, pilih menu **Kelola Admin Pengelola**.
3. Klik tombol **+ Tambah Admin Pengelola**.
4. Isi formulir:
   - **Nama Lengkap Administrator** (contoh: `Operator CBT`)
   - **Email Akun belajar.id** (contoh: `operator@guru.smk.belajar.id`)
   - **Password Login** (minimal 6 karakter)
   - Centang **Akun aktif (dapat login ke Panel Admin Pengelola)**
5. Klik **Simpan Admin**. Admin tersebut kini dapat login melalui `/admin` -> tab **Admin Pengelola**.

#### Cara 2 — Lewat Terminal / Skrip ke API Node.js
Jika Anda ingin menambahkan Admin Pengelola langsung lewat terminal/Node.js ke server yang sedang berjalan:

1. Login sebagai Super Admin untuk memperoleh token sesi:
   ```bash
   TOKEN=$(curl -s -X POST http://localhost:3000/api/superadmin/login \
     -H "Content-Type: application/json" \
     -d '{"username":"superadmin","password":"PASSWORD_SUPERADMIN_ANDA"}' \
     | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.token)")
   ```
2. Tambahkan akun Admin Pengelola baru:
   ```bash
   curl -X POST http://localhost:3000/api/superadmin/admins \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer $TOKEN" \
     -d '{
       "name": "Operator Ujian",
       "email": "operator@guru.smk.belajar.id",
       "password": "PasswordKuat123",
       "active": true
     }'
   ```

---

### C. Menambahkan Akun Guru (`belajar.id`)

#### Cara 1 — Daftar Mandiri oleh Guru (Menunggu Persetujuan Admin Sekolah)
1. Buka halaman utama `/` (atau link khusus sekolah `/?school=<kode-sekolah>`).
2. Jika dibuka dari halaman utama multi-sekolah, masukkan **NPSN Sekolah** Anda lalu klik **Cari** untuk memverifikasi sekolah.
3. Pilih tab **Guru (belajar.id)** -> klik sub-tab **Daftar (belajar.id)**.
4. Pastikan **Sekolah Tujuan** sudah sesuai hasil verifikasi NPSN, lalu isi **Nama Lengkap & Gelar**, **Email `belajar.id`**, **Mapel Utama**, **NIP (opsional)**, serta **Password** (min. 6 karakter).
5. Klik **Daftar dengan belajar.id**. Status akun menjadi **Menunggu Persetujuan** hingga disetujui oleh **Admin Pengelola sekolah** bersangkutan.

#### Cara 2 — Ditambahkan Langsung oleh Admin Sekolah atau Super Admin
- **Via Panel Admin Pengelola Sekolah**: Buka menu **Guru Sekolah** -> klik **+ Tambah Guru** (akun langsung aktif untuk sekolah tersebut).
- **Via Panel Super Admin (UI)**: Login ke `/admin` sebagai **Admin Pemilik** -> menu **Kelola Pengguna Guru** -> pilih Sekolah & klik **+ Tambah Guru**.
- **Via API Node.js**:
  ```bash
  curl -X POST http://localhost:3000/api/superadmin/teachers \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $TOKEN" \
    -d '{
      "schoolId": "ID_SEKOLAH",
      "name": "Siti Rahayu, S.Pd.",
      "email": "siti.rahayu@guru.smk.belajar.id",
      "subject": "Informatika",
      "nip": "198901012015032001",
      "password": "PasswordGuru123"
    }'
  ```

---

### D. Menambahkan Data Siswa

Data siswa dikelola melalui Google Sheets yang disinkronkan oleh **Admin Pengelola**:
1. Buat Google Sheets dengan **4 kolom berurutan tanpa header di baris ke-1**:
   - Kolom A: `NIS`
   - Kolom B: `Nama Lengkap`
   - Kolom C: `KELAS` (contoh: `X.1`, `XI TKJ 1`)
   - Kolom D: `PASSWORD` (jika kosong otomatis diisi `123`)
2. Di Google Sheets klik **File -> Bagikan -> Publikasikan ke web**, pilih format **CSV** (atau tempel link `/edit` sheet yang dibagikan publik).
3. Login sebagai **Admin Pengelola** -> masuk menu **Database Siswa** -> tempel link Google Sheets -> klik **SIMPAN & SINKRON**.

---

## 4. Panduan Penggunaan Lengkap per Peran

### A. Admin Pemilik (Super Admin — Pemilik Aplikasi Multi-Sekolah)

Akses melalui `https://exam-prida.ai.studio/admin` (atau klik **Portal Administrator →** di bawah halaman login) lalu pilih tab **Admin Pemilik**.

1. **Kelola Sekolah & Link Khusus Admin**
   - Klik **+ Tambah Sekolah** untuk mengisi profil lengkap sekolah (Nama Sekolah, Kode Slug URL, Jenjang, **NPSN Sekolah** *(wajib & unik — dipakai Siswa/Guru untuk mencari sekolah saat login)*, Kota, Kepala Sekolah, Email, Telepon, Alamat, URL Logo).
   - Atur **Supabase Project URL** & **Supabase Anon Public Key** masing-masing sekolah (bisa memakai project Supabase sekolah sendiri atau klik **Pakai Default**, lalu uji dengan **Tes Koneksi**).
   - Salin **Link Khusus Admin Pengelola** (`https://exam-prida.ai.studio/admin?school=<slug>` atau `/s/<slug>/admin`) untuk dibagikan kepada Admin Sekolah, serta **Link Portal Siswa & Guru** (`https://exam-prida.ai.studio/?school=<slug>`).
2. **Kelola Admin Pengelola Sekolah**
   - Buat akun operator/admin per sekolah berbasis email `belajar.id` yang terikat pada sekolah yang dipilih.
   - Mengaktifkan/menonaktifkan akses Admin Pengelola sekolah atau menyalin link login khusus sekolahnya.
3. **Kelola Pengguna Guru**
   - Memantau daftar guru lintas sekolah beserta status persetujuan (`Disetujui` / `Menunggu` / `Ditolak`) dan jumlah paket soal.
   - Menambah, mengedit, mereset password, atau menghapus akun guru.
4. **Setting Sistem & APK**
   - **Konfigurasi Supabase Default**, **Pengaturan AdMob (6 Format Iklan)** + **Mode Aman Perangkat Pemilik**, dan **Rilis APK & Android Source (`.zip`)**.

---

### B. Admin Pengelola (Operator Sekolah — Terisolasi Per Sekolah)

Akses melalui link khusus sekolah dari Admin Pemilik (`https://exam-prida.ai.studio/admin?school=<kode-slug>`) lalu login dengan akun `belajar.id`. Aplikasi otomatis terhubung ke Supabase milik sekolah Anda dan mengunci akses hanya ke data sekolah Anda.

1. **Guru Sekolah & Persetujuan Pendaftaran**
   - Melihat daftar permintaan guru baru yang mendaftar mandiri dari portal sekolah (`Menunggu Persetujuan`), lalu klik **Setujui** atau **Tolak**.
   - Klik **+ Tambah Guru** untuk menambahkan langsung akun guru `belajar.id` sekolah Anda agar langsung aktif.
2. **Database Siswa**
   - Sinkronisasi daftar siswa dari Google Sheets ke tabel `users` pada Supabase milik sekolah Anda.
   - Menggunakan tombol **Hapus Data Siswa** bila pergantian tahun ajaran/data baru.
3. **Mengambil Soal dari Guru (`Soal Guru (Publish)`)**
   - Hanya menampilkan paket soal berstatus **Published** dari guru di sekolah Anda sendiri.
   - Klik **Pratinjau Soal** untuk mengecek isi soal dan kunci, lalu **Ambil & Bagikan ke Siswa** untuk menjadwalkan ujian CBT.
4. **Manajemen Ujian**
   - Atur **PIN Pengawas Global**, **Durasi Default**, dan **Waktu Tunda Tombol Selesai**, serta buat/edit/kloning jadwal ujian per kelas.
5. **Live Monitoring**
   - Pilih kelas untuk memantau status ujian, snapshot kamera berkala, WebRTC **LIVE**, serta tombol **UNLOCK** dan **OUT**.

---

### C. Guru (Akun belajar.id)

Akses melalui halaman utama `/` -> masukkan **NPSN Sekolah** Anda lalu klik **Cari** (atau langsung melalui link khusus sekolah `/?school=<kode-slug>`), kemudian pilih tab **Guru (belajar.id)**. Daftar sekolah tidak ditampilkan ke publik; database guru hanya terbuka setelah NPSN sekolah cocok. Jika baru mendaftar mandiri, tunggu persetujuan Admin Pengelola sekolah Anda sebelum masuk.

1. **Bank Soal & AI Generator**
   - Lengkapi **Judul Paket Soal**, **KKM / Batas Tuntas**, **Kelas**, **Mata Pelajaran**, **Tingkat Kesulitan** (`Mudah` LOTS, `Sedang` MOTS, `Sulit` HOTS, atau `Campuran`), dan **Jenis Soal** (`PG` maks 50 butir, `Esay` maks 20 butir, atau `PG + Esay`).
   - Pilih salah satu dari **3 sumber pembuatan soal AI**:
     - **Topik Materi**: masukkan nama materi spesifik lalu biarkan AI menyusun soal baru sesuai Kurikulum Merdeka.
     - **Copy-Paste Teks**: tempel ringkasan bab, artikel, atau draft soal mentah.
     - **Upload Word (`.doc` / `.docx` / `.rtf` / `.txt`)**: unggah file soal atau modul ajar (maks. 10 MB) untuk diekstrak teksnya oleh server.
   - Pada mode Teks/Word, Anda dapat memilih **Deteksi Cerdas (Otomatis)**, **Buat Soal Baru dari Teks**, atau **Ekstrak & Rapikan Soal yang Sudah Ada**.
   - Klik **Generate Soal AI**. Sistem membatasi antrean wajar per akun (maks. 6 kali generate per 5 menit per guru) serta memproses batch secara berurutan agar kuota AI tidak cepat habis.
   - Periksa hasil di **Pratinjau & Editor Butir Soal**: Anda bisa mengedit pertanyaan, opsi, kunci jawaban, pembahasan, rubrik esay, bobot skor, atau menambah soal manual (`+ Tambah PG` / `+ Tambah Esay`).
   - Klik **Simpan Draft** untuk menyimpan sementara, atau **Publish Soal** agar paket soal dapat diambil oleh Admin Pengelola sekolah Anda ke jadwal ujian siswa.
2. **Penilaian & Umpan Balik**
   - Pilih paket soal untuk melihat daftar jawaban siswa yang sudah masuk.
   - Soal **Pilihan Ganda (PG)** dinilai otomatis oleh sistem saat siswa mengumpulkan jawaban.
   - Untuk soal **Esay**, klik tombol bantuan **Nilai dengan AI** untuk mendapatkan rekomendasi skor + umpan balik berdasarkan kunci & rubrik, sesuaikan skor jika perlu, tulis **Umpan Balik Keseluruhan**, lalu klik **Simpan Penilaian & Kirim ke Siswa**.
3. **Analisis & Laporan**
   - Filter berdasarkan paket soal, kelas, atau batas KKM.
   - Lihat ringkasan statistik (rata-rata, nilai tertinggi/terendah, tingkat ketuntasan KKM), grafik distribusi nilai, rekap per kelas, analisis tingkat kesukaran tiap butir soal (Mudah/Sedang/Sukar + sebaran pengecoh PG), dan cetak laporan langsung via tombol **Cetak / Simpan PDF**.

---

### D. Siswa (Peserta Ujian)

Akses melalui halaman utama `/` (atau link khusus sekolah `/?school=<kode-slug>`) serta aplikasi Android **PRIDA EXAMBRO**.

1. **Login Siswa**
   - Jika dibuka dari halaman utama `/`, masukkan **NPSN Sekolah** Anda di kolom **Cari Sekolah dengan NPSN** lalu klik **Cari** (otomatis terlewati jika membuka link khusus sekolah). Daftar kelas dan nama siswa **hanya dimuat setelah NPSN terverifikasi benar**.
   - Di tab **Siswa**, pilih **Kelas**, pilih **Nama Peserta Didik**, masukkan **Password Ujian**, lalu klik **Masuk Ruang Ujian**.
   - *(Opsional)* Jika sekolah menyediakan APK Android, tombol **Unduh Aplikasi Android (.apk)** tampil langsung di halaman login.
2. **Memulai Ujian Terjadwal**
   - Di menu **Jadwal Ujian**, cari kartu mata pelajaran yang aktif untuk kelas Anda.
   - Ketik **TOKEN** yang diberikan pengawas lalu klik **MULAI**.
   - Pada popup **Persiapan Ujian**, pastikan semua item siap:
     1. Koneksi Internet terhubung.
     2. Izin Kamera aktif (jika ujian mewajibkan CCTV).
     3. Sinkron Email Google (jika soal memakai Google Forms yang membutuhkan akun Google).
     4. Kunci Layar / *App Pinning* siap disetujui.
   - Klik **OKE & SEMATKAN LAYAR (PIN)** untuk masuk ke ruang ujian.
3. **Aturan Selama Mengerjakan Ujian**
   - Untuk soal CBT internal: pilih jawaban PG atau ketik jawaban Esay, tandai **Ragu-Ragu** bila perlu, pantau daftar nomor soal di panel navigasi, lalu klik **Selesai & Kumpulkan** setelah yakin.
   - Dilarang keluar dari aplikasi, membuka split-screen/multi-window, atau mengganti tab browser. Setiap pelanggaran akan menambah hitungan peringatan; jika melewati batas, layar akan **terkunci** sampai pengawas menekan **UNLOCK** dari panel monitoring atau memasukkan **PIN Pengawas**.
   - Tombol **Selesai** di header ujian akan muncul setelah melewati durasi minimum yang diatur admin (atau setelah waktu habis).
4. **Menu Tambahan di Dashboard Siswa**
   - **Scan QR**: memindai QR Code tautan ujian langsung dari pengawas.
   - **Input Manual**: membuka tautan ujian yang dibagikan pengawas secara manual.
   - **Latihan AI**: mengerjakan latihan soal mandiri dari bank latihan (`ai_bank`).
   - **Nilai & Balik**: melihat nilai akhir PG/Esay serta catatan umpan balik pribadi dari guru setelah ujian dikoreksi.

---

## 5. Pemecahan Masalah (Troubleshooting)

- **Error `Server API backend tidak aktif di domain ini`**:
  Terjadi jika aplikasi dibuka lewat static hosting (seperti Firebase Hosting) yang tidak menjalankan `server.ts`. Jalankan project di hosting Node.js (`npm start`).
- **Super Admin selalu meminta aktivasi ulang**:
  Pastikan project memakai versi terbaru `server/store.ts` dan `server.ts` yang menyinkronkan data ke Supabase (`portal_store_v1`), serta cek `GET /api/health` untuk memastikan `supabaseConnected: true`.
- **Error kuota AI (`429` / over limit)**:
  Tunggu beberapa saat karena pembatas adil per akun guru atau kuota API sedang penuh, atau gunakan API key dengan kuota lebih tinggi pada pengaturan `GEMINI_API_KEY` di **Settings > Secrets**.
- **Tampilan lama masih muncul di browser**:
  Tutup semua tab aplikasi lalu muat ulang agar Service Worker (`sw.js`) mengambil versi cache terbaru.
