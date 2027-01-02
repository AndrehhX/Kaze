export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const PROXY_BASE = process.env.NEXT_PUBLIC_STREAM_PROXY_URL || 'https://orunei-stream.thealex230820.workers.dev/api/stream/proxy';
// Segunda cuenta de Cloudflare: reparte la cuota entre ambos Workers. El vídeo nunca
// pasa por la VM; solo el manifiesto y sus segmentos, servidos por Cloudflare.
const PROXY_BASE_SECONDARY = process.env.NEXT_PUBLIC_STREAM_PROXY_URL_2 || 'https://orunei-stream.orunei2.workers.dev/api/stream/proxy';

/** Orígenes de proxy válidos (uno o dos Workers). */
export function proxyOrigins(): string[] {
  return [...new Set([PROXY_BASE, PROXY_BASE_SECONDARY]
    .map((value) => {
      try {
        return new URL(value).origin;
      } catch {
        return null;
      }
    })
    .filter((value): value is string => Boolean(value)))];
}

/**
 * Reparte de forma estable entre los Workers configurados: cada manifiesto cae
 * entero en uno solo (sus segmentos también), así el HLS no se rompe.
 */
export function proxyBaseFor(targetUrl: string, bases: string[] = [PROXY_BASE, PROXY_BASE_SECONDARY].filter(Boolean)): string {
  if (bases.length < 2) return bases[0] ?? PROXY_BASE;
  let hash = 0;
  for (let i = 0; i < targetUrl.length; i++) hash = (hash * 31 + targetUrl.charCodeAt(i)) | 0;
  return bases[Math.abs(hash) % bases.length];
}

export type DirectMediaProvider = 'zilla-hls' | 'jkanime-hls' | 'anikoto-hls' | 'aniflow-hls' | 'animeheaven' | 'okru' | 'mp4upload' | 'yourupload';

export const DIRECT_PROVIDER_HOSTS: Record<DirectMediaProvider, string[]> = {
  'zilla-hls': ['zilla-networks.com'],
  'jkanime-hls': ['jkanime.net', 'jkdesa.com', 'ducvomes.com', 'playmudos.com', 'mcloud.to', 'vizcloud.online', 'rapid-cloud.co', 'bunnycdn.com', 'rabbitstream.net'],
  'anikoto-hls': ['megaplay.buzz', 'vidwish.live', 'vidtube.site'],
  'aniflow-hls': ['api.aniflow.cc'],
  animeheaven: ['animeheaven.me'],
  okru: ['ok.ru', 'okcdn.ru', 'odnoklassniki.ru'],
  mp4upload: ['mp4upload.com'],
  yourupload: ['yourupload.com'],
};

/** Pure routing helper; opt-in is server-side and empty by default. */
export function getClientMediaUrl(input: {
  provider: DirectMediaProvider;
  targetUrl: string;
  referer?: string;
  origin?: string;
}, enabledProviders = process.env.ORUNEI_DIRECT_MEDIA_PROVIDERS || ''): string {
  const enabled = new Set(enabledProviders.split(',').map((value) => value.trim().toLowerCase()).filter(Boolean));
  try {
    const target = new URL(input.targetUrl);
    const allowedHost = DIRECT_PROVIDER_HOSTS[input.provider].some((host) => target.hostname === host || target.hostname.endsWith(`.${host}`));
    if (enabled.has(input.provider) && allowedHost && target.protocol === 'https:') return input.targetUrl;
  } catch {
    // Keep malformed and non-HTTPS targets behind existing proxy policy.
  }
  return toClientProxyUrl(input.targetUrl, input.referer, input.origin);
}

/**
 * Genera la URL relativa para que el cliente acceda a través del proxy seguro de Next.js.
 */
export function toClientProxyUrl(
  targetUrl: string,
  referer = '',
  origin = '',
  extra?: { pk?: string; audio?: 'jpn' | 'eng' },
): string {
  const p = new URLSearchParams({ url: targetUrl });
  if (referer) p.set('referer', referer);
  if (origin) p.set('origin', origin);
  if (extra?.pk) p.set('pk', extra.pk);
  if (extra?.audio) p.set('audio', extra.audio);
  const isHlsManifest = /\.m3u8(?:$|[?#])/i.test(targetUrl) || /\/m3u8\//i.test(targetUrl);
  const base = proxyBaseFor(targetUrl);
  const basePath = isHlsManifest ? `${base}/stream.m3u8` : base;
  return `${basePath}?${p.toString()}`;
}

/** Endpoint ligero en el Worker para handshakes HTML/JSON bloqueados por IP de datacenter. */
export function toWorkerHandshakeUrl(targetUrl: string, referer?: string): string {
  const base = proxyBaseFor(targetUrl);
  const workerOrigin = new URL(base).origin;
  const p = new URLSearchParams({ url: targetUrl });
  if (referer) p.set('referer', referer);
  return `${workerOrigin}/api/anidap/fetch?${p.toString()}`;
}

const HANDSHAKE_WORKER_HOSTS = new Set([
  'aniembed.se',
  'pp.animex.one',
  'reanime.to',
  'flixcloud.cc',
  'anixo.buzz',
  'megaplay.buzz',
  'vidwish.live',
  'vidtube.site',
  'api.aniflow.cc',
]);

function canUseHandshakeWorker(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return HANDSHAKE_WORKER_HOSTS.has(host) || host.endsWith('.flixcloud.cc');
  } catch {
    return false;
  }
}

/**
 * Intenta primero un fetch directo al origen; si la IP del servidor recibe 403/429/5xx
 * o error de red, reintenta una vez vía Cloudflare Worker (`/api/anidap/fetch`).
 */
export async function fetchWithWorkerFallback(
  url: string,
  options?: { headers?: Record<string, string>; timeoutMs?: number; referer?: string },
): Promise<Response> {
  const timeoutMs = Math.max(1, options?.timeoutMs ?? 5000);
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, ...(options?.headers ?? {}) };
  let directResponse: Response | null = null;
  let directError: unknown = null;

  try {
    directResponse = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (directResponse.ok || directResponse.status === 404 || !canUseHandshakeWorker(url)) {
      return directResponse;
    }
    if (directResponse.status !== 403 && directResponse.status !== 429 && directResponse.status < 500) {
      return directResponse;
    }
  } catch (err) {
    directError = err;
    if (!canUseHandshakeWorker(url)) throw err;
  }

  try {
    return await fetch(toWorkerHandshakeUrl(url, options?.referer || headers.Referer), {
      signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
    });
  } catch {
    if (directResponse) return directResponse;
    throw directError;
  }
}

/**
 * Devuelve la URL directa si pertenece al proveedor esperado; si no, null.
 * Acepta tanto la URL directa como la URL envuelta por el proxy (`?url=`).
 */
export function mediaUrlForProvider(value: string, expectedHosts: string | string[]): string | null {
  try {
    const outer = new URL(value);
    const target = outer.searchParams.get('url') || value;
    const parsed = new URL(target);
    const hosts = Array.isArray(expectedHosts) ? expectedHosts : [expectedHosts];
    return hosts.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)) ? target : null;
  } catch {
    return null;
  }
}
