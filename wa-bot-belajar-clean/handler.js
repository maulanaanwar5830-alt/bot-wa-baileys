/**
 * handler.js — Otak / pemroses pesan dan perintah (command) Bot WhatsApp
 *
 * Mendukung:
 * 1. Perintah bawaan (!menu, !ping, !waktu, !hitung, !info)
 * 2. Auto-reply dinamis dari config.json (dashboard web)
 */

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return "";
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ""
  ).trim();
}

function calculateSimpleMath(expression) {
  const match = expression.match(/^\s*(-?\d+(?:\.\d+)?)\s*([+\-*/])\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;

  const left = Number(match[1]);
  const operator = match[2];
  const right = Number(match[3]);

  if (operator === "+") return left + right;
  if (operator === "-") return left - right;
  if (operator === "*") return left * right;
  if (operator === "/") {
    if (right === 0) return "Error: tidak bisa membagi dengan nol!";
    return left / right;
  }
  return null;
}

export async function handleIncomingMessage(sock, msg, config, onLog) {
  try {
    if (!msg?.message || msg.key?.fromMe) return;

    const chatId = msg.key?.remoteJid;
    if (!chatId || chatId === "status@broadcast") return;

    // Jika bot dinonaktifkan dari dashboard, abaikan pesan masuk
    if (!config?.active) return;

    const rawText = extractMessageText(msg);
    if (!rawText) return;

    const isGroup = chatId.endsWith("@g.us");
    const senderId = msg.key?.participant || chatId;
    const senderName = msg.pushName || chatId.split("@")[0] || "Teman";
    const prefix = String(config.prefix ?? "!").trim();

    const log = (text) => {
      if (typeof onLog === "function") onLog(text);
    };

    const reply = (replyText) =>
      sock.sendMessage(chatId, { text: replyText }, { quoted: msg });

    log(`[PESAN MASUK] dari ${senderName} (${chatId}): ${rawText}`);

    // ==========================================================
    // 1. CEK PERINTAH BAWAAN (JIKA MEMAKAI PREFIX)
    // ==========================================================
    if (prefix && rawText.startsWith(prefix)) {
      const withoutPrefix = rawText.slice(prefix.length).trim();
      const [rawCommand, ...argParts] = withoutPrefix.split(/\s+/);
      const command = (rawCommand || "").toLowerCase();
      const argsText = argParts.join(" ");

      switch (command) {
        case "menu":
        case "help": {
          await reply(
            [
              `Halo *${senderName}*! Ini daftar perintah bot:`,
              "",
              `*${prefix}menu* — Menampilkan daftar perintah ini`,
              `*${prefix}ping* — Cek status & kecepatan respon bot`,
              `*${prefix}waktu* — Cek tanggal dan jam server sekarang`,
              `*${prefix}hitung <a op b>* — Kalkulator cepat (contoh: \`${prefix}hitung 12 * 5\`)`,
              `*${prefix}info* — Lihat info chat & pengirim`,
              "",
              `_Tip: Ketik "halo" atau "p" untuk menyapa bot._`
            ].join("\n")
          );
          return;
        }

        case "ping": {
          const start = Date.now();
          await reply(`Pong! Bot aktif. (Waktu proses: ${Date.now() - start} ms)`);
          return;
        }

        case "waktu": {
          const formatted = new Date().toLocaleString("id-ID", {
            dateStyle: "full",
            timeStyle: "medium"
          });
          await reply(`Waktu saat ini:\n${formatted}`);
          return;
        }

        case "hitung": {
          if (!argsText) {
            await reply(`Contoh pemakaian: \`${prefix}hitung 15 * 4\``);
            return;
          }
          const result = calculateSimpleMath(argsText);
          if (result === null) {
            await reply(
              `Format belum didukung. Gunakan dua angka dan operator +, -, *, atau /.\nContoh: \`${prefix}hitung 20 / 4\``
            );
            return;
          }
          await reply(`Hasil dari \`${argsText}\` = *${result}*`);
          return;
        }

        case "info": {
          await reply(
            [
              "*Info Pesan*",
              `- Nama: ${senderName}`,
              `- ID Pengirim: \`${senderId}\``,
              `- ID Chat: \`${chatId}\``,
              `- Jenis Chat: ${isGroup ? "Grup" : "Chat Pribadi"}`
            ].join("\n")
          );
          return;
        }

        default:
          // Lanjut cek apakah cocok dengan custom auto-reply dari dashboard
          break;
      }
    }

    // ==========================================================
    // 2. CEK CUSTOM AUTO-REPLY DARI DASHBOARD (config.json)
    // ==========================================================
    let textToMatch = rawText;
    if (prefix && rawText.startsWith(prefix)) {
      textToMatch = rawText.slice(prefix.length).trim();
    }

    const lowerText = textToMatch.toLowerCase();
    const replies = Array.isArray(config.replies) ? config.replies : [];

    const matched = replies.find((item) => {
      const trig = String(item?.trigger || "").trim().toLowerCase();
      return trig && lowerText === trig;
    });

    if (matched && matched.response) {
      const replyText = String(matched.response).replace(/\{name\}/gi, senderName);
      await reply(replyText);
      log(`[AUTO-REPLY] Balas "${matched.trigger}" ke ${senderName} (${chatId})`);
      return;
    }

    // ==========================================================
    // 3. SAPAAN UMUM BAWAAN (TANPA PREFIX)
    // ==========================================================
    const rawLower = rawText.toLowerCase();
    if (rawLower === "halo" || rawLower === "hai") {
      await reply(`Halo ${senderName}! Ketik *${prefix || "!"}menu* untuk melihat fitur bot ini.`);
      return;
    }

    if (rawLower === "terima kasih" || rawLower === "makasih") {
      await reply("Sama-sama! Senang bisa membantu.");
    }
  } catch (err) {
    if (typeof onLog === "function") {
      onLog(`[ERROR HANDLER] ${err.message}`);
    }
  }
}
