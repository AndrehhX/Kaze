import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { providerSubtitleLang } from '../../../subtitle-languages';
import { USER_AGENT, toClientProxyUrl, toWorkerHandshakeUrl } from '../http';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: AniDap (aniembed.se) — respaldo HLS de AniFlow.
 *
 * Se apoya en el mismo embed que usa la web de AniDap, pero resolviendo por
 * ID de AniList (sin buscar por título):
 *   https://aniembed.se/e/<anilistId>/<episodio>?lang=sub|dub
 * El HTML trae el slug interno y qué proveedores están disponibles para ese
 * audio. Para cada uno (Kite → Yuki → Zuna → Beep) se pide:
 *   https://pp.animex.one/rest/api/sources?id=<slug>&epNum=<ep>&type=sub|dub&providerId=<id>
 * y los tokens `v1.…` se convierten en manifiestos `master.txt` y pistas
 * `asset.txt` en 123movieshd.se, que exige Origin/Referer de aniembed.se.
 *
 * Solo sirve audio japonés (sub) y doblaje inglés; el doblaje español sigue
 * en sus proveedores de siempre.
 */

const ANIDAP_ORIGIN = 'https://aniembed.se';
const ANIDAP_API_BASE = 'https://pp.animex.one';
const ANIDAP_TIMEOUT_MS = 4500;
/** Tope total para todo el intento AniDap (embed + proveedores). */
const ANIDAP_TOTAL_BUDGET_MS = 6500;
const ANIDAP_CDN_HOSTS = ['sc.123movieshd.se', 'sv.123movieshd.se'];

const ANIDAP_TOKEN_RE = /^v1\.[A-Za-z0-9_-]+\.[0-9a-f]{64}$/;
const ANIDAP_PROVIDERS = ['kite', 'yuki', 'zuna', 'beep'] as const;
type AniDapProviderId = (typeof ANIDAP_PROVIDERS)[number];

const ANIDAP_DISPLAY_NAMES: Record<AniDapProviderId, string> = {
  kite: 'Kite',
  yuki: 'Yuki',
  zuna: 'Zuna',
  beep: 'Beep',
};

const CDN_HEADERS: Record<string, string> = {
  Origin: ANIDAP_ORIGIN,
  Referer: `${ANIDAP_ORIGIN}/`,
};

/** Interruptor de producción: apágalo con KAZE_ANIDAP_ENABLED=0 sin desplegar. */
export function anidapEnabled(): boolean {
  return process.env.KAZE_ANIDAP_ENABLED !== '0';
}

type AniDapSource = { url?: string; type?: string; quality?: string; label?: string };
type AniDapTrack = { url?: string; kind?: string; lang?: string; label?: string; default?: boolean };
type AniDapChapter = { title?: string; start?: number; end?: number };
type AniDapResponse = {
  sources?: AniDapSource[] | null;
  tracks?: AniDapTrack[] | null;
  thumbnails?: unknown;
  chapters?: AniDapChapter[] | null;
};

function timeoutFor(deadline: number): number | null {
  const left = deadline - Date.now();
  if (left <= 0) return null;
  return Math.max(1, Math.min(ANIDAP_TIMEOUT_MS, left));
}

async function fetchDirectText(
  url: string,
  deadline: number,
  headers: Record<string, string> = {},
  accept = '*/*',
): Promise<{ text: string | null; retryViaWorker: boolean }> {
  const timeout = timeoutFor(deadline);
  if (timeout === null) return { text: null, retryViaWorker: false };
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept, ...headers },
      signal: AbortSignal.timeout(timeout),
      redirect: 'follow',
    });
    if (res.ok) return { text: await res.text(), retryViaWorker: false };
    // Si una IP de datacenter recibe 403/429/5xx, el Worker de Cloudflare suele pasar limpio.
    return { text: null, retryViaWorker: res.status === 403 || res.status === 429 || res.status >= 500 };
  } catch {
    return { text: null, retryViaWorker: true };
  }
}

async function fetchText(
  url: string,
  deadline: number,
  headers: Record<string, string> = {},
  accept = '*/*',
  fallbackMode: 'handshake' | 'cdn' | 'none' = 'none',
  onTransientFailure?: () => void,
): Promise<string | null> {
  const direct = await fetchDirectText(url, deadline, headers, accept);
  if (direct.text !== null) return direct.text;
  if (!direct.retryViaWorker) return null;

  if (fallbackMode !== 'none') {
    const timeout = timeoutFor(deadline);
    if (timeout !== null) {
      const proxyUrl =
        fallbackMode === 'handshake'
          ? toWorkerHandshakeUrl(url)
          : toClientProxyUrl(url, `${ANIDAP_ORIGIN}/`, ANIDAP_ORIGIN);
      try {
        const res = await fetch(proxyUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: accept },
          signal: AbortSignal.timeout(timeout),
        });
        if (res.ok) return await res.text();
      } catch {
        // registrado abajo
      }
    }
  }
  onTransientFailure?.();
  return null;
}

/** Extrae slug y proveedores del payload SvelteKit (claves sin comillas) del embed. */
export function parseAniDapEmbed(html: string): { slug: string; subProviders: string[]; dubProviders: string[] } | null {
  const serversIndex = html.indexOf('servers:');
  if (serversIndex < 0) return null;
  const tail = html.slice(serversIndex);
  const providerIds = (key: string): string[] => {
    const list = tail.match(new RegExp(`${key}:\\[([^\\]]*)\\]`))?.[1] ?? '';
    return [...list.matchAll(/\bid:"([^"]+)"/g)].map((match) => match[1]);
  };
  const slug =
    html.match(/id:"([a-zA-Z0-9_-]+)",anilistId:/)?.[1] ??
    html.match(/\},id:"([a-zA-Z0-9_-]+)",/)?.[1];
  if (!slug) return null;
  return { slug, subProviders: providerIds('subProviders'), dubProviders: providerIds('dubProviders') };
}

/**
 * Convierte un token de playback (o una URL absoluta de 123movieshd.se) en la
 * URL real del manifiesto (`master`) o de la pista (`asset`).
 */
export function anidapAssetUrl(providerId: string, value: string, kind: 'master' | 'asset'): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:') return null;
      const host = url.hostname.toLowerCase();
      if (!ANIDAP_CDN_HOSTS.some((allowed) => host === allowed)) return null;
      return url.href;
    } catch {
      return null;
    }
  }
  if (!ANIDAP_TOKEN_RE.test(raw)) return null;
  const base = providerId === 'zuna' ? 'https://sv.123movieshd.se' : 'https://sc.123movieshd.se';
  return `${base}/uwu/${raw}/${kind}.txt`;
}

/** Código de 2 letras a partir de lo que trae la pista (`es`, `spanish (- espanol)`…). */
export function anidapSubtitleLang(value: string): string {
  return providerSubtitleLang(value);
}

const THUMBNAIL_TRACK_RE = /(?:storyboard|thumbnail|thumbs)/i;

/** Las miniaturas/storyboards nunca son subtítulos. */
function isThumbnailTrack(track: AniDapTrack): boolean {
  if (THUMBNAIL_TRACK_RE.test(`${track.kind ?? ''} ${track.label ?? ''}`)) return true;
  if (track.kind && !/caption|subtitle/i.test(track.kind)) return true;
  if (track.url) {
    try {
      const pathname = decodeURIComponent(new URL(track.url, 'https://provider.invalid').pathname);
      if (/(?:^|\/)(?:[^/]*[._-])?(?:thumbnails?|thumbs|storyboard)(?:[._-][^/]*)?\.vtt$/i.test(pathname)) return true;
    } catch {
      // URL no parseable: se decidirá al construir el asset
    }
  }
  return false;
}

function buildSubtitles(providerId: string, response: AniDapResponse): ResolvedStream['asset']['subtitles'] {
  const subtitles: ResolvedStream['asset']['subtitles'] = [];
  const seen = new Set<string>();
  // `response.thumbnails` se ignora a propósito: es la miniatura del timeline.
  for (const track of response.tracks ?? []) {
    if (!track.url || isThumbnailTrack(track)) continue;
    const assetUrl = anidapAssetUrl(providerId, track.url, 'asset');
    if (!assetUrl || seen.has(assetUrl)) continue;
    seen.add(assetUrl);
    subtitles.push({
      label: track.label || track.lang || 'Subtítulos',
      lang: anidapSubtitleLang(`${track.lang ?? ''} ${track.label ?? ''}`),
      src: toClientProxyUrl(assetUrl, `${ANIDAP_ORIGIN}/`, ANIDAP_ORIGIN),
      default: Boolean(track.default),
    });
  }
  return subtitles.sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));
}

function markersFrom(chapters: AniDapChapter[] | null | undefined) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  for (const chapter of chapters ?? []) {
    const title = String(chapter.title ?? '').trim().toLowerCase();
    const start = Number(chapter.start) || 0;
    const end = Number(chapter.end) || 0;
    if (end <= 0) continue;
    if (title === 'intro' || title === 'opening') {
      markers.push({ kind: 'intro', start, end });
    } else if (title === 'outro' || title === 'ending') {
      markers.push({ kind: 'outro', start, end });
    }
  }
  return markers;
}

function sumExtinf(text: string): number {
  let total = 0;
  for (const match of text.matchAll(/#EXTINF:([\d.]+)/g)) total += Number(match[1]) || 0;
  return Math.round(total);
}

type MasterInspection = { height: number; codecs: string; duration: number };

/** Resolución, códecs y duración reales leídos del manifiesto HLS. */
async function inspectMaster(
  masterUrl: string,
  deadline: number,
  onTransientFailure?: () => void,
): Promise<MasterInspection | null> {
  const text = await fetchText(masterUrl, deadline, CDN_HEADERS, 'application/vnd.apple.mpegurl,text/plain,*/*', 'cdn', onTransientFailure);
  if (!text || !text.trimStart().startsWith('#EXTM3U')) return null;

  let variantUrl: string | null = null;
  let variantHeight = -1;
  let pendingHeight: number | null = null;
  const codecs = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#EXT-X-STREAM-INF')) {
      const height = Number(trimmed.match(/RESOLUTION=\d+x(\d+)/i)?.[1] ?? 0);
      const codec = trimmed.match(/CODECS="([^"]+)"/i)?.[1]?.trim();
      if (codec) {
        for (const item of codec.split(',')) {
          if (item.trim()) codecs.add(item.trim());
        }
      }
      pendingHeight = height;
      continue;
    }
    if (pendingHeight === null) continue;
    if (trimmed.startsWith('#')) continue;
    try {
      const candidate = new URL(trimmed, masterUrl).href;
      if (pendingHeight > variantHeight) {
        variantHeight = pendingHeight;
        variantUrl = candidate;
      }
    } catch {
      // línea inválida: se ignora
    }
    pendingHeight = null;
  }

  let duration = variantUrl ? 0 : sumExtinf(text);
  if (variantUrl) {
    const variant = await fetchText(variantUrl, deadline, CDN_HEADERS, 'application/vnd.apple.mpegurl,text/plain,*/*', 'cdn', onTransientFailure);
    if (variant) duration = sumExtinf(variant);
  }

  return {
    height: Math.max(0, variantHeight),
    codecs: [...codecs].join(','),
    duration,
  };
}

async function resolveProvider(
  providerId: AniDapProviderId,
  slug: string,
  episode: number,
  isEnglish: boolean,
  codecPreference: 'av1' | 'h264' | undefined,
  assetId: string,
  deadline: number,
  onTransientFailure?: () => void,
): Promise<ResolvedStream | null> {
  const type = isEnglish ? 'dub' : 'sub';
  const apiUrl = `${ANIDAP_API_BASE}/rest/api/sources?id=${encodeURIComponent(slug)}&epNum=${episode}&type=${type}&providerId=${encodeURIComponent(providerId)}`;
  const body = await fetchText(apiUrl, deadline, {}, 'application/json', 'handshake', onTransientFailure);
  if (!body) return null;
  let response: AniDapResponse;
  try {
    response = JSON.parse(body) as AniDapResponse;
  } catch {
    return null;
  }
  if (!Array.isArray(response.sources) || !response.sources.length) return null;

  let masterUrl: string | null = null;
  for (const source of response.sources) {
    if (!source.url) continue;
    if (source.type && !/mpegurl/i.test(source.type) && !/\.m3u8(?:$|[?#])/i.test(source.url)) continue;
    const candidate = anidapAssetUrl(providerId, source.url, 'master');
    if (candidate) {
      masterUrl = candidate;
      break;
    }
  }
  if (!masterUrl) return null;

  const master = await inspectMaster(masterUrl, deadline, onTransientFailure);
  if (!master) return null;
  if (codecPreference === 'h264' && /av01/i.test(master.codecs) && !/avc1/i.test(master.codecs)) return null;

  let subtitles = buildSubtitles(providerId, response);
  if (isEnglish && !subtitles.some((t) => t.lang.startsWith('es')) && timeoutFor(deadline) !== null) {
    const subUrl = `${ANIDAP_API_BASE}/rest/api/sources?id=${encodeURIComponent(slug)}&epNum=${episode}&type=sub&providerId=${encodeURIComponent(providerId)}`;
    const subBody = await fetchText(subUrl, Math.min(deadline, Date.now() + 2000), {}, 'application/json', 'handshake');
    if (subBody) {
      try {
        const subResp = JSON.parse(subBody) as AniDapResponse;
        const esTracks = buildSubtitles(providerId, subResp).filter((t) => t.lang.startsWith('es'));
        if (esTracks.length) subtitles = [...esTracks, ...subtitles];
      } catch {}
    }
  }

  return {
    serverName: `AniDap ${ANIDAP_DISPLAY_NAMES[providerId]} ${isEnglish ? 'Dub' : 'Sub'}`,
    audioLanguage: isEnglish ? 'en' : 'ja',
    quality: master.height ? `${master.height}p` : '1080p',
    qualityVerified: master.height > 0,
    serverType: 'fast',
    asset: {
      id: assetId,
      kind: 'hls',
      src: toClientProxyUrl(masterUrl, `${ANIDAP_ORIGIN}/`, ANIDAP_ORIGIN),
      subtitles,
      markers: markersFrom(response.chapters),
      duration: master.duration || 1440,
      durationVerified: master.duration > 0,
    },
  };
}

export async function resolveFromAniDap(
  anilistId: number,
  episode: number,
  preferredAudio: string = 'sub',
  codecPreference?: 'av1' | 'h264',
  excludeAssetIds: string[] = [],
): Promise<ResolvedStream | null> {
  if (!anidapEnabled() || !anilistId || !Number.isFinite(episode) || episode < 1) return null;
  // AniDap solo tiene sub japonés y doblaje inglés: el doblaje español no se toca.
  if (preferredAudio !== 'sub' && preferredAudio !== 'ingles') return null;
  if (!isProviderAvailable('anidap')) return null;

  const deadline = Date.now() + ANIDAP_TOTAL_BUDGET_MS;
  const isEnglish = preferredAudio === 'ingles';
  const lang = isEnglish ? 'dub' : 'sub';
  let hadFailure = false;
  const markFailure = () => {
    hadFailure = true;
  };
  const embedHtml = await fetchText(
    `${ANIDAP_ORIGIN}/e/${anilistId}/${episode}?lang=${lang}`,
    deadline,
    {},
    'text/html,application/xhtml+xml',
    'handshake',
    markFailure,
  );
  if (!embedHtml) {
    recordProviderOutcome('anidap', hadFailure ? 'failed' : 'empty');
    return null;
  }
  const embed = parseAniDapEmbed(embedHtml);
  if (!embed) {
    recordProviderOutcome('anidap', 'empty');
    return null;
  }

  const listed = new Set((lang === 'dub' ? embed.dubProviders : embed.subProviders).map((id) => id.toLowerCase()));
  const providers = ANIDAP_PROVIDERS.filter((id) => listed.has(id));
  for (const providerId of providers) {
    if (Date.now() >= deadline) break;
    const assetId = `anidap-hls-${providerId}-${episode}-${isEnglish ? 'en' : 'sub'}`;
    if (excludeAssetIds.includes(assetId)) continue;
    const resolved = await resolveProvider(
      providerId,
      embed.slug,
      episode,
      isEnglish,
      codecPreference,
      assetId,
      deadline,
      markFailure,
    ).catch(() => {
      hadFailure = true;
      return null;
    });
    if (resolved) {
      recordProviderOutcome('anidap', 'found');
      return resolved;
    }
  }
  recordProviderOutcome('anidap', hadFailure ? 'failed' : 'empty');
  return null;
}
