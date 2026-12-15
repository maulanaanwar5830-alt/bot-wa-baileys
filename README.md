# Bot WhatsApp (Node.js + Baileys + Web Dashboard)

Bot WhatsApp berbasis **Node.js** dan **@whiskeysockets/baileys** yang dilengkapi Web Dashboard (Express + Socket.IO) untuk menghubungkan nomor via **QR Code** maupun **Pairing Code**, mengatur **Auto-Reply**, serta memproses **Stiker Audio & Konversi MP3** (`sa` / `stickeraudio`).

## Fitur & Perintah Utama
- `!menu` — Menampilkan daftar perintah bot
- `!ping` — Cek status dan kecepatan respon bot
- `!waktu` — Menampilkan tanggal dan jam server saat ini
- `!hitung <a op b>` — Kalkulator dua angka sederhana (`+`, `-`, `*`, `/`)
- `!info` — Menampilkan informasi chat dan pengirim
- `!sa` / `!stickeraudio` / `!sa -dur 30` — Maksimal request durasi (!sa -dur 60) 60s, default (!sa) 10s. Kirim atau *reply* **video** atau **foto** untuk dijadikan stiker audio (`PTT` OGG Opus);
- `!photolive` / `!photolive -loop 3` - Maksimal looping 1 ~ 10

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

## Cara Menjalankan di Lokal / Server
1. Install dependensi:
   ```bash
   npm install
   ```
2. Pastikan `ffmpeg` sudah terinstal di komputer/server.
3. Jalankan bot:
   ```bash
   npm start
   ```
4. Buka browser ke `http://localhost:3000` (atau alamat domain/IP server), masukkan nomor WhatsApp (`628xxxxxxxxxx`), lalu hubungkan melalui **QR Code** atau **Pairing Code**.
