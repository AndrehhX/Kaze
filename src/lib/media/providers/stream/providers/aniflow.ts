import { USER_AGENT, toClientProxyUrl } from '../http';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: AniFlow (api.aniflow.cc).
 *
 * API pública que resuelve por ID de AniList (sin buscar por título):
 *   /api/anime/play?anilistId=…&episode=…&audio=jp|en[&server=katana|buzz]
 * Devuelve un HLS 1080p ya proxied, pistas de subtítulos (incluido español),
 * intro/outro y la lista completa de servidores. Se prueban Katana y Buzz en orden.
 */

const ANIFLOW_BASE = 'https://api.aniflow.cc';
const ANIFLOW_TIMEOUT_MS = 8000;
const ANIFLOW_SERVERS = ['katana', 'buzz'] as const;

/** Interruptor de producción: apágalo con KAZE_ANIFLOW_ENABLED=0 sin desplegar. */
export function aniflowEnabled(): boolean {
  return process.env.KAZE_ANIFLOW_ENABLED !== '0';
}

type AniFlowSubtitle = {
  language?: string;
  label?: string;
  url?: string;
  subtitleUrl?: string;
  default?: boolean;
  isDefault?: boolean;
};

type AniFlowPlay = {
  success?: boolean;
  serverName?: string;
  audio?: string;
  m3u8?: string;
  fullM3u8?: string;
  refDuration?: number;
  intro?: { start?: number; end?: number } | null;
  outro?: { start?: number; end?: number } | null;
  subtitles?: AniFlowSubtitle[];
  allServers?: { subtitles?: AniFlowSubtitle[] }[];
};

async function fetchText(
  url: string,
  timeout = ANIFLOW_TIMEOUT_MS,
  accept = 'application/json,application/vnd.apple.mpegurl,text/plain,*/*',
): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
      },
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/** Resolución, códecs y duración reales leídos del manifiesto HLS. */
async function inspectMaster(url: string): Promise<{ height: number; codecs: string; duration: number }> {
  const text = await fetchText(url);
  if (!text) return { height: 0, codecs: '', duration: 0 };

  let height = 0;
  let codecs = '';
  let variantUrl: string | null = null;
  let pendingVariant: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const h = Number(line.match(/RESOLUTION=\d+x(\d+)/i)?.[1] ?? 0);
      const codec = line.match(/CODECS="([^"]+)"/i)?.[1] ?? '';
      pendingVariant = line;
      if (h > height) {
        height = h;
        codecs = codec;
        variantUrl = null;
      } else if (codec) {
        codecs += `,${codec}`;
      }
      continue;
    }
    const trimmed = line.trim();
    if (pendingVariant && trimmed && !trimmed.startsWith('#')) {
      if (variantUrl === null && (!height || pendingVariant.includes(`x${height}`))) {
        variantUrl = new URL(trimmed, url).href;
      }
      pendingVariant = null;
    }
  }

  let duration = 0;
  if (variantUrl) {
    const variant = await fetchText(variantUrl);
    if (variant) {
      for (const match of variant.matchAll(/#EXTINF:([\d.]+)/g)) duration += Number(match[1]) || 0;
    }
  }
  return { height, codecs, duration: Math.round(duration) };
}

function subtitleLang(value: string): string {
  const v = value.toLowerCase();
  if (/spanish|español|espa/.test(v) || v === 'es') return 'es';
  if (/english|ingl/.test(v) || v === 'en') return 'en';
  if (/portugu/.test(v) || v === 'pt') return 'pt';
  if (/french|fran/.test(v) || v === 'fr') return 'fr';
  if (/german|deutsch|alem/.test(v) || v === 'de') return 'de';
  if (/italian|italiano/.test(v) || v === 'it') return 'it';
  if (/russian|ruso/.test(v) || v === 'ru') return 'ru';
  if (/japan|japon/.test(v) || v === 'ja') return 'ja';
  if (/arab/.test(v) || v === 'ar') return 'ar';
  if (/hindi/.test(v)) return 'hi';
  return v.slice(0, 5) || 'und';
}

/** Pistas WebVTT del proveedor, sin miniaturas, deduplicadas y con el español primero. */
function subtitleTracks(play: AniFlowPlay): ResolvedStream['asset']['subtitles'] {
  const tracks: ResolvedStream['asset']['subtitles'] = [];
  const seen = new Set<string>();
  for (const sub of play.subtitles ?? []) {
    const raw = sub.subtitleUrl || sub.url;
    if (!raw) continue;
    let url: string;
    try {
      url = new URL(raw, ANIFLOW_BASE).href;
    } catch {
      continue;
    }
    // Buzz lista las miniaturas del timeline como si fueran "English": no son subtítulos.
    if (/thumb|sprite|preview|image/i.test(url)) continue;
    const label = sub.label || sub.language || 'Subtítulos';
    const lang = subtitleLang(`${sub.language ?? ''} ${label}`);
    const key = `${lang}:${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tracks.push({
      label,
      lang,
      src: toClientProxyUrl(url, `${ANIFLOW_BASE}/`),
      default: Boolean(sub.isDefault ?? sub.default),
    });
  }
  return tracks.sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));
}

/** Idiomas que solo aparecen en otros servidores del mismo episodio (el dub suele traer menos). */
function extraSubtitleLangs(play: AniFlowPlay, present: Set<string>) {
  const extra: ResolvedStream['asset']['subtitles'] = [];
  const seen = new Set(present);
  for (const server of play.allServers ?? []) {
    for (const track of subtitleTracks({ subtitles: server.subtitles })) {
      if (seen.has(track.lang)) continue;
      seen.add(track.lang);
      extra.push(track);
    }
  }
  return extra;
}

function markersFrom(play: AniFlowPlay) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  if (play.intro && Number(play.intro.end) > 0) {
    markers.push({ kind: 'intro', start: Number(play.intro.start) || 0, end: Number(play.intro.end) || 0 });
  }
  if (play.outro && Number(play.outro.end) > 0) {
    markers.push({ kind: 'outro', start: Number(play.outro.start) || 0, end: Number(play.outro.end) || 0 });
  }
  return markers;
}

async function resolveServer(
  server: (typeof ANIFLOW_SERVERS)[number],
  anilistId: number,
  episode: number,
  audio: string,
  isEnglish: boolean,
  codecPreference?: 'av1' | 'h264',
): Promise<ResolvedStream | null> {
  const id = `aniflow-hls-${server}-${episode}-${isEnglish ? 'en' : 'sub'}`;
  const text = await fetchText(
    `${ANIFLOW_BASE}/api/anime/play?anilistId=${anilistId}&episode=${episode}&audio=${audio}&server=${server}`,
    ANIFLOW_TIMEOUT_MS,
    'application/json',
  );
  if (!text) return null;
  let play: AniFlowPlay;
  try {
    play = JSON.parse(text) as AniFlowPlay;
  } catch {
    return null;
  }
  if (!play.success) return null;

  const m3u8 = play.fullM3u8 || (play.m3u8 ? new URL(play.m3u8, ANIFLOW_BASE).href : null);
  if (!m3u8) return null;

  const master = await inspectMaster(m3u8);
  if (codecPreference === 'h264' && /av01/i.test(master.codecs) && !/avc1/i.test(master.codecs)) return null;

  // La lista allServers del mismo episodio aporta idiomas que el servidor elegido no lista.
  const own = subtitleTracks(play);
  const subtitles = [...own, ...extraSubtitleLangs(play, new Set(own.map((track) => track.lang)))]
    .sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));

  return {
    serverName: `AniFlow ${play.serverName || server}`,
    audioLanguage: isEnglish ? 'en' : 'ja',
    quality: master.height ? `${master.height}p` : '1080p',
    qualityVerified: master.height > 0,
    serverType: 'fast',
    asset: {
      id,
      kind: 'hls',
      src: toClientProxyUrl(m3u8, `${ANIFLOW_BASE}/`),
      subtitles,
      markers: markersFrom(play),
      duration: master.duration || Math.round(Number(play.refDuration) || 0) || 1440,
      durationVerified: master.duration > 0,
    },
  };
}

export async function resolveFromAniFlow(
  anilistId: number,
  episode: number,
  preferredAudio: string = 'sub',
  codecPreference?: 'av1' | 'h264',
  excludeAssetIds: string[] = [],
): Promise<ResolvedStream | null> {
  if (!aniflowEnabled() || !anilistId || !Number.isFinite(episode)) return null;
  // AniFlow solo sirve audio japonés o inglés: el doblaje español sigue en otros proveedores.
  if (preferredAudio === 'latino' || preferredAudio === 'castellano') return null;
  const isEnglish = preferredAudio === 'ingles';
  const audio = isEnglish ? 'en' : 'jp';

  // Los dos servidores se piden a la vez y se prefiere Katana: si la API tarda,
  // el peor caso es un timeout, no dos en cadena.
  const tasks = ANIFLOW_SERVERS
    .filter((server) => !excludeAssetIds.includes(`aniflow-hls-${server}-${episode}-${isEnglish ? 'en' : 'sub'}`))
    .map((server) => resolveServer(server, anilistId, episode, audio, isEnglish, codecPreference).catch(() => null));
  for (const task of tasks) {
    const found = await task;
    if (found) return found;
  }
  return null;
}
