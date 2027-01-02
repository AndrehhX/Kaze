#!/usr/bin/env node
/**
 * Genera mini-clips MP4 H.264 720p (15 s, faststart) para el Top 6 del Hero en portada.
 * Se ejecuta en GitHub Actions (nunca en la VM de producción) y reutiliza clips vigentes
 * ya publicados en producción para evitar descargas o recodificaciones innecesarias.
 */

import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const ANILIST_ENDPOINT = "https://graphql.anilist.co";
const DEFAULT_MANIFEST_URL = "https://orunei.sbs/hero-clips/manifest.json";
const DEFAULT_SESSION_API = "https://www.orunei.sbs/api/playback/session";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MAX_SLIDES = 6;
const CLIP_SECONDS = 15;
const STREAM_CLIP_SECONDS = 14;
const CLEAN_PROVIDER_RE = /MegaPlay|Reanime|AniFlow|Anixo|AniDap|MegaVid|GogoAnime/i;
const HARDSUB_PROVIDER_RE = /AnimeAV1|JKanime|MonosChinos|AnimeFLV|Latanime/i;

const HERO_QUERY = /* GraphQL */ `
  query HeroClips($season: MediaSeason, $year: Int) {
    trending: Page(perPage: 14) {
      media(sort: TRENDING_DESC, type: ANIME, isAdult: false) {
        id
        title { romaji english userPreferred }
        bannerImage
        trailer { id site }
      }
    }
    season: Page(perPage: 14) {
      media(season: $season, seasonYear: $year, sort: POPULARITY_DESC, type: ANIME, isAdult: false) {
        id
        title { romaji english userPreferred }
        bannerImage
        trailer { id site }
      }
    }
  }
`;

export function currentSeason(d = new Date()) {
  const month = d.getMonth() + 1;
  const season = month >= 3 && month <= 5 ? "SPRING" : month >= 6 && month <= 8 ? "SUMMER" : month >= 9 && month <= 11 ? "FALL" : "WINTER";
  return { season, year: d.getFullYear() };
}

export function normalizeHeroFranchise(title) {
  return String(title ?? "")
    .toLowerCase()
    .replace(/\b(?:season|temporada|part|parte|cour)\s*\d+\b/gi, "")
    .replace(/\b\d+(?:st|nd|rd|th)\s*season\b/gi, "")
    .replace(/第\d+期/g, "")
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/gi, " ")
    .trim();
}

export function selectTopHeroMedia(trending = [], seasonList = [], limit = MAX_SLIDES) {
  const seen = new Set();
  const seenFranchise = new Set();
  const out = [];
  for (const media of [...trending, ...seasonList]) {
    if (!media?.id || !media.bannerImage || seen.has(media.id)) continue;
    const base = normalizeHeroFranchise(media.title?.english || media.title?.romaji || media.title?.userPreferred);
    if (base && seenFranchise.has(base)) continue;
    seen.add(media.id);
    if (base) seenFranchise.add(base);
    out.push(media);
    if (out.length >= limit) break;
  }
  return out;
}

export function chooseClipWindow(durationSeconds) {
  const d = Number(durationSeconds);
  if (!Number.isFinite(d) || d <= 0) return { start: 8, duration: CLIP_SECONDS };
  if (d <= CLIP_SECONDS + 2) return { start: Math.min(2, Math.max(0, d - 6)), duration: Math.max(4, Math.floor(d - 2)) };
  const start = d >= 35 ? 10 : d >= 24 ? 6 : 3;
  return { start, duration: Math.min(CLIP_SECONDS, Math.max(6, Math.floor(d - start))) };
}

export function isCleanHeroStreamSource(grant) {
  const src = grant?.asset?.src;
  const server = String(grant?.serverName ?? "");
  if (typeof src !== "string" || !/^https:\/\//i.test(src)) return false;
  if (HARDSUB_PROVIDER_RE.test(server)) return false;
  return CLEAN_PROVIDER_RE.test(server);
}

export function pickHlsSegments(variantText, baseUrl, offsetSeconds, minClipSeconds = STREAM_CLIP_SECONDS + 4) {
  if (!variantText || /#EXT-X-(?:KEY|MAP):/i.test(variantText)) return null;
  const lines = variantText.split(/\r?\n/);
  const items = [];
  let nextDur = 6;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      nextDur = Number.parseFloat(line.slice(8)) || 6;
      continue;
    }
    if (line.startsWith("#")) continue;
    try {
      items.push({ url: new URL(line, baseUrl).href, duration: nextDur });
    } catch {}
    nextDur = 6;
  }
  if (!items.length) return null;

  let elapsed = 0;
  const picked = [];
  let collected = 0;
  for (const seg of items) {
    elapsed += seg.duration;
    if (elapsed <= offsetSeconds) continue;
    picked.push(seg.url);
    collected += seg.duration;
    if (collected >= minClipSeconds) break;
  }
  if (!picked.length) {
    const fallbackStart = Math.max(0, Math.min(items.length - 1, Math.floor(items.length * 0.25)));
    return items.slice(fallbackStart, fallbackStart + 3).map((s) => s.url);
  }
  return picked;
}

export function chooseStreamOffset(grant) {
  const markers = Array.isArray(grant?.asset?.markers) ? grant.asset.markers : [];
  const intro = markers.find((m) => m?.kind === "intro" && Number.isFinite(Number(m.end)) && Number(m.end) > 15);
  return intro ? Math.round(Number(intro.end)) + 12 : 140;
}

async function fetchHeroItems() {
  const { season, year } = currentSeason();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: HERO_QUERY, variables: { season, year } }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const json = await res.json();
      const trending = json?.data?.trending?.media ?? [];
      const seasonList = json?.data?.season?.media ?? [];
      return selectTopHeroMedia(trending, seasonList, MAX_SLIDES);
    }
    if (res.status !== 429 && res.status < 500) {
      throw new Error(`AniList HTTP ${res.status}`);
    }
    await new Promise((r) => setTimeout(r, attempt * 15000));
  }
  throw new Error("AniList no respondió tras reintentos");
}

async function fetchExistingManifest(manifestUrl) {
  try {
    const res = await fetch(manifestUrl, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const json = await res.json();
    return json && typeof json === "object" ? json : null;
  } catch {
    return null;
  }
}

async function tryReuseExistingClip(originBase, entry, outFile) {
  if (!entry?.src) return false;
  try {
    const url = new URL(entry.src, originBase).href;
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 60_000 || buf.byteLength > 8_000_000) return false;
    await fs.writeFile(outFile, buf);
    return buf;
  } catch {
    return false;
  }
}

async function probeDurationSeconds(filePath) {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath],
      { timeout: 15000 },
    );
    return Number.parseFloat(stdout.trim()) || 0;
  } catch {
    return 0;
  }
}

async function encodeClipSlice(inputUrl, start, duration, outFile, extraArgs = []) {
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      ...extraArgs,
      "-ss",
      String(start),
      "-t",
      String(duration),
      "-i",
      inputUrl,
      "-vf",
      "scale='min(1280,iw)':-2:flags=lanczos",
      "-c:v",
      "libx264",
      "-profile:v",
      "main",
      "-level",
      "4.0",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "25",
      "-preset",
      "veryfast",
      "-g",
      "48",
      "-c:a",
      "aac",
      "-b:a",
      "64k",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      outFile,
    ],
    { timeout: 90000 },
  );
  return fs.readFile(outFile);
}

async function fetchTextWithUA(url, timeoutMs = 15000) {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "*/*" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function resolveHlsVariantUrl(masterUrl) {
  const masterText = await fetchTextWithUA(masterUrl);
  if (!masterText.trimStart().startsWith("#EXTM3U")) throw new Error("master HLS invalido");
  const lines = masterText.split(/\r?\n/);
  let bestUrl = null;
  let bestHeight = 0;
  let pendingHeight = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-STREAM-INF")) {
      const m = line.match(/RESOLUTION=\d+x(\d+)/i);
      pendingHeight = m ? Number.parseInt(m[1], 10) : 0;
      continue;
    }
    if (line.startsWith("#")) continue;
    const abs = new URL(line, masterUrl).href;
    if (!bestUrl || (pendingHeight <= 1080 && pendingHeight > bestHeight)) {
      bestUrl = abs;
      bestHeight = pendingHeight;
    }
    pendingHeight = 0;
  }
  return bestUrl;
}

async function downloadSlicedTs(masterUrl, offsetSec, outTsPath) {
  const variantUrl = await resolveHlsVariantUrl(masterUrl);
  if (!variantUrl) return false;
  const variantText = await fetchTextWithUA(variantUrl);
  const segUrls = pickHlsSegments(variantText, variantUrl, offsetSec);
  if (!segUrls?.length) return false;
  const chunks = await Promise.all(
    segUrls.map(async (u) => {
      const res = await fetch(u, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`seg HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    }),
  );
  await fs.writeFile(outTsPath, Buffer.concat(chunks));
  return true;
}

let cachedResolverModule = null;
async function resolveLocallyViaBundle(anilistId) {
  const bundlePath = process.env.HERO_RESOLVER_BUNDLE;
  if (!bundlePath) return null;
  if (!cachedResolverModule) {
    const { createRequire } = await import("node:module");
    const req = createRequire(import.meta.url);
    cachedResolverModule = req(path.resolve(bundlePath));
  }
  return cachedResolverModule.resolvePlayableStream({
    anilistId,
    episodeNumber: 1,
    preferredAudio: "sub",
    preferredServer: "fast",
  });
}

async function buildClipFromPlaybackSession(anilistId, tmpDir, outFile) {
  const apiBase = process.env.HERO_SESSION_API || DEFAULT_SESSION_API;
  let grant = null;
  try {
    const res = await fetch(
      `${apiBase}?seriesId=${anilistId}&episodeId=1&preferredAudio=sub&preferredServer=fast`,
      { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(20000) },
    );
    if (res.ok) {
      const json = await res.json();
      grant = json?.grant ?? null;
    } else {
      console.warn(`[hero-clips] ${anilistId}: session HTTP ${res.status}, usando resolver directo...`);
    }
  } catch (err) {
    console.warn(`[hero-clips] ${anilistId}: session error (${err?.message || err}), usando resolver directo...`);
  }

  if (!grant) {
    grant = await resolveLocallyViaBundle(anilistId).catch(() => null);
  }
  if (!isCleanHeroStreamSource(grant)) return null;

  const offset = chooseStreamOffset(grant);
  const tsPath = path.join(tmpDir, `${anilistId}.ts`);
  try {
    const sliced = await downloadSlicedTs(grant.asset.src, offset, tsPath).catch(() => false);
    if (sliced) {
      return await encodeClipSlice(tsPath, 1, STREAM_CLIP_SECONDS, outFile);
    }
    return await encodeClipSlice(grant.asset.src, offset, STREAM_CLIP_SECONDS, outFile, [
      "-allowed_extensions",
      "ALL",
      "-protocol_whitelist",
      "file,http,https,tcp,tls,crypto",
    ]);
  } finally {
    await fs.rm(tsPath, { force: true }).catch(() => {});
  }
}

async function buildClipFromTrailer(trailerId, tmpDir, outFile) {
  const rawBase = path.join(tmpDir, `${trailerId}`);
  const ytUrl = `https://www.youtube.com/watch?v=${trailerId}`;
  await execFileAsync(
    "yt-dlp",
    [
      "--no-playlist",
      "--no-warnings",
      "--js-runtimes",
      "node",
      "-f",
      "best[height<=720][ext=mp4]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720]/b",
      "--merge-output-format",
      "mp4",
      "--max-filesize",
      "35M",
      "-o",
      `${rawBase}.%(ext)s`,
      ytUrl,
    ],
    { timeout: 90000 },
  );

  const files = await fs.readdir(tmpDir);
  const downloaded = files.find((f) => f.startsWith(`${trailerId}.`) && !f.endsWith(".part"));
  if (!downloaded) throw new Error("yt-dlp no generó archivo MP4");
  const rawPath = path.join(tmpDir, downloaded);

  const totalSec = await probeDurationSeconds(rawPath);
  const { start, duration } = chooseClipWindow(totalSec);
  try {
    return await encodeClipSlice(rawPath, start, duration, outFile);
  } finally {
    await fs.rm(rawPath, { force: true }).catch(() => {});
  }
}

async function main() {
  const outIdx = process.argv.indexOf("--out");
  const outDir = path.resolve(outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : "dist/hero-clips");
  const manifestUrl = process.env.HERO_MANIFEST_URL || DEFAULT_MANIFEST_URL;
  const originBase = new URL(manifestUrl).origin;

  await fs.mkdir(outDir, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(outDir, ".tmp-"));

  try {
    const [items, existing] = await Promise.all([
      fetchHeroItems(),
      fetchExistingManifest(manifestUrl),
    ]);
    const manifest = { generatedAt: new Date().toISOString(), clips: {} };

    for (const item of items) {
      const trailerId = item.trailer?.site === "youtube" && /^[\w-]{6,20}$/.test(item.trailer.id ?? "") ? item.trailer.id : null;
      const title = item.title?.english || item.title?.romaji || `#${item.id}`;
      const sourceKey = trailerId ? `yt:${trailerId}` : `ep:${item.id}`;

      const fileName = `${item.id}.mp4`;
      const outFile = path.join(outDir, fileName);
      const prevEntry = existing?.clips?.[String(item.id)];
      let buffer = false;

      if (prevEntry && (prevEntry.sourceKey === sourceKey || (trailerId && prevEntry.trailerId === trailerId))) {
        buffer = await tryReuseExistingClip(originBase, prevEntry, outFile);
        if (buffer) console.log(`[hero-clips] ${item.id} (${title}): clip reutilizado (${(buffer.byteLength / 1048576).toFixed(2)} MB)`);
      }

      if (!buffer) {
        try {
          buffer = await buildClipFromPlaybackSession(item.id, tmpDir, outFile);
          if (buffer) console.log(`[hero-clips] ${item.id} (${title}): clip recortado de stream limpio (${(buffer.byteLength / 1048576).toFixed(2)} MB)`);
        } catch (err) {
          console.warn(`[hero-clips] ${item.id} (${title}): fallback stream fallo (${err?.message || err})`);
          await fs.rm(outFile, { force: true }).catch(() => {});
        }
      }

      if (!buffer && trailerId) {
        try {
          buffer = await buildClipFromTrailer(trailerId, tmpDir, outFile);
          console.log(`[hero-clips] ${item.id} (${title}): clip generado de trailer (${(buffer.byteLength / 1048576).toFixed(2)} MB)`);
        } catch (err) {
          console.warn(`[hero-clips] ${item.id} (${title}): omitido (${err?.stderr?.split(/\r?\n/).find((l) => /ERROR:/i.test(l)) || err?.message || err})`);
          await fs.rm(outFile, { force: true }).catch(() => {});
          continue;
        }
      }

      if (!buffer) {
        console.log(`[hero-clips] ${item.id} (${title}): sin fuente limpia disponible`);
        continue;
      }

      const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 10);
      manifest.clips[String(item.id)] = {
        src: `/hero-clips/${fileName}?v=${hash}`,
        sourceKey,
        ...(trailerId ? { trailerId } : {}),
      };
    }

    await fs.writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    console.log(`[hero-clips] manifest listo con ${Object.keys(manifest.clips).length} clip(s)`);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("build-hero-clips.mjs")) {
  main().catch((err) => {
    console.error("[hero-clips] error fatal:", err);
    process.exit(1);
  });
}
