import { USER_AGENT } from './http';

/**
 * Extractor para YourUpload MP4 directo.
 */
export async function extractYourUpload(embedUrl: string, timeoutMs = 4000): Promise<string | null> {
  try {
    const res = await fetch(embedUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.yourupload.com/' },
      signal: AbortSignal.timeout(Math.max(1, Math.min(4000, timeoutMs))),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match =
      html.match(/property="og:video(?::secure_url)?"\s*content="([^"]+)"/i) ||
      html.match(/content="([^"]+)"\s*property="og:video"/i) ||
      html.match(/(?:file|source\s+src):\s*["'](https?:\/\/[^"']+(?:yourupload\.com|\.mp4)[^"']*)["']/i);
    const videoUrl = match?.[1];
    if (videoUrl && !videoUrl.includes('novideo.mp4')) {
      return videoUrl;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Extractor para MP4Upload directo (1080p nativo limpio sin marcas de agua).
 */
export async function extractMP4Upload(embedUrl: string, timeoutMs = 5000): Promise<string | null> {
  try {
    const res = await fetch(embedUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.mp4upload.com/' },
      signal: AbortSignal.timeout(Math.max(1, Math.min(5000, timeoutMs))),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match =
      html.match(/<(?:video|source)[^>]+src=["'](https?:\/\/[^"']+\.mp4(?:[?&#][^"']*)?)["']/i) ||
      html.match(/src\s*:\s*["'](https?:\/\/[^"']+\.mp4(?:[?&#][^"']*)?)["']/i) ||
      html.match(/["'](https?:\/\/[^"'\s<>]+\.mp4(?:[?&#][^"'\s<>]*)?)["']/i) ||
      html.match(/(https?:\/\/[a-zA-Z0-9.\-_:]*mp4upload\.com:[0-9]+\/d\/[a-zA-Z0-9_\-\/]+\.mp4)/i);
    const candidate = match?.[1]?.trim();
    if (!candidate) return null;
    // Never return non-video assets (e.g. m4.css?15) that only match ".mp4" in the hostname ".mp4upload.com"
    if (!new URL(candidate).pathname.toLowerCase().endsWith('.mp4')) return null;
    return candidate;
  } catch {
    // ignore
  }
  return null;
}

/**
 * Extractor para Ok.ru / Odnoklassniki (MP4 1080p y HLS de alta velocidad sin bloqueos).
 */
export async function extractOkRu(embedUrl: string, timeoutMs = 5000): Promise<string | null> {
  try {
    const res = await fetch(embedUrl, {
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://ok.ru/' },
      signal: AbortSignal.timeout(Math.max(1, Math.min(5000, timeoutMs))),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const dataOptions = html.match(/data-options="([^"]+)"/);
    if (!dataOptions) return null;
    const raw = dataOptions[1].replace(/&quot;/g, '"');
    const json = JSON.parse(raw);
    const meta =
      typeof json?.flashvars?.metadata === 'string'
        ? JSON.parse(json.flashvars.metadata)
        : json?.flashvars?.metadata;
    if (meta?.videos && Array.isArray(meta.videos) && meta.videos.length > 0) {
      const best =
        meta.videos.find((v: { name?: string; url?: string }) => v.name === 'full' || v.name === '1080') ||
        meta.videos[meta.videos.length - 1];
      if (best?.url) return best.url;
    }
    if (meta?.ondemandHls) return meta.ondemandHls;
  } catch {
    // ignore
  }
  return null;
}
