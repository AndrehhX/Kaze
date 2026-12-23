import type { MediaAsset } from "./types";
import { isAuthorizedCdnUrl } from "./stream-policy";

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

function configuredProxyOrigins(): string[] {
  const configured = [process.env.NEXT_PUBLIC_STREAM_PROXY_URL, process.env.NEXT_PUBLIC_STREAM_PROXY_URL_2]
    .filter((value): value is string => Boolean(value));
  const origins = (configured.length ? configured : [DEFAULT_PROXY_URL])
    .map((value) => {
      try {
        return new URL(value).origin;
      } catch {
        return null;
      }
    })
    .filter((value): value is string => Boolean(value));
  return [...new Set(origins)];
}

function isSafeProbeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const proxiedTarget = url.searchParams.get("url");
    if (!proxiedTarget) return isAuthorizedCdnUrl(url.toString());
    return configuredProxyOrigins().includes(url.origin) && isPublicHttpsUrl(url) && isAuthorizedCdnUrl(proxiedTarget);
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
