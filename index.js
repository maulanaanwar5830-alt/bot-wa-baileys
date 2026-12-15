import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pino from "pino";
import QRCode from "qrcode";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";
import { handleIncomingMessage } from "./handler.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;
const CONFIG_PATH = path.join(__dirname, "config.json");
const EXAMPLE_CONFIG_PATH = path.join(__dirname, "config.example.json");
const AUTH_BASE_DIR = path.join(__dirname, "auth_info");
const PUBLIC_DIR = path.join(__dirname, "public");

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

app.use(express.json());
app.use(express.static(PUBLIC_DIR));

app.get("/", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

const MAX_LOGS = 150;
const logs = [];

let botConfig = {
  phone: "",
  label: "",
  active: true,
  prefix: "!",
  replies: []
};

let sock = null;
let isStarting = false;
let currentStatus = "Menunggu";
let latestQrDataUrl = "";
let latestPairingCode = "";

function ensureConfigFile() {
  if (!fs.existsSync(CONFIG_PATH)) {
    if (fs.existsSync(EXAMPLE_CONFIG_PATH)) {
      fs.copyFileSync(EXAMPLE_CONFIG_PATH, CONFIG_PATH);
    } else {
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(botConfig, null, 2), "utf-8");
    }
  }
}

function loadConfig() {
  try {
    ensureConfigFile();
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
    botConfig = {
      phone: String(raw.phone || ""),
      label: String(raw.label || ""),
      active: raw.active !== undefined ? Boolean(raw.active) : true,
      prefix: String(raw.prefix ?? "!"),
      replies: Array.isArray(raw.replies) ? raw.replies : []
    };
  } catch (err) {
    console.error("Gagal membaca config.json:", err.message);
  }
}

function saveConfigToDisk(nextCfg) {
  botConfig = {
    phone: nextCfg.phone !== undefined ? String(nextCfg.phone) : botConfig.phone,
    label: nextCfg.label !== undefined ? String(nextCfg.label) : botConfig.label,
    active: nextCfg.active !== undefined ? Boolean(nextCfg.active) : botConfig.active,
    prefix: nextCfg.prefix !== undefined ? String(nextCfg.prefix) : botConfig.prefix,
    replies: Array.isArray(nextCfg.replies) ? nextCfg.replies : botConfig.replies
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(botConfig, null, 2), "utf-8");
  io.emit("config", botConfig);
}

function addLog(message) {
  const time = new Date().toLocaleTimeString("id-ID", { hour12: false });
  const line = `[${time}] ${message}`;
  logs.push(line);
  if (logs.length > MAX_LOGS) logs.shift();
  console.log(line);
  io.emit("log", line);
}

function setStatus(statusText) {
  currentStatus = statusText;
  io.emit("status", currentStatus);
}

function cleanPhone(raw) {
  return String(raw || "").replace(/\D/g, "");
}

function getAuthDirForPhone(phone) {
  const safe = cleanPhone(phone) || "default";
  return path.join(AUTH_BASE_DIR, `session-${safe}`);
}

function hasSavedSession(phone) {
  const dir = getAuthDirForPhone(phone);
  if (!fs.existsSync(dir)) return false;
  const files = fs.readdirSync(dir).filter((f) => f.startsWith("creds"));
  return files.length > 0;
}

async function startBot({ phone = "", mode = "auto" } = {}) {
  const targetPhone = cleanPhone(phone || botConfig.phone);
  if (targetPhone) {
    saveConfigToDisk({ phone: targetPhone });
  }

  if (isStarting) {
    addLog("Proses koneksi bot sedang berjalan, harap tunggu...");
    return { ok: true, message: "Proses koneksi sedang berjalan." };
  }

  isStarting = true;
  latestQrDataUrl = "";
  latestPairingCode = "";

  try {
    if (sock) {
      try {
        sock.ev.removeAllListeners("connection.update");
        sock.ev.removeAllListeners("creds.update");
        sock.ev.removeAllListeners("messages.upsert");
        sock.end(undefined);
      } catch (_) {}
      sock = null;
    }

    const sessionDir = getAuthDirForPhone(targetPhone);
    fs.mkdirSync(sessionDir, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
    const { version } = await fetchLatestBaileysVersion();

    setStatus(targetPhone ? `Menghubungkan ${targetPhone}...` : "Menghubungkan...");
    addLog(`Memulai sesi WhatsApp${targetPhone ? ` untuk ${targetPhone}` : ""}...`);

    sock = makeWASocket({
      version,
      logger: pino({ level: "silent" }),
      auth: state,
      printQRInTerminal: false,
      browser: ["BotWaRsyah", "Chrome", "1.0.0"]
    });

    sock.ev.on("creds.update", saveCreds);

    if (mode === "pairing") {
      if (!targetPhone) {
        addLog("Nomor WhatsApp wajib diisi untuk meminta Pairing Code.");
      } else if (!state.creds.registered) {
        setTimeout(async () => {
          try {
            const code = await sock.requestPairingCode(targetPhone);
            latestPairingCode = code;
            addLog(`Pairing Code untuk ${targetPhone}: ${code}`);
            io.emit("pairing", code);
          } catch (err) {
            addLog(`Gagal membuat Pairing Code: ${err.message}`);
          }
        }, 1800);
      }
    }

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr && mode !== "pairing") {
        try {
          latestQrDataUrl = await QRCode.toDataURL(qr);
          addLog("QR Code baru tersedia. Silakan scan di WhatsApp.");
          io.emit("qr", latestQrDataUrl);
        } catch (err) {
          addLog(`Gagal render QR Code: ${err.message}`);
        }
      }

      if (connection === "open") {
        latestQrDataUrl = "";
        latestPairingCode = "";
        setStatus(targetPhone ? `Terhubung (${targetPhone})` : "Terhubung");
        addLog("WhatsApp berhasil terhubung!");
      }

      if (connection === "close") {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ||
          lastDisconnect?.error?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;

        addLog(
          `Koneksi WhatsApp tertutup (kode: ${statusCode || "tidak diketahui"}) -> sesi terputus — sambungkan ulang.`
        );

        if (isLoggedOut && targetPhone) {
          const dir = getAuthDirForPhone(targetPhone);
          fs.rmSync(dir, { recursive: true, force: true });
          addLog(`Sesi ${targetPhone} keluar/logged out, data auth dibersihkan.`);
        }

        setStatus("sesi terputus — sambungkan ulang");
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify" || !Array.isArray(messages)) return;
      for (const msg of messages) {
        await handleIncomingMessage(sock, msg, botConfig, addLog);
      }
    });

    return { ok: true, message: `Sesi dijalankan untuk ${targetPhone || "nomor aktif"}.` };
  } catch (err) {
    setStatus("sesi terputus — sambungkan ulang");
    addLog(`Gagal memulai bot: ${err.message} -> sesi terputus — sambungkan ulang.`);
    return { ok: false, message: err.message };
  } finally {
    isStarting = false;
  }
}

// API Routes
app.post("/api/verify-phone", async (req, res) => {
  const phone = cleanPhone(req.body?.phone);
  const label = String(req.body?.label || "").trim();

  if (!phone) {
    return res.status(400).json({ ok: false, message: "Nomor WhatsApp tidak valid." });
  }

  saveConfigToDisk({ phone, label });
  const registered = hasSavedSession(phone);

  if (registered) {
    addLog(`Nomor ${phone} sudah terdaftar. Menjalankan bot langsung...`);
    await startBot({ phone, mode: "auto" });
    return res.json({
      ok: true,
      registered: true,
      message: `Nomor ${phone} terdaftar. Bot langsung dijalankan.`
    });
  }

  addLog(`Nomor ${phone} belum terdaftar. Pilih QR Code atau Pairing Code untuk menghubungkan.`);
  return res.json({
    ok: true,
    registered: false,
    message: `Nomor ${phone} belum terdaftar. Silakan tampilkan QR Code atau minta Pairing Code.`
  });
});

app.post("/api/request-qr", async (req, res) => {
  const phone = cleanPhone(req.body?.phone || botConfig.phone);
  if (!phone) {
    return res.status(400).json({ ok: false, message: "Masukkan nomor WhatsApp terlebih dahulu." });
  }

  await startBot({ phone, mode: "qr" });
  return res.json({
    ok: true,
    qrDataUrl: latestQrDataUrl || "",
    message: latestQrDataUrl ? "QR Code siap di-scan." : "Membuat QR Code..."
  });
});

app.post("/api/request-pairing", async (req, res) => {
  const phone = cleanPhone(req.body?.phone || botConfig.phone);
  if (!phone) {
    return res.status(400).json({ ok: false, message: "Masukkan nomor WhatsApp terlebih dahulu." });
  }

  await startBot({ phone, mode: "pairing" });

  for (let i = 0; i < 12 && !latestPairingCode; i++) {
    await new Promise((r) => setTimeout(r, 250));
  }

  return res.json({
    ok: true,
    pairingCode: latestPairingCode || "",
    message: latestPairingCode ? "Pairing Code berhasil dibuat." : "Menunggu Pairing Code..."
  });
});

app.post("/api/reconnect", async (req, res) => {
  const phone = cleanPhone(req.body?.phone || botConfig.phone);
  const mode = req.body?.method === "pairing" ? "pairing" : "qr";
  if (!phone) {
    return res.status(400).json({ ok: false, message: "sesi terputus — masukkan nomor dulu." });
  }

  addLog(`Menyambungkan ulang sesi untuk ${phone}...`);
  await startBot({ phone, mode });
  return res.json({
    ok: true,
    qrDataUrl: latestQrDataUrl || "",
    pairingCode: latestPairingCode || "",
    message: `Menyambungkan ulang ${phone}...`
  });
});

app.post("/api/logout", async (req, res) => {
  const phone = cleanPhone(req.body?.phone || botConfig.phone);
  try {
    if (sock) {
      try {
        await sock.logout();
      } catch (_) {}
      try {
        sock.end(undefined);
      } catch (_) {}
      sock = null;
    }
    if (phone) {
      fs.rmSync(getAuthDirForPhone(phone), { recursive: true, force: true });
    }
    setStatus("sesi terputus — sambungkan ulang");
    addLog(`Sesi ${phone || "bot"} di-logout -> sesi terputus — sambungkan ulang.`);
    return res.json({ ok: true, message: "sesi terputus — silakan sambungkan ulang." });
  } catch (err) {
    setStatus("sesi terputus — sambungkan ulang");
    return res.status(500).json({ ok: false, message: err.message });
  }
});

app.post("/api/config", (req, res) => {
  const nextReplies = Array.isArray(req.body?.replies)
    ? req.body.replies
        .map((r) => ({
          trigger: String(r?.trigger || "").trim(),
          response: String(r?.response || "").trim()
        }))
        .filter((r) => r.trigger && r.response)
    : botConfig.replies;

  saveConfigToDisk({
    active: Boolean(req.body?.active),
    prefix: String(req.body?.prefix ?? "").trim(),
    replies: nextReplies
  });

  addLog("Pengaturan bot & auto-reply disimpan ke config.json.");
  return res.json({ ok: true, message: "Pengaturan berhasil disimpan." });
});

// Socket.IO
io.on("connection", (socket) => {
  socket.emit("init", {
    status: currentStatus,
    phone: botConfig.phone,
    config: botConfig,
    logs,
    qrDataUrl: latestQrDataUrl,
    pairingCode: latestPairingCode
  });

  socket.on("verify-phone", async (payload = {}) => {
    const phone = cleanPhone(payload.phone);
    const label = String(payload.label || "").trim();
    if (!phone) return;
    saveConfigToDisk({ phone, label });
    await startBot({ phone, mode: "auto" });
  });

  socket.on("request-qr", async (payload = {}) => {
    const phone = cleanPhone(payload.phone || botConfig.phone);
    if (!phone) return;
    await startBot({ phone, mode: "qr" });
  });

  socket.on("request-pairing", async (payload = {}) => {
    const phone = cleanPhone(payload.phone || botConfig.phone);
    if (!phone) return;
    await startBot({ phone, mode: "pairing" });
  });

  socket.on("config", (payload = {}) => {
    const nextReplies = Array.isArray(payload.replies) ? payload.replies : botConfig.replies;
    saveConfigToDisk({
      active: payload.active !== undefined ? Boolean(payload.active) : botConfig.active,
      prefix: payload.prefix !== undefined ? String(payload.prefix).trim() : botConfig.prefix,
      replies: nextReplies
    });
    addLog("Pengaturan diperbarui lewat Socket.IO.");
  });
});

loadConfig();

httpServer.listen(PORT, () => {
  addLog(`Web Dashboard aktif di http://localhost:${PORT}`);
  if (botConfig.phone && hasSavedSession(botConfig.phone)) {
    startBot({ phone: botConfig.phone, mode: "auto" });
  }
});
