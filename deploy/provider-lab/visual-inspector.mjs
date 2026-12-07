// Inspector técnico (ffprobe PRIMERO para resolución/bitrate reales y detección de 4K reescalados)
// + Agente visual (Gemini Vision ÚNICAMENTE para detectar marcas de agua al inicio vs medio episodio / manga).
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const VISION_MODELS = [
  "gemini-2.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-flash-latest",
];

const WATERMARK_VISION_SCHEMA = {
  type: "OBJECT",
  properties: {
    hasWatermark: { type: "BOOLEAN" },
    watermarkBehavior: { type: "STRING" },
    watermarkDetail: { type: "STRING" },
  },
  required: ["hasWatermark", "watermarkBehavior", "watermarkDetail"],
};

export function classifyResolution(width, height) {
  const maxDim = Math.max(width || 0, height || 0);
  const h = height || 0;
  if (h >= 2000 || maxDim >= 3600) return "4K (2160p)";
  if (h >= 1000 || maxDim >= 1800) return "1080p Full HD";
  if (h >= 680 || maxDim >= 1200) return "720p HD";
  if (h >= 440) return "480p SD";
  return h > 0 ? `${h}p` : "Desconocida";
}

function parseFps(raw) {
  if (!raw || typeof raw !== "string") return 0;
  const [a, b] = raw.split("/").map(Number);
  if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return +(a / b).toFixed(2);
  return Number.isFinite(a) ? +a.toFixed(2) : 0;
}

/**
 * Evalúa si la resolución reportada concuerda con el bitrate real medido por ffprobe.
 * Detecta 4K reescalados (ej. 2160p con bitrate propio de 720p/1080p comprimido).
 */
export function evaluateTechnicalQuality({ width, height, bitrateKbps, videoCodec }) {
  const resLabel = classifyResolution(width, height);
  const codec = String(videoCodec || "").toLowerCase();
  const isEfficientCodec = /av1|hevc|h265|vp9/.test(codec);
  let isUpscaledFake = false;
  let techLabel = resLabel;

  if (height >= 2000 && bitrateKbps > 0) {
    const min4k = isEfficientCodec ? 3200 : 6000;
    if (bitrateKbps < min4k) {
      isUpscaledFake = true;
      techLabel = `4K reescalado (${bitrateKbps} kbps)`;
    } else {
      techLabel = `4K nativo (${bitrateKbps} kbps)`;
    }
  } else if (height >= 1000 && bitrateKbps > 0) {
    const min1080 = isEfficientCodec ? 550 : 1100;
    if (bitrateKbps < min1080) {
      techLabel = `1080p bitrate bajo (${bitrateKbps} kbps)`;
    } else {
      techLabel = `1080p Full HD (${bitrateKbps} kbps)`;
    }
  } else if (height > 0 && bitrateKbps > 0) {
    techLabel = `${resLabel} (${bitrateKbps} kbps)`;
  }

  return { resLabel, isUpscaledFake, techLabel };
}

function buildFfmpegHeaderArg(headers = {}) {
  const lines = Object.entries(headers)
    .filter(([k, v]) => Boolean(v) && k.toLowerCase() !== "user-agent")
    .map(([k, v]) => `${k}: ${v}`);
  return lines.length ? `${lines.join("\r\n")}\r\n` : null;
}

export async function inspectWithFfprobe(mediaUrl, headers = {}) {
  const headerArg = buildFfmpegHeaderArg(headers);
  const ua = headers["User-Agent"] || headers["user-agent"];
  const args = [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    ...(ua ? ["-user_agent", ua] : []),
    ...(headerArg ? ["-headers", headerArg] : []),
    mediaUrl,
  ];
  const { stdout } = await execFileAsync("ffprobe", args, { timeout: 25_000, maxBuffer: 2 * 1024 * 1024 });
  const parsed = JSON.parse(stdout);
  const streams = parsed.streams || [];
  const v = streams.find((s) => s.codec_type === "video") || {};
  const audioStreams = streams.filter((s) => s.codec_type === "audio");
  const a = audioStreams[0] || {};
  const audioTracks = [
    ...new Set(
      audioStreams
        .map((s) => s.tags?.language || s.tags?.title || s.codec_name || "")
        .map((x) => String(x).trim())
        .filter(Boolean),
    ),
  ];
  const width = Number(v.width || 0);
  const height = Number(v.height || 0);
  const duration = Number(parsed.format?.duration || v.duration || 0);
  const rawBitrate = Number(v.bit_rate || parsed.format?.bit_rate || 0);
  const bitrateKbps = rawBitrate > 0 ? Math.round(rawBitrate / 1000) : 0;
  const fps = parseFps(v.avg_frame_rate || v.r_frame_rate);
  const { resLabel, isUpscaledFake, techLabel } = evaluateTechnicalQuality({
    width,
    height,
    bitrateKbps,
    videoCodec: v.codec_name || "",
  });

  return {
    width,
    height,
    bitrateKbps,
    fps,
    isUpscaledFake,
    techLabel,
    resolutionLabel: resLabel,
    videoCodec: v.codec_name || "",
    audioCodec: a.codec_name || "",
    audioTracks,
    duration,
  };
}

async function captureFrame(mediaUrl, sec, outFile, headers = {}) {
  const headerArg = buildFfmpegHeaderArg(headers);
  const ua = headers["User-Agent"] || headers["user-agent"];
  const isHls = /\.m3u8(\?|$)/i.test(mediaUrl) || mediaUrl.includes("m3u8");
  const netFlags = ["-reconnect", "1", "-reconnect_streamed", "1", "-rw_timeout", "15000000"];
  const netHeaders = [...(ua ? ["-user_agent", ua] : []), ...(headerArg ? ["-headers", headerArg] : [])];
  // En streams HLS remotos sin índice de bytes rápido, poner -ss después de -i evita timeouts de seek.
  const args = isHls
    ? ["-y", "-v", "error", ...netHeaders, ...netFlags, "-i", mediaUrl, "-ss", String(Math.max(1, Math.floor(sec))), "-frames:v", "1", "-q:v", "3", outFile]
    : ["-y", "-v", "error", ...netHeaders, "-ss", String(Math.max(1, Math.floor(sec))), "-i", mediaUrl, "-frames:v", "1", "-q:v", "3", outFile];
  await execFileAsync("ffmpeg", args, { timeout: 35_000 });
  return fs.existsSync(outFile) && fs.statSync(outFile).size > 2000;
}

async function askGeminiWatermark({ apiKey, prompt, images }) {
  if (!apiKey || !images.length) return null;
  const parts = [
    { text: prompt },
    ...images.map((img) => ({
      inlineData: {
        mimeType: img.mimeType || "image/jpeg",
        data: fs.readFileSync(img.file).toString("base64"),
      },
    })),
  ];

  for (const model of VISION_MODELS) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 250,
            responseMimeType: "application/json",
            responseSchema: WATERMARK_VISION_SCHEMA,
          },
        }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const raw = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
      if (!raw) continue;
      return JSON.parse(raw);
    } catch {
      // probar siguiente modelo
    }
  }
  return null;
}

/** Valida que la imagen de manga sea una página real legible (>= 20 KB y >= 500 px por lado). */
export function validateMangaImageDimensions({ byteLength = 0, width = 0, height = 0 }) {
  if (byteLength < 20_000) {
    return { valid: false, reason: `Imagen inválida o en blanco (${Math.round(byteLength / 1024)} KB < 20 KB)` };
  }
  if (width > 0 && height > 0 && (width < 500 || height < 500)) {
    return { valid: false, reason: `Miniatura o banner (${width}x${height} < 500px)` };
  }
  return { valid: true, reason: "OK" };
}

/** Calcula 3 instantes representativos (inicio, mitad, tramo final) para detectar logos temporales vs persistentes. */
export function planCaptureOffsets(durationSec = 0) {
  if (durationSec > 180) {
    const early = 15;
    const mid = Math.min(360, Math.round(durationSec * 0.4));
    const late = Math.min(900, Math.round(durationSec * 0.72));
    return [early, Math.max(early + 10, mid), Math.max(mid + 15, late)];
  }
  if (durationSec > 45) return [5, Math.round(durationSec * 0.4), Math.round(durationSec * 0.75)];
  return [3, 14, 26];
}

/** Puntuación 0–100 basada en disponibilidad, latencia, resolución/bitrate real ffprobe, marcas de agua y audio español/latino. */
export function computeProbeScore({
  ok,
  latencyMs,
  height,
  bitrateKbps = 0,
  isUpscaledFake = false,
  hasWatermark = false,
  watermarkBehavior = "",
  audioTracks = /** @type {string[]} */ ([]),
}) {
  if (!ok) return 0;
  let score = 20;
  if (latencyMs <= 500) score += 18;
  else if (latencyMs <= 1500) score += 14;
  else if (latencyMs <= 4000) score += 7;

  if (height >= 2000) score += isUpscaledFake ? 18 : 30;
  else if (height >= 1000) score += bitrateKbps > 0 && bitrateKbps < 550 ? 20 : 27;
  else if (height >= 680) score += 15;
  else if (height > 0) score += 6;

  if (!hasWatermark) score += 25;
  else if (String(watermarkBehavior).includes("inicio")) score += 15; // se quita durante el episodio

  if (audioTracks.some((t) => /^(?:spa|es|es-419|lat)/i.test(String(t)) || /espa|latino/i.test(String(t)))) {
    score += 7;
  }

  return Math.max(0, Math.min(100, score));
}

export async function probeVideo({
  targetName,
  sourceUrl,
  mediaUrl,
  headers = {},
  captureDir,
  geminiKey = process.env.GEMINI_API_KEY || "",
}) {
  fs.mkdirSync(captureDir, { recursive: true });
  const started = Date.now();
  let httpStatus = 0;
  let latencyMs = 0;
  try {
    const res = await fetch(mediaUrl, {
      method: "GET",
      headers: { Range: "bytes=0-1023", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    httpStatus = res.status;
    latencyMs = Date.now() - started;
    await res.body?.cancel().catch(() => {});
    if (!res.ok && res.status !== 206) {
      return {
        targetName,
        category: "anime",
        sourceUrl,
        mediaUrl,
        httpStatus,
        latencyMs,
        verdict: httpStatus === 403 ? "Bloqueado (HTTP 403 / anti-bot)" : `No disponible (HTTP ${httpStatus})`,
        totalScore: 0,
      };
    }
  } catch (e) {
    return {
      targetName,
      category: "anime",
      sourceUrl,
      mediaUrl,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      verdict: `Error de conexión: ${e.message}`,
      totalScore: 0,
    };
  }

  // 1. ffprobe PRIMERO (gratis, instantáneo, resolución + bitrate real + detección de fake 4K)
  let tech;
  try {
    tech = await inspectWithFfprobe(mediaUrl, headers);
  } catch (e) {
    return {
      targetName,
      category: "anime",
      sourceUrl,
      mediaUrl,
      httpStatus,
      latencyMs,
      verdict: `ffprobe falló: ${e.message?.slice(0, 120)}`,
      totalScore: 10,
    };
  }

  // Si la resolución es menor a 480p, ni gastamos capturas ni Gemini Vision.
  if (tech.height > 0 && tech.height < 480) {
    return {
      targetName,
      category: "anime",
      sourceUrl,
      mediaUrl,
      httpStatus,
      latencyMs,
      ...tech,
      apparentQuality: tech.techLabel,
      verdict: `Descartado por baja resolución (${tech.techLabel})`,
      totalScore: computeProbeScore({ ok: true, latencyMs, height: tech.height, bitrateKbps: tech.bitrateKbps }),
    };
  }

  // 2. Tres capturas para verificar marcas de agua (inicio, mitad y tramo avanzado)
  const slug = targetName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28);
  const stamp = Date.now();
  const [earlySec, midSec, lateSec] = planCaptureOffsets(tech.duration);
  const f1 = path.join(captureDir, `${slug}-${stamp}-early.jpg`);
  const f2 = path.join(captureDir, `${slug}-${stamp}-mid.jpg`);
  const f3 = path.join(captureDir, `${slug}-${stamp}-late.jpg`);
  const screenshots = [];
  if (await captureFrame(mediaUrl, earlySec, f1, headers).catch(() => false)) screenshots.push(f1);
  if (await captureFrame(mediaUrl, midSec, f2, headers).catch(() => false)) screenshots.push(f2);
  if (await captureFrame(mediaUrl, lateSec, f3, headers).catch(() => false)) screenshots.push(f3);

  // 3. Gemini Vision ÚNICAMENTE para marcas de agua / logos superpuestos
  let vision = null;
  if (screenshots.length && geminiKey) {
    vision = await askGeminiWatermark({
      apiKey: geminiKey,
      prompt: `Solo revisa si hay MARCAS DE AGUA o LOGOS de páginas pirata en estas ${screenshots.length} capturas de anime (${earlySec}s, ${midSec}s y ${lateSec}s).
NO evalúes resolución ni calidad de imagen.
Responde en JSON:
- hasWatermark: true si hay algún logo/URL/marca de página web en alguna esquina o centro.
- watermarkBehavior: exactamente una de "sin marca de agua", "solo al inicio (desaparece)" o "persistente en esquina/centro".
- watermarkDetail: frase corta en español indicando qué viste y dónde (o "Limpio, sin marcas de agua").`,
      images: screenshots.map((file) => ({ file, mimeType: "image/jpeg" })),
    });
  }

  const hasWatermark = vision ? Boolean(vision.hasWatermark) : false;
  const watermarkBehavior = vision?.watermarkBehavior || (screenshots.length ? "sin revisar" : "sin captura");
  const watermarkDetail = vision?.watermarkDetail || (screenshots.length ? "Capturas guardadas" : "Sin captura HLS/video");
  const totalScore = computeProbeScore({
    ok: true,
    latencyMs,
    height: tech.height,
    bitrateKbps: tech.bitrateKbps,
    isUpscaledFake: tech.isUpscaledFake,
    hasWatermark,
    watermarkBehavior,
    audioTracks: tech.audioTracks,
  });

  const visualScore = !vision ? 0 : !hasWatermark ? 10 : watermarkBehavior.includes("inicio") ? 7 : 4;
  return {
    targetName,
    category: "anime",
    sourceUrl,
    mediaUrl,
    headers,
    httpStatus,
    latencyMs,
    width: tech.width,
    height: tech.height,
    bitrateKbps: tech.bitrateKbps,
    fps: tech.fps,
    isUpscaledFake: tech.isUpscaledFake,
    resolutionLabel: tech.resolutionLabel,
    videoCodec: tech.videoCodec,
    audioCodec: tech.audioCodec,
    audioTracks: tech.audioTracks || [],
    hasWatermark,
    watermarkBehavior,
    watermarkDetail,
    apparentQuality: tech.techLabel,
    visualScore,
    verdict: `${tech.techLabel} · ${watermarkDetail}`,
    totalScore,
    screenshots: screenshots.map((s) => path.basename(s)),
  };
}

export async function probeMangaImage({
  targetName,
  sourceUrl,
  imageUrl,
  headers = {},
  captureDir,
  geminiKey = process.env.GEMINI_API_KEY || "",
}) {
  fs.mkdirSync(captureDir, { recursive: true });
  const started = Date.now();
  let res;
  try {
    res = await fetch(imageUrl, { headers, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    return {
      targetName,
      category: "manga",
      sourceUrl,
      mediaUrl: imageUrl,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      verdict: `Error descargando página: ${e.message}`,
      totalScore: 0,
    };
  }
  const latencyMs = Date.now() - started;
  if (!res.ok) {
    return {
      targetName,
      category: "manga",
      sourceUrl,
      mediaUrl: imageUrl,
      httpStatus: res.status,
      latencyMs,
      verdict: `Página bloqueada o caída (HTTP ${res.status})`,
      totalScore: 0,
    };
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get("content-type") || "image/jpeg";
  const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
  const slug = targetName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28);
  const file = path.join(captureDir, `${slug}-${Date.now()}.${ext}`);
  fs.writeFileSync(file, buf);

  let width = 0;
  let height = 0;
  try {
    const { stdout } = await execFileAsync("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_streams", file], { timeout: 10_000 });
    const s = JSON.parse(stdout).streams?.[0] || {};
    width = Number(s.width || 0);
    height = Number(s.height || 0);
  } catch {
    // continuar
  }

  const dimCheck = validateMangaImageDimensions({ byteLength: buf.length, width, height });
  if (!dimCheck.valid) {
    fs.rmSync(file, { force: true });
    return {
      targetName,
      category: "manga",
      sourceUrl,
      mediaUrl: imageUrl,
      headers,
      httpStatus: res.status,
      latencyMs,
      width,
      height,
      bitrateKbps: Math.round(buf.length / 1024),
      apparentQuality: `${width}x${height} (${Math.round(buf.length / 1024)} KB)`,
      verdict: dimCheck.reason,
      totalScore: 0,
      screenshots: [],
    };
  }

  const vision = geminiKey
    ? await askGeminiWatermark({
        apiKey: geminiKey,
        prompt: "Revisa esta página de manga ÚNICAMENTE para detectar si tiene marcas de agua o banners de sitios agregadores superpuestos. Responde JSON: hasWatermark (bool), watermarkBehavior ('sin marca de agua' o 'marca o banner detectado'), watermarkDetail (1 frase corta en español).",
        images: [{ file, mimeType: ct.split(";")[0] }],
      })
    : null;

  const hasWatermark = vision ? Boolean(vision.hasWatermark) : false;
  const watermarkBehavior = vision?.watermarkBehavior || (vision ? "sin marca de agua" : "sin revisar");
  const watermarkDetail = vision?.watermarkDetail || `${width}x${height} (${Math.round(buf.length / 1024)} KB)`;
  const totalScore = computeProbeScore({
    ok: true,
    latencyMs,
    height: width >= 900 || height >= 1300 ? 1080 : 720,
    bitrateKbps: 1500,
    hasWatermark,
    watermarkBehavior,
  });

  return {
    targetName,
    category: "manga",
    sourceUrl,
    mediaUrl: imageUrl,
    headers,
    httpStatus: res.status,
    latencyMs,
    width,
    height,
    bitrateKbps: Math.round(buf.length / 1024),
    fps: 0,
    isUpscaledFake: false,
    resolutionLabel: width && height ? `${width}x${height}` : "Imagen",
    videoCodec: ext,
    audioCodec: "",
    hasWatermark,
    watermarkBehavior,
    watermarkDetail,
    apparentQuality: `${width}x${height} (${Math.round(buf.length / 1024)} KB)`,
    visualScore: !vision ? 0 : hasWatermark ? 5 : 10,
    verdict: `${width}x${height} · ${watermarkDetail}`,
    totalScore,
    screenshots: [path.basename(file)],
  };
}
