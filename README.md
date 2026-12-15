# Bot WhatsApp (Node.js + Baileys + Web Dashboard)

Bot WhatsApp berbasis **Node.js** dan **@whiskeysockets/baileys** yang dilengkapi Web Dashboard (Express + Socket.IO) untuk menghubungkan nomor via **QR Code** maupun **Pairing Code**, mengatur **Auto-Reply**, serta memproses **Stiker Audio & Konversi MP3** (`sa` / `stickeraudio`).

## Fitur & Perintah Utama
- `!menu` — Menampilkan daftar perintah bot
- `!ping` — Cek status dan kecepatan respon bot
- `!waktu` — Menampilkan tanggal dan jam server saat ini
- `!hitung <a op b>` — Kalkulator dua angka sederhana (`+`, `-`, `*`, `/`)
- `!info` — Menampilkan informasi chat dan pengirim
- `sa` / `stickeraudio` — Kirim atau *reply* **video** atau **foto** untuk dijadikan stiker audio (`PTT` OGG Opus); tambahkan `mp3` (contoh: `sa mp3` atau `stickeraudio mp3`) untuk mengirim file **MP3**

> **Catatan `ffmpeg`:** Fitur `sa` / `stickeraudio` membutuhkan **`ffmpeg`** terinstal di sistem/server agar dapat mengekstrak audio dari video dan mengonversi format ke OGG/MP3.

## Struktur Proyek
```text
wa-bot-belajar/
├── public/
│   └── index.html          # Tampilan Web Dashboard
├── .gitignore              # Mengabaikan node_modules, auth_info, dan config pribadi
├── config.example.json     # Template konfigurasi bawaan (aman untuk repo publik)
├── handler.js              # Pemroses perintah & stiker audio / MP3
├── index.js                # Server Express + Socket.IO + koneksi Baileys WhatsApp
├── package.json            # Daftar dependensi proyek
└── README.md               # Panduan penggunaan
```

## Menjalankan di Komputer (Windows)

### Persiapan
1. Install **Node.js versi LTS** dari [nodejs.org](https://nodejs.org/en/download/). Setelah instalasi selesai, tutup dan buka kembali Command Prompt atau PowerShell.
2. Install **FFmpeg**. Cara cepatnya, buka PowerShell lalu jalankan:
   ```powershell
   winget install "FFmpeg (Essentials Build)"
   ```
   Jika `winget` tidak tersedia, buka [halaman download FFmpeg](https://ffmpeg.org/download.html), pilih build Windows dari gyan.dev, unduh paket **essentials**, lalu ekstrak. Tambahkan folder `bin` di dalam folder hasil ekstrak ke Environment Variables → `Path` Windows.
3. Pastikan Node.js dan FFmpeg sudah bisa dipanggil dari terminal:
   ```powershell
   node -v
   npm -v
   ffmpeg -version
   ```
   Jika `ffmpeg` tidak dikenali, buka terminal baru setelah memasang FFmpeg atau periksa kembali `Path`-nya.

### Instal dan jalankan bot
1. Ekstrak/clone folder proyek, lalu buka terminal di folder yang berisi `package.json`.
2. Install dependensi:
   ```bash
   npm install
   ```
3. Jalankan bot:
   ```bash
   npm start
   ```
4. Buka browser ke `http://localhost:3000`, masukkan nomor WhatsApp (`628xxxxxxxxxx`), lalu hubungkan melalui **QR Code** atau **Pairing Code**.

> Biarkan terminal yang menjalankan `npm start` tetap terbuka selama bot digunakan. Untuk menjalankan bot di Linux/macOS atau server, pasang Node.js dan FFmpeg menggunakan package manager yang sesuai dengan sistem tersebut, lalu jalankan `npm install` dan `npm start` dari folder proyek.

## Menjalankan di HP Android (Termux)

Bot ini juga bisa dijalankan di Android melalui Termux. `package.json` proyek ini mensyaratkan Node.js **versi 20 atau lebih baru**. FFmpeg dipanggil sebagai perintah `ffmpeg`, jadi pasang paket Termux-nya; tidak perlu mengunduh FFmpeg Windows atau mengatur `PATH` secara manual.

### Persiapan dan instalasi
1. Install Termux dari [F-Droid](https://f-droid.org/packages/com.termux/) atau [rilis resmi Termux di GitHub](https://github.com/termux/termux-app#installation). Hindari APK dari sumber tidak dikenal.
2. Buka Termux, lalu jalankan:
   ```bash
   pkg update && pkg upgrade
   pkg install nodejs-lts npm git ffmpeg unzip
   ```
3. Periksa versi dan pastikan FFmpeg tersedia:
   ```bash
   node -v
   npm -v
   ffmpeg -version
   ```
   Pastikan versi Node.js yang tampil adalah `v20` atau lebih baru.

### Pindahkan proyek dan jalankan
1. Pindahkan ZIP proyek ke folder **Download** di HP. Di Termux, izinkan akses penyimpanan:
   ```bash
   termux-setup-storage
   ```
2. Ekstrak ZIP ke folder Termux. Ganti `nama-file-proyek.zip` dengan nama ZIP kamu:
   ```bash
   cd /storage/emulated/0/downloads/
   unzip nama-file-proyek.zip -d ~
   ```
3. Masuk ke folder hasil ekstrak yang berisi `package.json`, lalu pasang dependensi dan jalankan:
   ```bash
   cd ~/wa-bot-belajar-stickeraudio
   npm install
   npm start
   ```
   Jika nama folder hasil ekstrak berbeda, sesuaikan perintah `cd`. Jangan salin folder `node_modules` dari Windows; `npm install` akan memasang dependensi yang sesuai untuk Termux.
4. Buka browser di HP ke `http://127.0.0.1:3000`. Untuk menghubungkan akun dari HP yang sama, pilih **Pairing Code** di dashboard. Buka WhatsApp → **Perangkat tertaut** → **Tautkan perangkat** → **Tautkan dengan nomor telepon**, lalu masukkan kode yang tampil di dashboard.

> Selama bot berjalan, biarkan Termux dan proses `npm start` tetap aktif. Penghemat baterai Android dapat menghentikan proses latar belakang, jadi atur Termux agar tidak dibatasi baterai jika ingin bot tetap berjalan. Untuk aktif 24 jam, HP kurang andal dibanding komputer/server.
