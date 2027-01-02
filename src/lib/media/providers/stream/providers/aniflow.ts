import { isProviderAvailable, recordProviderOutcome } from '../../../circuit-breaker';
import { isAuthorizedCdnUrl } from '../../../stream-policy';
import { providerSubtitleLang } from '../../../subtitle-languages';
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
const ANIFLOW_TIMEOUT_MS = 8500;
/** Tope total del intento AniFlow (API + inspección de manifiestos alternativos). */
const ANIFLOW_TOTAL_BUDGET_MS = 14000;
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
  direct_url?: string;
  directUrl?: string;
  referer?: string;
  default?: boolean;
  isDefault?: boolean;
};

type AniFlowServer = {
  id?: string;
  server?: string;
  name?: string;
  serverName?: string;
  type?: string;
  audio?: string;
  videoUrl?: string;
  m3u8?: string;
  url?: string;
  subtitles?: AniFlowSubtitle[];
  intro?: { start?: number; end?: number } | null;
  outro?: { start?: number; end?: number } | null;
  refDuration?: number;
};

type AniFlowPlay = {
  success?: boolean;
  serverName?: string;
  audio?: string;
  streamUrl?: string;
  m3u8?: string;
  fullM3u8?: string;
  url?: string;
  refDuration?: number;
  intro?: { start?: number; end?: number } | null;
  outro?: { start?: number; end?: number } | null;
  subtitles?: AniFlowSubtitle[];
  allServers?: AniFlowServer[] | null;
};

/** Tiempo que queda del presupuesto total, sin pasar del tope por petición. */
function remainingBudget(deadline: number, cap = ANIFLOW_TIMEOUT_MS): number {
  return Math.max(0, Math.min(cap, deadline - Date.now()));
}

async function fetchText(
  url: string,
  timeout = ANIFLOW_TIMEOUT_MS,
  accept = 'application/json,application/vnd.apple.mpegurl,text/plain,*/*',
  onTransientFailure?: () => void,
): Promise<string | null> {
  if (timeout <= 0) return null;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
      },
      signal: AbortSignal.timeout(Math.max(1, timeout)),
    });
    if (!res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const isDeadHtml404 = res.status === 404 && ct.includes('text/html');
      if (isDeadHtml404 || res.status === 403 || res.status === 429 || res.status >= 500) onTransientFailure?.();
      return null;
    }
    return await res.text();
  } catch {
    onTransientFailure?.();
    return null;
  }
}

/** Resolución, códecs y duración reales leídos del manifiesto HLS. */
async function inspectMaster(url: string, deadline: number): Promise<{ height: number; codecs: string; duration: number } | null> {
  const text = await fetchText(url, remainingBudget(deadline));
  if (!text || !text.trimStart().startsWith('#EXTM3U')) return null;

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
    const variant = await fetchText(variantUrl, remainingBudget(deadline));
    if (variant) {
      for (const match of variant.matchAll(/#EXTINF:([\d.]+)/g)) duration += Number(match[1]) || 0;
    }
  }
  return { height, codecs, duration: Math.round(duration) };
}

function inferSubtitleReferer(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith('lostdreamland.cc') || host.endsWith('fernbucket.cc') || host.endsWith('flixcloud.cc')) {
      return 'https://flixcloud.cc/';
    }
    if (host.endsWith('mysubsplay.com')) {
      return 'https://megaplay.buzz/';
    }
  } catch {}
  return `${ANIFLOW_BASE}/`;
}

function resolveSubtitleTarget(sub: AniFlowSubtitle): { url: string; referer: string } | null {
  const rawDirect = String(sub.direct_url || sub.directUrl || '').trim();
  const rawProxy = String(sub.subtitleUrl || sub.url || '').trim();
  let innerUrl = '';
  let innerReferer = String(sub.referer || '').trim();

  if (rawProxy) {
    try {
      const parsedProxy = new URL(rawProxy, ANIFLOW_BASE);
      if (parsedProxy.pathname === '/api/proxy/subtitles') {
        innerUrl = parsedProxy.searchParams.get('url')?.trim() ?? '';
        if (!innerReferer) innerReferer = parsedProxy.searchParams.get('referer')?.trim() ?? '';
      }
    } catch {}
  }

  // Preferir el CDN directo autorizado cuando AniFlow envuelve el subtítulo en /api/proxy/subtitles
  // (ese proxy suyo devuelve 502 para hosts .ass/.srt como lostdreamland.cc y fernbucket.cc).
  for (const candidate of [rawDirect, innerUrl]) {
    if (!candidate) continue;
    try {
      const directHref = new URL(candidate, ANIFLOW_BASE).href;
      if (isAuthorizedCdnUrl(directHref)) {
        return {
          url: directHref,
          referer: innerReferer || inferSubtitleReferer(directHref),
        };
      }
    } catch {}
  }

  if (!rawProxy) return null;
  try {
    return {
      url: new URL(rawProxy, ANIFLOW_BASE).href,
      referer: innerReferer || `${ANIFLOW_BASE}/`,
    };
  } catch {
    return null;
  }
}

/** Pistas WebVTT del proveedor, sin miniaturas, deduplicadas y con el español primero. */
function subtitleTracks(play: AniFlowPlay): ResolvedStream['asset']['subtitles'] {
  const tracks: ResolvedStream['asset']['subtitles'] = [];
  const seen = new Set<string>();
  for (const sub of play.subtitles ?? []) {
    const resolved = resolveSubtitleTarget(sub);
    if (!resolved) continue;
    // Buzz lista las miniaturas del timeline como si fueran "English": no son subtítulos.
    if (/thumb|sprite|preview|image/i.test(resolved.url)) continue;
    const label = sub.label || sub.language || 'Subtítulos';
    const lang = providerSubtitleLang(`${sub.language ?? ''} ${label}`);
    const key = `${lang}:${resolved.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tracks.push({
      label,
      lang,
      src: toClientProxyUrl(resolved.url, resolved.referer),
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

function markersFrom(play: { intro?: { start?: number; end?: number } | null; outro?: { start?: number; end?: number } | null }) {
  const markers: { kind: 'intro' | 'outro'; start: number; end: number }[] = [];
  if (play.intro && Number(play.intro.end) > 0) {
    markers.push({ kind: 'intro', start: Number(play.intro.start) || 0, end: Number(play.intro.end) || 0 });
  }
  if (play.outro && Number(play.outro.end) > 0) {
    markers.push({ kind: 'outro', start: Number(play.outro.start) || 0, end: Number(play.outro.end) || 0 });
  }
  return markers;
}

function absoluteAniFlowUrl(raw: string | undefined): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  try {
    return new URL(value, ANIFLOW_BASE).href;
  } catch {
    return null;
  }
}

/** Una entrada de allServers pertenece al audio pedido (sub o doblaje inglés). */
function matchesAudio(server: AniFlowServer, isEnglish: boolean): boolean {
  const label = `${server.id ?? ''} ${server.audio ?? ''} ${server.type ?? ''} ${server.server ?? ''} ${server.serverName ?? ''} ${server.name ?? ''}`.toLowerCase();
  const isDub = /dub|english/.test(label);
  return isEnglish ? isDub : !isDub;
}

/**
 * Manifiestos a probar para este audio: primero el elegido por la API y luego
 * los demás de allServers. Algunos upstreams (p. ej. Katana en donghua) devuelven
 * 502 aunque la API diga success:true, y el siguiente servidor sí responde.
 */
function candidateSources(play: AniFlowPlay, isEnglish: boolean): { url: string; server?: AniFlowServer }[] {
  const candidates: { url: string; server?: AniFlowServer }[] = [];
  const seen = new Set<string>();
  const add = (raw: string | undefined, server?: AniFlowServer) => {
    const url = absoluteAniFlowUrl(raw);
    if (!url || seen.has(url)) return;
    // Ignora endpoints /api/play?... de allServers que devuelven JSON en vez de #EXTM3U.
    try {
      const parsed = new URL(url);
      if (/\/api\/play$/i.test(parsed.pathname)) return;
    } catch {
      return;
    }
    seen.add(url);
    candidates.push({ url, server });
  };
  const servers = (play.allServers ?? []).filter((server) => matchesAudio(server, isEnglish));
  const topUrl = absoluteAniFlowUrl(play.fullM3u8 || play.m3u8 || play.streamUrl || play.url);
  const topServer = topUrl
    ? servers.find((server) => absoluteAniFlowUrl(server.videoUrl || server.m3u8 || server.url) === topUrl)
    : undefined;
  add(topUrl ?? undefined, topServer);
  for (const server of servers) add(server.videoUrl || server.m3u8 || server.url, server);
  return candidates.slice(0, 8);
}

/** Subtítulos del stream elegido, de allServers y de los demás servidores del episodio. */
function buildSubtitles(play: AniFlowPlay, selected?: AniFlowServer): ResolvedStream['asset']['subtitles'] {
  const combined: ResolvedStream['asset']['subtitles'] = [];
  const seenSrc = new Set<string>();
  const seenLabel = new Set<string>();
  const add = (tracks: ResolvedStream['asset']['subtitles']) => {
    for (const track of tracks) {
      const labelKey = `${track.lang}:${track.label.trim().toLowerCase()}`;
      if (seenSrc.has(track.src) || seenLabel.has(labelKey)) continue;
      seenSrc.add(track.src);
      seenLabel.add(labelKey);
      combined.push(track);
    }
  };
  add(subtitleTracks(play));
  if (selected?.subtitles?.length) add(subtitleTracks({ subtitles: selected.subtitles }));
  add(extraSubtitleLangs(play, new Set(combined.map((track) => track.lang))));
  return combined.sort((a, b) => Number(b.lang.startsWith('es')) - Number(a.lang.startsWith('es')));
}

/** Primera tarea que devuelve un stream; null solo si todas fallan. */
function firstHit(tasks: Promise<ResolvedStream | null>[]): Promise<ResolvedStream | null> {
  if (!tasks.length) return Promise.resolve(null);
  return new Promise((resolve) => {
    let pending = tasks.length;
    for (const task of tasks) {
      task.then(
        (value) => {
          if (value) resolve(value);
          else if (--pending === 0) resolve(null);
        },
        () => {
          if (--pending === 0) resolve(null);
        },
      );
    }
  });
}

async function resolveServer(
  server: (typeof ANIFLOW_SERVERS)[number],
  anilistId: number,
  episode: number,
  audio: string,
  isEnglish: boolean,
  codecPreference: 'av1' | 'h264' | undefined,
  deadline: number,
  onTransientFailure: () => void,
): Promise<ResolvedStream | null> {
  const id = `aniflow-hls-${server}-${episode}-${isEnglish ? 'en' : 'sub'}`;
  const text = await fetchText(
    `${ANIFLOW_BASE}/api/anime/play?anilistId=${anilistId}&episode=${episode}&audio=${audio}&server=${server}`,
    remainingBudget(deadline),
    'application/json',
    onTransientFailure,
  );
  if (!text) return null;
  let play: AniFlowPlay;
  try {
    play = JSON.parse(text) as AniFlowPlay;
  } catch {
    return null;
  }
  if (!play.success) return null;

  for (const candidate of candidateSources(play, isEnglish)) {
    if (remainingBudget(deadline) <= 0) break;
    const master = await inspectMaster(candidate.url, deadline);
    if (!master) continue;
    if (codecPreference === 'h264' && /av01/i.test(master.codecs) && !/avc1/i.test(master.codecs)) continue;

    const selected = candidate.server;
    const markersSource = selected && (selected.intro || selected.outro) ? selected : play;
    return {
      serverName: `AniFlow ${selected?.serverName || selected?.name || play.serverName || server}`,
      audioLanguage: isEnglish ? 'en' : 'ja',
      quality: master.height ? `${master.height}p` : '1080p',
      qualityVerified: master.height > 0,
      serverType: 'fast',
      asset: {
        id,
        kind: 'hls',
        src: toClientProxyUrl(candidate.url, `${ANIFLOW_BASE}/`),
        subtitles: buildSubtitles(play, selected),
        markers: markersFrom(markersSource),
        duration: master.duration || Math.round(Number(selected?.refDuration) || Number(play.refDuration) || 0) || 1440,
        durationVerified: master.duration > 0,
      },
    };
  }
  return null;
}

async function enrichSpanishSubtitles(
  hit: ResolvedStream,
  anilistId: number,
  episode: number,
  primaryAudio: string,
  deadline: number,
): Promise<ResolvedStream> {
  if (hit.asset.subtitles.some((t) => t.lang.startsWith('es'))) return hit;
  const budget = remainingBudget(deadline, 2500);
  if (budget <= 400) return hit;

  const altAudio = primaryAudio === 'en' ? 'jp' : 'en';
  const extraQueries: Array<{ audio: string; server: string }> = [
    { audio: primaryAudio, server: 'flow' },
    { audio: altAudio, server: 'flow' },
    { audio: altAudio, server: 'kitty' },
  ];

  const fetched = await Promise.allSettled(
    extraQueries.map(async (q) => {
      const text = await fetchText(
        `${ANIFLOW_BASE}/api/anime/play?anilistId=${anilistId}&episode=${episode}&audio=${q.audio}&server=${q.server}`,
        budget,
        'application/json',
      );
      if (!text) return [];
      const play = JSON.parse(text) as AniFlowPlay;
      return play?.success ? buildSubtitles(play) : [];
    }),
  );

  const seenSrc = new Set(hit.asset.subtitles.map((t) => t.src));
  const spanishTracks: ResolvedStream['asset']['subtitles'] = [];
  for (const res of fetched) {
    if (res.status !== 'fulfilled') continue;
    for (const track of res.value) {
      if (!track.lang.startsWith('es') || seenSrc.has(track.src)) continue;
      seenSrc.add(track.src);
      spanishTracks.push(track);
    }
  }
  if (spanishTracks.length) {
    hit.asset.subtitles = [...spanishTracks, ...hit.asset.subtitles];
  }
  return hit;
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
  if (!isProviderAvailable('aniflow')) return null;

  const isEnglish = preferredAudio === 'ingles';
  const audio = isEnglish ? 'en' : 'jp';
  const deadline = Date.now() + ANIFLOW_TOTAL_BUDGET_MS;
  let hadFailure = false;
  const markFailure = () => {
    hadFailure = true;
  };

  // Los dos servidores se piden a la vez y gana el primero que entregue un
  // manifiesto válido: si Katana tarda o su upstream da 502, Buzz no espera.
  const tasks = ANIFLOW_SERVERS
    .filter((server) => !excludeAssetIds.includes(`aniflow-hls-${server}-${episode}-${isEnglish ? 'en' : 'sub'}`))
    .map((server) =>
      resolveServer(server, anilistId, episode, audio, isEnglish, codecPreference, deadline, markFailure).catch(() => {
        hadFailure = true;
        return null;
      }),
    );
  const hit = await firstHit(tasks);
  if (hit) {
    await enrichSpanishSubtitles(hit, anilistId, episode, audio, deadline).catch(() => hit);
    recordProviderOutcome('aniflow', 'found');
  } else {
    recordProviderOutcome('aniflow', hadFailure ? 'failed' : 'empty');
  }
  return hit;
}
