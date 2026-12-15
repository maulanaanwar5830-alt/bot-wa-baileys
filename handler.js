/**
 * handler.js — Otak / pemroses pesan dan perintah (command) Bot WhatsApp
 *
 * Mendukung:
 * 1. Perintah bawaan dengan prefix `!` (!menu, !ping, !waktu, !hitung, !info)
 * 2. Stiker, Audio & Photo Live dengan prefix `!`:
 *    - `!s` atau `!stiker` -> stiker .webp saja (tanpa audio, maks 60s dengan adaptasi FPS)
 *    - `!sa` atau `!stickeraudio` -> 1 pesan stiker bersuara (sticker + sound, maks 60s & 5 MB)
 *    - `!sa mp3` atau `!sa mp3 -dur <1-60>` -> konversi ke file MP3
 *    - `!photolive` atau `!livephoto` -> otomatis 3s gerak + 1s freeze (default loop 1x), bisa tambah `-loop <1-10>`
 * 3. Auto-reply dinamis dari config.json (dashboard web)
 */

import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { downloadMediaMessage } from "@whiskeysockets/baileys";

const MAX_DURATION_SEC = 60;
const MAX_SOUND_STICKER_SEC = 60;
const MAX_VIDEO_STICKER_SEC = 60;
const PHOTOLIVE_MOTION_SEC = 3;
const PHOTOLIVE_FREEZE_SEC = 1;
const DEFAULT_PHOTOLIVE_LOOP = 1;
const MAX_PHOTOLIVE_LOOP = 10;
const MAX_SOUND_BYTES = 5 * 1024 * 1024; // 5 MB
const DEFAULT_VIDEO_STICKER_SEC = 10;
const DEFAULT_IMAGE_AUDIO_SEC = 10;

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

function getQuotedMessage(msg) {
  const ctx =
    msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.imageMessage?.contextInfo ||
    msg?.message?.videoMessage?.contextInfo ||
    null;

  if (!ctx?.quotedMessage) return null;

  return {
    key: {
      remoteJid: msg.key?.remoteJid,
      id: ctx.stanzaId,
      participant: ctx.participant
    },
    message: ctx.quotedMessage
  };
}

function inspectMediaItem(messageObj, targetMsg) {
  if (!messageObj) return null;

  if (messageObj.videoMessage) {
    return { kind: "video", targetMsg, meta: messageObj.videoMessage };
  }
  if (messageObj.imageMessage) {
    return { kind: "image", targetMsg, meta: messageObj.imageMessage };
  }
  if (messageObj.documentMessage) {
    const mime = String(messageObj.documentMessage.mimetype || "").toLowerCase();
    const fname = String(messageObj.documentMessage.fileName || "").toLowerCase();
    if (mime.startsWith("video/") || /\.(mp4|mov|mkv|avi|webm|3gp)$/i.test(fname)) {
      return { kind: "video", targetMsg, meta: messageObj.documentMessage };
    }
    if (mime.startsWith("image/") || /\.(jpg|jpeg|png|webp)$/i.test(fname)) {
      return { kind: "image", targetMsg, meta: messageObj.documentMessage };
    }
  }

  return null;
}

function findMediaPayload(msg) {
  if (!msg?.message) return null;
  const direct = inspectMediaItem(msg.message, msg);
  if (direct) return direct;

  const quoted = getQuotedMessage(msg);
  if (quoted?.message) {
    return inspectMediaItem(quoted.message, quoted);
  }

  return null;
}

function runFfmpeg(args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args, { windowsHide: true });
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        try {
          proc.kill("SIGKILL");
        } catch (_) {}
        reject(new Error("Proses ffmpeg melewati batas waktu (timeout)."));
      }
    }, timeoutMs);

    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    proc.on("error", (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (err.code === "ENOENT") {
        reject(
          new Error(
            "ffmpeg tidak ditemukan di sistem. Pastikan ffmpeg sudah terinstal dan masuk PATH."
          )
        );
      } else {
        reject(err);
      }
    });

    proc.on("close", (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve(stderr);
      } else {
        reject(new Error(`ffmpeg keluar dengan kode ${code}: ${stderr.slice(-300)}`));
      }
    });
  });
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

function clampDuration(rawVal, maxSec = MAX_DURATION_SEC) {
  const num = Number(rawVal);
  if (Number.isNaN(num) || num <= 0) return null;
  if (num > maxSec) {
    return {
      seconds: maxSec,
      clamped: true
    };
  }
  return {
    seconds: Math.round(num),
    clamped: false
  };
}

function parseLoopCount(rawVal) {
  if (rawVal === undefined || rawVal === null) return null;
  const cleaned = String(rawVal).trim().toLowerCase().replace(/x$/i, "");
  const num = Number(cleaned);
  if (Number.isNaN(num) || num <= 0) return null;
  if (num > MAX_PHOTOLIVE_LOOP) {
    return {
      loops: MAX_PHOTOLIVE_LOOP,
      clamped: true
    };
  }
  return {
    loops: Math.round(num),
    clamped: false
  };
}

function parseStickerAudioOptions(argsText) {
  const tokens = String(argsText || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let wantsMp3 = false;
  let durationSec = null;
  let clampedNotice = "";

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].toLowerCase();

    if (token === "mp3" || token === "audio") {
      wantsMp3 = true;
      continue;
    }

    if (token === "-dur" || token === "--dur") {
      const parsed = clampDuration(tokens[i + 1], MAX_DURATION_SEC);
      if (parsed) {
        durationSec = parsed.seconds;
        if (parsed.clamped) {
          clampedNotice = `Durasi dibatasi ke maksimal ${MAX_DURATION_SEC} detik.`;
        }
        i += 1;
      }
      continue;
    }

    const inlineMatch = token.match(/^-dur=(\d+(?:\.\d+)?)$/i);
    if (inlineMatch) {
      const parsed = clampDuration(inlineMatch[1], MAX_DURATION_SEC);
      if (parsed) {
        durationSec = parsed.seconds;
        if (parsed.clamped) {
          clampedNotice = `Durasi dibatasi ke maksimal ${MAX_DURATION_SEC} detik.`;
        }
      }
    }
  }

  return { wantsMp3, durationSec, clampedNotice };
}

function parsePhotoLiveOptions(argsText) {
  const tokens = String(argsText || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let loopCount = DEFAULT_PHOTOLIVE_LOOP;
  let clampedNotice = "";

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].toLowerCase();

    if (token === "loop" || token === "-loop" || token === "--loop") {
      const parsed = parseLoopCount(tokens[i + 1]);
      if (parsed) {
        loopCount = parsed.loops;
        if (parsed.clamped) {
          clampedNotice = `Jumlah loop dibatasi ke maksimal ${MAX_PHOTOLIVE_LOOP}x.`;
        }
        i += 1;
      }
      continue;
    }

    const inlineMatch = token.match(/^-?loop=?(\d+x?)$/i);
    if (inlineMatch) {
      const parsed = parseLoopCount(inlineMatch[1]);
      if (parsed) {
        loopCount = parsed.loops;
        if (parsed.clamped) {
          clampedNotice = `Jumlah loop dibatasi ke maksimal ${MAX_PHOTOLIVE_LOOP}x.`;
        }
      }
    }
  }

  return {
    motionSec: PHOTOLIVE_MOTION_SEC,
    freezeSec: PHOTOLIVE_FREEZE_SEC,
    loopCount,
    clampedNotice
  };
}

// Kualitas tetap dijaga agar gambar tidak burik dan gerak masih cukup halus
function getAdaptiveVideoStickerParams(durationSec) {
  if (durationSec > 20) {
    return { fps: 6, quality: 35 };
  }
  if (durationSec > 10) {
    return { fps: 8, quality: 40 };
  }
  return { fps: 10, quality: 45 };
}

async function renderMp3(inputPath, mp3Path, mediaKind, durationSec, targetDuration) {
  if (mediaKind === "video") {
    const args = ["-y", "-i", inputPath];
    if (durationSec !== null) {
      args.push("-t", String(durationSec));
    }
    args.push("-vn", "-acodec", "libmp3lame", "-ab", "128k", "-ar", "44100", mp3Path);
    await runFfmpeg(args);
    return;
  }

  await runFfmpeg([
    "-y",
    "-loop",
    "1",
    "-i",
    inputPath,
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=44100:cl=mono",
    "-t",
    String(targetDuration),
    "-acodec",
    "libmp3lame",
    "-ab",
    "128k",
    "-shortest",
    mp3Path
  ]);
}

async function renderStickerWebp(inputPath, webpPath, mediaKind, durationSec) {
  if (mediaKind === "video") {
    const animDuration = Math.min(durationSec, MAX_VIDEO_STICKER_SEC);
    const { fps, quality } = getAdaptiveVideoStickerParams(animDuration);

    await runFfmpeg([
      "-y",
      "-i",
      inputPath,
      "-t",
      String(animDuration),
      "-vf",
      `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
      "-vcodec",
      "libwebp",
      "-loop",
      "0",
      "-q:v",
      String(quality),
      "-compression_level",
      "5",
      "-preset",
      "default",
      "-an",
      webpPath
    ]);
    return;
  }

  await runFfmpeg([
    "-y",
    "-i",
    inputPath,
    "-vf",
    "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
    "-vcodec",
    "libwebp",
    "-q:v",
    "65",
    "-compression_level",
    "5",
    "-preset",
    "picture",
    "-an",
    webpPath
  ]);
}

async function renderPhotoLiveClip(
  inputPath,
  motionVideoPath,
  motionSec = PHOTOLIVE_MOTION_SEC,
  freezeSec = PHOTOLIVE_FREEZE_SEC,
  loopCount = DEFAULT_PHOTOLIVE_LOOP
) {
  const tempDir = path.dirname(motionVideoPath);
  const singleCyclePath = path.join(tempDir, "photolive-cycle.mp4");
  const fps = 24;
  const cycleDurationSec = Number((motionSec + freezeSec).toFixed(2));
  const audioFadeDur = Number(Math.min(0.25, freezeSec).toFixed(2));
  const audioFadeStart = Number(Math.max(motionSec - 0.1, 0).toFixed(2));

  // 1. Potong durasi gerak (motionSec), beri zoom-in halus (crop tengah 1.08x lalu scale balik),
  //    lalu tpad mengkloning frame terakhir selama freezeSec (tanpa fade gelap ke hitam)
  const cycleFilterWithAudio = [
    `[0:v]trim=start=0:end=${motionSec},setpts=PTS-STARTPTS,fps=${fps},scale='min(720,iw)':-2:force_original_aspect_ratio=decrease,crop=w='trunc(iw/1.08/2)*2':h='trunc(ih/1.08/2)*2':x='(iw-ow)/2':y='(ih-oh)/2',scale='min(720,iw)':-2:force_original_aspect_ratio=decrease,tpad=stop_mode=clone:stop_duration=${freezeSec},trim=duration=${cycleDurationSec},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[vout]`,
    `[0:a]atrim=start=0:end=${motionSec},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,afade=t=out:st=${audioFadeStart}:d=${audioFadeDur},apad=whole_dur=${cycleDurationSec},atrim=duration=${cycleDurationSec}[aout]`
  ].join(";");

  const cycleFilterVideoOnly = [
    `[0:v]trim=start=0:end=${motionSec},setpts=PTS-STARTPTS,fps=${fps},scale='min(720,iw)':-2:force_original_aspect_ratio=decrease,crop=w='trunc(iw/1.08/2)*2':h='trunc(ih/1.08/2)*2':x='(iw-ow)/2':y='(ih-oh)/2',scale='min(720,iw)':-2:force_original_aspect_ratio=decrease,tpad=stop_mode=clone:stop_duration=${freezeSec},trim=duration=${cycleDurationSec},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[vout]`
  ].join(";");

  let hasAudio = true;
  try {
    await runFfmpeg([
      "-y",
      "-i",
      inputPath,
      "-filter_complex",
      cycleFilterWithAudio,
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "21",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      singleCyclePath
    ]);
  } catch (_) {
    hasAudio = false;
    await runFfmpeg([
      "-y",
      "-i",
      inputPath,
      "-filter_complex",
      cycleFilterVideoOnly,
      "-map",
      "[vout]",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "21",
      "-movflags",
      "+faststart",
      singleCyclePath
    ]);
  }

  if (loopCount <= 1) {
    fs.copyFileSync(singleCyclePath, motionVideoPath);
    return;
  }

  const inputs = [];
  for (let i = 0; i < loopCount; i++) {
    inputs.push("-i", singleCyclePath);
  }

  if (hasAudio) {
    const streams = Array.from({ length: loopCount }, (_, i) => `[${i}:v][${i}:a]`).join("");
    await runFfmpeg([
      "-y",
      ...inputs,
      "-filter_complex",
      `${streams}concat=n=${loopCount}:v=1:a=1[vout][aout]`,
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "21",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      motionVideoPath
    ]);
  } else {
    const vStreams = Array.from({ length: loopCount }, (_, i) => `[${i}:v]`).join("");
    await runFfmpeg([
      "-y",
      ...inputs,
      "-filter_complex",
      `${vStreams}concat=n=${loopCount}:v=1:a=0[vout]`,
      "-map",
      "[vout]",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "21",
      "-movflags",
      "+faststart",
      motionVideoPath
    ]);
  }
}

async function handlePhotoLive(sock, msg, argsText, reply, log) {
  const media = findMediaPayload(msg);
  if (!media || media.kind !== "video") {
    await reply(
      `Kirim atau *reply* *video* lalu ketik \`!photolive\` (otomatis ${PHOTOLIVE_MOTION_SEC}s gerak + ${PHOTOLIVE_FREEZE_SEC}s freeze) atau \`!photolive -loop 3\` (maks ${MAX_PHOTOLIVE_LOOP}x).`
    );
    return;
  }

  const { motionSec, freezeSec, loopCount, clampedNotice } = parsePhotoLiveOptions(argsText);
  if (clampedNotice) {
    await reply(clampedNotice);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wa-live-"));
  const inputPath = path.join(tempDir, "input.mp4");
  const motionPath = path.join(tempDir, "live-photo.mp4");

  try {
    log(
      `[PHOTOLIVE] Mengunduh video (gerak ${motionSec}s + freeze ${freezeSec}s, loop ${loopCount}x)...`
    );
    const buffer = await downloadMediaMessage(
      media.targetMsg,
      "buffer",
      {},
      {
        logger: undefined,
        reuploadRequest: sock.updateMediaMessage
      }
    );

    if (!buffer || !buffer.length) {
      throw new Error("Video kosong atau gagal diunduh.");
    }

    fs.writeFileSync(inputPath, buffer);
    await renderPhotoLiveClip(inputPath, motionPath, motionSec, freezeSec, loopCount);

    const motionBuffer = fs.readFileSync(motionPath);
    const totalMotionSec = motionSec * loopCount;
    const totalFreezeSec = freezeSec * loopCount;
    const totalActualSec = totalMotionSec + totalFreezeSec;

    await sock.sendMessage(
      msg.key.remoteJid,
      {
        video: motionBuffer,
        caption: `Photo Live (${loopCount}x loop · gerak ${totalMotionSec}s + freeze ${totalFreezeSec}s = ${totalActualSec}s)`
      },
      { quoted: msg }
    );

    log(
      `[PHOTOLIVE] Selesai mengirim Photo Live (${loopCount}x loop, total ${totalActualSec}s) ke ${msg.key.remoteJid}`
    );
  } catch (err) {
    log(`[PHOTOLIVE ERROR] ${err.message}`);
    await reply(`Gagal memproses Photo Live: ${err.message}`);
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

async function renderSoundOgg(inputPath, oggPath, mediaKind, soundDuration) {
  const audioBitrate = soundDuration > 20 ? "24k" : "32k";

  if (mediaKind === "video") {
    await runFfmpeg([
      "-y",
      "-i",
      inputPath,
      "-t",
      String(soundDuration),
      "-vn",
      "-c:a",
      "libopus",
      "-b:a",
      audioBitrate,
      "-ar",
      "48000",
      "-ac",
      "1",
      oggPath
    ]);
    return;
  }

  await runFfmpeg([
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=48000:cl=mono",
    "-t",
    String(soundDuration),
    "-c:a",
    "libopus",
    "-b:a",
    audioBitrate,
    oggPath
  ]);
}

async function handleStickerAudio(sock, msg, argsText, reply, log, includeAudio = true) {
  const media = findMediaPayload(msg);
  if (!media) {
    await reply(
      [
        "Kirim atau *reply* *foto* atau *video* dengan perintah:",
        "• `!s` atau `!stiker` — ubah foto/video jadi stiker `.webp` saja",
        "• `!s -dur <1-60>` — atur durasi stiker video",
        "• `!sa` atau `!stickeraudio` — kirim stiker bersuara dalam 1 pesan (maks 60s & 5 MB)",
        "• `!sa -dur <1-60>` — atur durasi stiker bersuara",
        "• `!sa mp3` atau `!sa mp3 -dur <1-60>` — ubah video/foto jadi file *MP3*",
        `• \`!photolive\` atau \`!photolive -loop 3\` — Photo Live otomatis ${PHOTOLIVE_MOTION_SEC}s gerak + ${PHOTOLIVE_FREEZE_SEC}s freeze`
      ].join("\n")
    );
    return;
  }

  const { wantsMp3, durationSec, clampedNotice } = parseStickerAudioOptions(argsText);
  if (clampedNotice) {
    await reply(clampedNotice);
  }

  const targetDuration =
    durationSec !== null
      ? durationSec
      : media.kind === "video"
        ? DEFAULT_VIDEO_STICKER_SEC
        : DEFAULT_IMAGE_AUDIO_SEC;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wa-sa-"));
  const extMap = { video: "mp4", image: "jpg" };
  const inputPath = path.join(tempDir, `input.${extMap[media.kind] || "bin"}`);
  const mp3Path = path.join(tempDir, "output.mp3");
  const webpPath = path.join(tempDir, "sticker.webp");
  const oggPath = path.join(tempDir, "sound.ogg");

  try {
    log(`[STICKERAUDIO] Mengunduh media (${media.kind}) untuk ${msg.key?.remoteJid}...`);
    const buffer = await downloadMediaMessage(
      media.targetMsg,
      "buffer",
      {},
      {
        logger: undefined,
        reuploadRequest: sock.updateMediaMessage
      }
    );

    if (!buffer || !buffer.length) {
      throw new Error("Media kosong atau gagal diunduh.");
    }

    fs.writeFileSync(inputPath, buffer);

    // Mode konversi MP3
    if (wantsMp3 && includeAudio) {
      await renderMp3(inputPath, mp3Path, media.kind, durationSec, targetDuration);
      const mp3Buffer = fs.readFileSync(mp3Path);
      const baseName =
        (media.meta?.fileName ? String(media.meta.fileName).replace(/\.[^.]+$/, "") : "hasil-audio") +
        ".mp3";

      await sock.sendMessage(
        msg.key.remoteJid,
        {
          document: mp3Buffer,
          mimetype: "audio/mpeg",
          fileName: baseName
        },
        { quoted: msg }
      );
      log(`[STICKERAUDIO] Berhasil mengirim MP3 (${baseName}) ke ${msg.key.remoteJid}`);
      return;
    }

    // Mode stiker bersuara (1 pesan: sticker + sound, maks 60s & 5 MB)
    if (includeAudio) {
      const soundDuration = Math.min(targetDuration, MAX_SOUND_STICKER_SEC);
      if (targetDuration > MAX_SOUND_STICKER_SEC) {
        await reply(
          `Durasi stiker bersuara dibatasi ke maksimal ${MAX_SOUND_STICKER_SEC} detik.`
        );
      }

      await renderStickerWebp(inputPath, webpPath, media.kind, soundDuration);
      await renderSoundOgg(inputPath, oggPath, media.kind, soundDuration);

      const webpBuffer = fs.readFileSync(webpPath);
      const oggBuffer = fs.readFileSync(oggPath);

      log(
        `[STICKER DEBUG] dur: ${soundDuration}s | webp: ${(webpBuffer.length / 1024).toFixed(1)} KB | ogg: ${(oggBuffer.length / 1024).toFixed(1)} KB`
      );

      if (oggBuffer.length > MAX_SOUND_BYTES) {
        await reply(
          "Ukuran audio melebihi batas maksimal 5 MB untuk stiker bersuara. Coba kurangi durasi (`-dur`)."
        );
        return;
      }

      await sock.sendMessage(
        msg.key.remoteJid,
        {
          sticker: webpBuffer,
          sound: oggBuffer
        },
        { quoted: msg }
      );
      log(
        `[STICKERAUDIO] Berhasil mengirim stiker bersuara (${soundDuration}s) ke ${msg.key.remoteJid}`
      );
      return;
    }

    // Mode stiker .webp saja (!s / !stiker)
    const stickerDuration = Math.min(targetDuration, MAX_VIDEO_STICKER_SEC);
    await renderStickerWebp(inputPath, webpPath, media.kind, stickerDuration);
    const webpBuffer = fs.readFileSync(webpPath);
    log(
      `[STICKER DEBUG] dur: ${stickerDuration}s | webp: ${(webpBuffer.length / 1024).toFixed(1)} KB`
    );

    await sock.sendMessage(
      msg.key.remoteJid,
      { sticker: webpBuffer },
      { quoted: msg }
    );
    log(
      `[STICKER WEBP] Berhasil mengirim stiker .webp saja (${stickerDuration}s) ke ${msg.key.remoteJid}`
    );
  } catch (err) {
    log(`[STICKERAUDIO ERROR] ${err.message}`);
    await reply(`Gagal memproses media: ${err.message}`);
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

export async function handleIncomingMessage(sock, msg, config, onLog) {
  try {
    if (!msg?.message || msg.key?.fromMe) return;

    const chatId = msg.key?.remoteJid;
    if (!chatId || chatId === "status@broadcast") return;

    if (!config?.active) return;

    const rawText = extractMessageText(msg);
    const hasMedia = Boolean(findMediaPayload(msg));
    if (!rawText && !hasMedia) return;

    const isGroup = chatId.endsWith("@g.us");
    const senderId = msg.key?.participant || chatId;
    const senderName = msg.pushName || chatId.split("@")[0] || "Teman";
    const prefix = "!";

    const log = (text) => {
      if (typeof onLog === "function") onLog(text);
    };

    const reply = (replyText) =>
      sock.sendMessage(chatId, { text: replyText }, { quoted: msg });

    if (!rawText) return;

    log(`[PESAN MASUK] dari ${senderName} (${chatId}): ${rawText}`);

    // 1. Perintah dengan prefix `!`
    if (rawText.startsWith(prefix)) {
      const withoutPrefix = rawText.slice(prefix.length).trim();
      const [rawCommand, ...argParts] = withoutPrefix.split(/\s+/);
      const command = (rawCommand || "").toLowerCase();
      const argsText = argParts.join(" ");

      switch (command) {
        case "s":
        case "stiker":
        case "sticker": {
          await handleStickerAudio(sock, msg, argsText, reply, log, false);
          return;
        }

        case "sa":
        case "stickeraudio": {
          await handleStickerAudio(sock, msg, argsText, reply, log, true);
          return;
        }

        case "photolive":
        case "livephoto": {
          await handlePhotoLive(sock, msg, argsText, reply, log);
          return;
        }

        case "menu":
        case "help": {
          await reply(
            [
              `Halo *${senderName}*! Ini daftar perintah bot:`,
              "",
              `• *!menu* — Menampilkan daftar perintah ini`,
              `• *!ping* — Cek status & kecepatan respon bot`,
              `• *!waktu* — Cek tanggal dan jam server sekarang`,
              `• *!hitung <a op b>* — Kalkulator cepat (contoh: \`!hitung 12 * 5\`)`,
              `• *!info* — Lihat info chat & pengirim`,
              `• *!s* / *!stiker* — Kirim/reply foto atau video jadi stiker \`.webp\` saja`,
              `• *!s -dur <1-60>* — Atur durasi stiker video`,
              `• *!sa* / *!stickeraudio* — Kirim/reply foto atau video jadi stiker bersuara (maks 60s & 5 MB)`,
              `• *!sa -dur <1-60>* — Atur durasi stiker bersuara`,
              `• *!sa mp3* — Kirim/reply video atau foto jadi file MP3`,
              `• *!photolive* / \`!photolive -loop <1-10>\` — Photo Live otomatis ${PHOTOLIVE_MOTION_SEC}s gerak + ${PHOTOLIVE_FREEZE_SEC}s freeze`,
              "",
              `_Tip: Ketik "halo" atau "terima kasih" untuk menyapa bot._`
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
            await reply("Contoh pemakaian: `!hitung 15 * 4`");
            return;
          }
          const result = calculateSimpleMath(argsText);
          if (result === null) {
            await reply(
              "Format belum didukung. Gunakan dua angka dan operator +, -, *, atau /.\nContoh: `!hitung 20 / 4`"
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
          break;
      }
    }

    // 2. Custom auto-reply dari config.json
    const textToMatch = rawText.startsWith(prefix)
      ? rawText.slice(prefix.length).trim()
      : rawText;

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

    // 3. Sapaan umum bawaan
    const rawLower = rawText.toLowerCase();
    if (rawLower === "halo" || rawLower === "hai") {
      await reply(`Halo ${senderName}! Ketik *!menu* untuk melihat fitur bot ini.`);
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