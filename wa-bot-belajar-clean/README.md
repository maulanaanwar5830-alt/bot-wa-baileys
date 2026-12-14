# Bot WhatsApp (Node.js + Baileys + Web Dashboard)

Bot WhatsApp berbasis **Node.js** dan **@whiskeysockets/baileys** yang dilengkapi Web Dashboard (Express + Socket.IO) untuk menghubungkan nomor via **QR Code** maupun **Pairing Code**, serta mengatur **Auto-Reply** secara langsung.

## Struktur Proyek
```text
wa-bot-belajar/
├── public/
│   └── index.html          # Tampilan Web Dashboard
├── .gitignore              # Mengabaikan node_modules, auth_info, dan config pribadi
├── config.example.json     # Template konfigurasi bawaan (aman untuk repo publik)
├── handler.js              # Pemroses perintah (!menu, !ping, !waktu, !hitung, !info) & auto-reply
├── index.js                # Server Express + Socket.IO + koneksi Baileys WhatsApp
├── package.json            # Daftar dependensi proyek
└── README.md               # Panduan penggunaan
```

## Cara Menjalankan di Lokal / Server
1. Install dependensi:
   ```bash
   npm install
   ```
2. Jalankan bot:
   ```bash
   npm start
   ```
   *(File `config.json` akan otomatis dibuat dari `config.example.json` saat pertama kali dijalankan.)*
3. Buka browser ke `http://localhost:3000` (atau alamat domain/IP server).
4. Masukkan nomor WhatsApp format internasional (`628xxxxxxxxxx`), lalu hubungkan melalui **QR Code** atau **Pairing Code**.

## Catatan Sebelum Upload ke GitHub Publik
- Folder `auth_info/` dan `config.json` sudah dimasukkan ke `.gitignore` agar sesi login WhatsApp dan nomor pribadimu tidak ikut terunggah ke publik.
- Untuk berjalan **24/7**, jalankan proyek ini di server atau layanan hosting Node.js yang mendukung proses persisten dan penyimpanan disk (volume) agar folder `auth_info/` tidak terhapus saat restart.
