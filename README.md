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

#### Cara 1 — Daftar Mandiri oleh Guru
1. Buka halaman utama `/`.
2. Pilih tab **Guru (belajar.id)** -> klik sub-tab **Daftar (belajar.id)**.
3. Isi **Nama Lengkap & Gelar**, **Email `belajar.id`**, **Mapel Utama**, **NIP (opsional)**, serta **Password** (min. 6 karakter).
4. Klik **Daftar dengan belajar.id**.

#### Cara 2 — Ditambahkan oleh Super Admin (UI atau API Node.js)
- **Via UI**: Login ke `/admin` sebagai **Admin Pemilik** -> menu **Kelola Pengguna Guru** -> klik **+ Tambah Akun Guru**.
- **Via API Node.js**:
  ```bash
  curl -X POST http://localhost:3000/api/superadmin/teachers \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer $TOKEN" \
    -d '{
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

### A. Admin Pemilik (Super Admin)

Akses melalui `https://domain-anda/admin` (atau klik **Portal Administrator →** di bawah halaman login) lalu pilih tab **Admin Pemilik**.

1. **Kelola Pengguna Guru**
   - Melihat daftar seluruh guru terdaftar beserta jumlah paket soal yang sudah dibuat.
   - Menambah akun guru baru, mengedit data/mapel/NIP, mereset password guru, atau menghapus akun guru.
2. **Kelola Admin Pengelola**
   - Membuat akun operator/proktor berbasis email `belajar.id`.
   - Mengaktifkan atau menonaktifkan sementara akses login Admin Pengelola tanpa menghapus datanya.
   - Mengubah nama, email, atau password Admin Pengelola.
3. **Setting Sistem & APK**
   - **Konfigurasi Supabase**: ubah atau simpan URL & Anon Key Supabase jika sekolah memakai project database sendiri.
   - **Pengaturan AdMob (6 Format Iklan)**: atur aktif/nonaktif Banner, Interstisial, Pengantara Berbonus, Reward, Native Advanced, dan App Open serta Unit ID masing-masing. Tersedia tombol pengaman **Mode Aman Perangkat Pemilik** agar perangkat milik admin tidak memicu klik iklan uji.
   - **Rilis APK & Android Source**: tempel tautan `.apk` rilis dari GitHub Releases beserta versi dan catatan instalasi agar tombol **Unduh Aplikasi Android (.apk)** tampil di halaman login siswa, buat **QR Code Download APK**, atau klik **Download Source Android (.zip)** untuk dikompilasi di Android Studio.

---

### B. Admin Pengelola (Operator Ujian)

Akses melalui `/admin` -> tab **Admin Pengelola**, login memakai email `belajar.id` dan password yang diberikan oleh Admin Pemilik.

1. **Database Siswa**
   - Sinkronisasi daftar siswa dari Google Sheets ke tabel `users` Supabase.
   - Menggunakan tombol **Hapus Data Siswa** bila pergantian tahun ajaran/data baru.
2. **Mengambil Soal dari Guru (`Soal Guru (Publish)`)**
   - Melihat seluruh paket soal yang sudah berstatus **Published** dari para guru.
   - Klik **Pratinjau** untuk mengecek isi butir soal dan kunci jawaban.
   - Klik **Ambil & Jadwalkan Ujian** agar paket CBT guru (`/cbt-exam.html?packageId=...`) langsung masuk ke form jadwal ujian.
3. **Manajemen Ujian**
   - **Pengaturan Global**: atur **PIN Pengawas Global** (untuk membuka kunci perangkat siswa yang melanggar), **Durasi Default (menit)**, dan **Waktu Tunda Tombol Selesai (menit)** sebelum siswa boleh mengakhiri ujian.
   - **Buat / Edit / Kloning Paket Ujian**: isi Mata Pelajaran, pilih Target Kelas (bisa multi-kelas), Tanggal, Durasi, Token Masuk, PIN Khusus Pengawas, Link Soal (Google Forms / LMS / link CBT), serta centang **Publikasikan Ujian** dan **Wajib Kamera** sesuai kebutuhan.
   - Gunakan tombol cepat di setiap kartu ujian untuk **Aktif/Nonaktifkan Ujian**, **Aktif/Nonaktifkan Wajib Kamera**, **Kloning**, **Edit**, atau **Hapus**.
4. **Live Monitoring**
   - Pilih **satu kelas spesifik** pada dropdown filter untuk mulai menerima snapshot kamera siswa secara berkala.
   - Klik **LIVE** pada kartu siswa untuk memantau kamera siswa secara real-time melalui WebRTC.
   - Siswa yang melakukan pelanggaran atau berstatus **LOCKED** otomatis naik ke baris paling atas.
   - Klik **UNLOCK** untuk membuka kembali layar siswa yang terkunci, atau **OUT** untuk menghentikan paksa sesi ujian siswa tertentu.

---

### C. Guru (Akun belajar.id)

Akses melalui halaman utama `/` -> tab **Guru (belajar.id)** (bisa **Masuk Guru** atau **Daftar**).

1. **Bank Soal & AI Generator**
   - Lengkapi **Judul Paket Soal**, **KKM / Batas Tuntas**, **Kelas**, **Mata Pelajaran**, **Tingkat Kesulitan** (`Mudah` LOTS, `Sedang` MOTS, `Sulit` HOTS, atau `Campuran`), dan **Jenis Soal** (`PG` maks 50 butir, `Esay` maks 20 butir, atau `PG + Esay`).
   - Pilih salah satu dari **3 sumber pembuatan soal AI**:
     - **Topik Materi**: masukkan nama materi spesifik lalu biarkan AI menyusun soal baru sesuai Kurikulum Merdeka.
     - **Copy-Paste Teks**: tempel ringkasan bab, artikel, atau draft soal mentah.
     - **Upload Word (`.doc` / `.docx` / `.rtf` / `.txt`)**: unggah file soal atau modul ajar (maks. 10 MB) untuk diekstrak teksnya oleh server.
   - Pada mode Teks/Word, Anda dapat memilih **Deteksi Cerdas (Otomatis)**, **Buat Soal Baru dari Teks**, atau **Ekstrak & Rapikan Soal yang Sudah Ada**.
   - Klik **Generate Soal AI**. Sistem membatasi antrean wajar per akun (maks. 6 kali generate per 5 menit per guru) serta memproses batch secara berurutan agar kuota AI tidak cepat habis.
   - Periksa hasil di **Pratinjau & Editor Butir Soal**: Anda bisa mengedit pertanyaan, opsi, kunci jawaban, pembahasan, rubrik esay, bobot skor, atau menambah soal manual (`+ Tambah PG` / `+ Tambah Esay`).
   - Klik **Simpan Draft** untuk menyimpan sementara, atau **Publish Soal** agar paket soal dapat diambil oleh Admin Pengelola ke jadwal ujian siswa.
2. **Penilaian & Umpan Balik**
   - Pilih paket soal untuk melihat daftar jawaban siswa yang sudah masuk.
   - Soal **Pilihan Ganda (PG)** dinilai otomatis oleh sistem saat siswa mengumpulkan jawaban.
   - Untuk soal **Esay**, klik tombol bantuan **Nilai dengan AI** untuk mendapatkan rekomendasi skor + umpan balik berdasarkan kunci & rubrik, sesuaikan skor jika perlu, tulis **Umpan Balik Keseluruhan**, lalu klik **Simpan Penilaian & Kirim ke Siswa**.
3. **Analisis & Laporan**
   - Filter berdasarkan paket soal, kelas, atau batas KKM.
   - Lihat ringkasan statistik (rata-rata, nilai tertinggi/terendah, tingkat ketuntasan KKM), grafik distribusi nilai, rekap per kelas, analisis tingkat kesukaran tiap butir soal (Mudah/Sedang/Sukar + sebaran pengecoh PG), dan cetak laporan langsung via tombol **Cetak / Simpan PDF**.

---

### D. Siswa (Peserta Ujian)

Akses melalui halaman utama `/` (web browser / PWA) atau aplikasi Android **PRIDA EXAMBRO**.

1. **Login Siswa**
   - Pastikan berada di tab **Siswa**.
   - Pilih **Kelas**, pilih **Nama Peserta Didik**, masukkan **Password Ujian**, lalu klik **Masuk Ruang Ujian**.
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
