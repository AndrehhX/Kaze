import type { MediaAsset } from "./types";
import { isAuthorizedCdnUrl } from "./stream-policy";
import { readCompatibleMp4Tracks, readCompatibleTsTracks, type CompatibleTracks } from "./stream-codecs";

const PROBE_TIMEOUT_MS = 3_500;
const MAX_PLAYLIST_DEPTH = 2;
const DEFAULT_PROXY_URL = "https://orunei-stream.thealex230820.workers.dev/api/stream/proxy";

function isPublicHttpsUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  if (
    host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
    host === "::1" || host === "0.0.0.0" || host.startsWith("10.") || host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) || host.startsWith("169.254.")
  ) return false;
  return true;
}

function configuredProxyOrigin(): string | null {
  try {
    return new URL(process.env.NEXT_PUBLIC_STREAM_PROXY_URL || DEFAULT_PROXY_URL).origin;
  } catch {
    return null;
  }
}

function isSafeProbeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const proxiedTarget = url.searchParams.get("url");
    if (!proxiedTarget) return isAuthorizedCdnUrl(url.toString());
    return url.origin === configuredProxyOrigin() && isPublicHttpsUrl(url) && isAuthorizedCdnUrl(proxiedTarget);
  } catch {
    return false;
  }
}

async function fetchSafe(url: string, init: RequestInit): Promise<{ response: Response; url: string } | null> {
  let current = url;
  for (let redirect = 0; redirect <= 3; redirect++) {
    if (!isSafeProbeUrl(current)) return null;
    try {
      const response = await fetch(current, { ...init, redirect: "manual" });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location || redirect === 3) return null;
        current = new URL(location, current).toString();
        continue;
      }
      return { response, url: current };
    } catch {
      return null;
    }
  }
  return null;
}

function isPlaylistUrl(value: string): boolean {
  return /\.m3u8(?:$|[?#])/i.test(value) || /\/m3u8\//i.test(value);
}

async function probeByteRange(url: string): Promise<boolean> {
  try {
    const result = await fetchSafe(url, {
      headers: { Range: "bytes=0-0" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!result) return false;
    const { response } = result;
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const validStatus = response.ok || response.status === 206;
    const looksLikeErrorPage = contentType.includes("text/html") || contentType.includes("application/json");
    await response.body?.cancel().catch(() => {});
    return validStatus && !looksLikeErrorPage;
  } catch {
    return false;
  }
}

async function probePlaylist(url: string, depth = 0): Promise<boolean> {
  if (depth > MAX_PLAYLIST_DEPTH) return false;
  try {
    const result = await fetchSafe(url, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!result) return false;
    const { response } = result;
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return false;
    }

    const text = await response.text();
    if (!text.trimStart().startsWith("#EXTM3U")) return false;
    const firstResource = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#"));
    if (!firstResource) return false;

    const resourceUrl = new URL(firstResource, response.url || result.url).toString();
    return isPlaylistUrl(resourceUrl)
      ? probePlaylist(resourceUrl, depth + 1)
      : probeByteRange(resourceUrl);
  } catch {
    return false;
  }
}

/**
 * Comprueba únicamente que el recurso de playback responde; los MP4 se consultan
 * con Range de un byte y los HLS con el manifiesto y el primer segmento.
 */
export function isStreamAvailable(asset: Pick<MediaAsset, "kind" | "src">): Promise<boolean> {
  if (!asset.src) return Promise.resolve(false);
  return asset.kind === "hls" ? probePlaylist(asset.src) : probeByteRange(asset.src);
}

const RANGE_WINDOW = 32 * 1024;
const MAX_PLAYLIST_BYTES = 1024 * 1024;
const MAX_CODEC_REQUESTS = 24;

function codecProbe() {
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  let remaining = MAX_CODEC_REQUESTS;
  return (url: string, range?: string) => {
    if (signal.aborted || remaining-- <= 0) return Promise.resolve(null);
    return fetchSafe(url, { signal, cache: "no-store", headers: range ? { Range: range } : undefined });
  };
}

type Probe = ReturnType<typeof codecProbe>;
type Asset = Pick<MediaAsset, "kind" | "src">;
type TrackRequirement = "both" | "video" | "audio";

async function readPrefix(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let offset = 0;
  try {
    while (offset < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, limit - offset);
      chunks.push(Buffer.from(part));
      offset += part.length;
    }
    return Buffer.concat(chunks, offset);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function fetchBytes(probe: Probe, url: string, start: number, length: number): Promise<Buffer | null> {
  const found = await probe(url, `bytes=${start}-${start + length - 1}`);
  if (!found) return null;
  const { response } = found;
  const rangeStart = /^bytes (\d+)-\d+\/\d+$/i.exec(response.headers.get("content-range") ?? "")?.[1];
  const correctRange = response.status === 206 && rangeStart !== undefined && Number(rangeStart) === start;
  if (!correctRange && !(response.status === 200 && start === 0)) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  return readPrefix(response, length);
}

function readMp4(probe: Probe, url: string, start = 0, end = Infinity) {
  let windowStart = -1;
  let window: Buffer = Buffer.alloc(0);
  const read = async (offset: number, length: number) => {
    if (offset + length > end) return null;
    const relative = offset - windowStart;
    if (relative < 0 || relative + length > window.length) {
      const bytes = await fetchBytes(probe, url, offset, Math.min(end - offset, RANGE_WINDOW));
      if (!bytes || bytes.length < length) return null;
      window = bytes;
      windowStart = offset;
      return window.subarray(0, length);
    }
    return window.subarray(relative, relative + length);
  };
  return readCompatibleMp4Tracks(read, start, end);
}

function tracksMatch(tracks: CompatibleTracks | null, requirement: TrackRequirement): boolean {
  if (!tracks) return false;
  if (requirement === "audio") return tracks.audio && !tracks.video;
  return tracks.video && (requirement === "video" || tracks.audio);
}

function hlsAttributes(line: string): Record<string, string> {
  return Object.fromEntries(
    [...line.matchAll(/(?:^|,)([\w-]+)=(?:"([^"]*)"|([^,]*))/g)]
      .map(([, key, quoted, unquoted]) => [key, quoted ?? unquoted]),
  );
}

function byteRange(range?: string, previousEnd?: number): { start: number; end: number } | null {
  if (!range) return { start: 0, end: Infinity };
  const match = /^(\d+)(?:@(\d+))?$/.exec(range);
  if (!match) return null;
  const start = match[2] === undefined ? previousEnd : Number(match[2]);
  const length = Number(match[1]);
  return start !== undefined && length > 0 && Number.isSafeInteger(start + length) ? { start, end: start + length } : null;
}

async function probeHlsMedia(
  probe: Probe, lines: string[], url: string, requirement: TrackRequirement,
): Promise<boolean> {
  let map: Record<string, string> | undefined;
  let segmentRange: string | undefined;
  let previousSegment: { url: string; end: number } | undefined;
  let needsProbe = true;
  let checked = false;
  for (const line of lines) {
    if (line.startsWith("#EXT-X-KEY:") && hlsAttributes(line.slice(11)).METHOD !== "NONE") return false;
    if (line.startsWith("#EXT-X-MAP:")) {
      map = hlsAttributes(line.slice(11));
      needsProbe = true;
    }
    if (line === "#EXT-X-DISCONTINUITY") needsProbe = true;
    if (line.startsWith("#EXT-X-BYTERANGE:")) segmentRange = line.slice(17);
    if (line.startsWith("#")) continue;
    const segment = new URL(line, url).href;
    const range = byteRange(segmentRange, previousSegment?.url === segment ? previousSegment.end : undefined);
    previousSegment = segmentRange && range ? { url: segment, end: range.end } : undefined;
    segmentRange = undefined;
    if (!needsProbe) continue;
    if (!range) return false;

    if (map) {
      const init = byteRange(map.BYTERANGE);
      if (!map.URI || !init) return false;
      const tracks = await readMp4(probe, new URL(map.URI, url).href, init.start, init.end);
      if (!tracksMatch(tracks, requirement) || !(await fetchBytes(probe, segment, range.start, 1))?.length) return false;
    } else {
      const prefix = await fetchBytes(probe, segment, range.start, Math.min(range.end - range.start, RANGE_WINDOW));
      if (!prefix || !tracksMatch(readCompatibleTsTracks(prefix), requirement)) return false;
    }
    checked = true;
    needsProbe = false;
  }
  return checked;
}

async function probeH264Playlist(probe: Probe, url: string, requirement: TrackRequirement, depth = 0): Promise<boolean> {
  if (depth > MAX_PLAYLIST_DEPTH) return false;
  const result = await probe(url);
  if (!result) return false;
  if (!result.response.ok) {
    await result.response.body?.cancel().catch(() => {});
    return false;
  }
  const prefix = await readPrefix(result.response, MAX_PLAYLIST_BYTES + 1);
  if (prefix.length > MAX_PLAYLIST_BYTES) return false;
  const lines = prefix.toString("utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines[0] !== "#EXTM3U") return false;
  const base = result.response.url || result.url;
  const variants = lines.flatMap((line, index) => line.startsWith("#EXT-X-STREAM-INF:")
    ? [{ attrs: hlsAttributes(line.slice(18)), uri: lines[index + 1] }]
    : []);
  if (!variants.length) return probeHlsMedia(probe, lines, base, requirement);

  const audio = lines.filter((line) => line.startsWith("#EXT-X-MEDIA:"))
    .map((line) => hlsAttributes(line.slice(13))).filter((attrs) => attrs.TYPE === "AUDIO");
  const renditions = new Map<string, TrackRequirement>();
  for (const { attrs, uri } of variants) {
    // Se conserva el máster entero, así que cada variante seleccionable debe ser compatible.
    if (!uri || uri.startsWith("#")) return false;
    const codecs = attrs.CODECS?.split(",").map((codec) => codec.trim().toLowerCase());
    if (codecs?.some((codec) => !/^(?:avc[13](?:\.|$)|mp4a\.40\.(?:2|5|29)$|wvtt$|stpp(?:\.|$))/.test(codec))) return false;
    const group = attrs.AUDIO ? audio.filter((item) => item["GROUP-ID"] === attrs.AUDIO) : [];
    if (attrs.AUDIO && !group.length) return false;
    const child = new URL(uri, base).href;
    const childRequirement = requirement !== "audio" && group.length && group.every((item) => item.URI)
      ? "video" : requirement;
    const previous = renditions.get(child);
    if (previous && (previous === "audio") !== (childRequirement === "audio")) return false;
    if (previous !== "both") renditions.set(child, childRequirement);
    for (const item of group) {
      if (!item.URI) continue;
      const alternate = new URL(item.URI, base).href;
      if (renditions.has(alternate) && renditions.get(alternate) !== "audio") return false;
      renditions.set(alternate, "audio");
    }
  }
  if (renditions.size > 8) return false;
  const checks = await Promise.all([...renditions].map(([child, tracks]) => probeH264Playlist(probe, child, tracks, depth + 1)));
  return checks.every(Boolean);
}

const codecChecks = new Map<string, { result: Promise<boolean>; expires: number }>();

/** En modo H.264, comprueba las pistas reales antes de aceptar una fuente. */
export function isStreamCompatible(asset: Asset, codec?: "av1" | "h264"): Promise<boolean> {
  if (codec !== "h264") return isStreamAvailable(asset);
  if (!asset.src) return Promise.resolve(false);
  const key = `${asset.kind}:${asset.src}`;
  const cached = codecChecks.get(key);
  if (cached && cached.expires > Date.now()) return cached.result;
  const state = {
    expires: Date.now() + PROBE_TIMEOUT_MS,
    result: (async () => {
      const probe = codecProbe();
      return asset.kind === "hls"
        ? probeH264Playlist(probe, asset.src, "both")
        : tracksMatch(await readMp4(probe, asset.src), "both");
    })().catch(() => false),
  };
  codecChecks.set(key, state);
  void state.result.then((valid) => { state.expires = Date.now() + (valid ? 120_000 : 15_000); });
  if (codecChecks.size > 400) {
    const oldest = codecChecks.keys().next().value;
    if (oldest) codecChecks.delete(oldest);
  }
  return state.result;
}
