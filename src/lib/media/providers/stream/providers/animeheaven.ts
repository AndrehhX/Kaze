import { BoundedTtlCache } from '@/lib/bounded-cache';
import { USER_AGENT, getClientMediaUrl } from '../http';
import { sourceEpisodeForSlug } from '../episodes';
import { SLUG_CACHE_TTL_MS } from '../slug-catalog';
import { matchBestSlug } from '../title';
import type { ResolvedStream } from '../types';

/**
 * Proveedor: AnimeHeaven (MP4 directo, audio japonés con subtítulos en inglés).
 *
 * https://animeheaven.me no está detrás de Cloudflare. Flujo:
 *   /fastsearch.php?xhr=1&s=  →  /anime.php?{id}  →  /gate.php (con la clave del episodio)
 * El gate devuelve un <video id='vid'> con varios <source> de MP4 directo y unos
 * cuantos comentados de antemano que solo son un aviso ("watch episode on
 * animeheaven.me"). Se leen tras quitar los comentarios HTML y se descarta el
 * placeholder fijo de ct.animeheaven.me.
 * La jar de cookies se conserva porque el gate puede depender de la sesión.
 */

const BASE = 'https://animeheaven.me';
const TIMEOUT_MS = 4500;

/** Desactivado por defecto: sus URLs están ligadas a la IP del gate y vía proxy devuelven clip de aviso. */
export function animeheavenEnabled(): boolean {
  return process.env.KAZE_ANIMEHEAVEN_ENABLED === '1';
}
const searchCache = new BoundedTtlCache<string, HeavenResult[]>(200, SLUG_CACHE_TTL_MS);
const idCache = new BoundedTtlCache<string, string>(300, SLUG_CACHE_TTL_MS);
const episodeCache = new BoundedTtlCache<string, HeavenEpisode[]>(200, SLUG_CACHE_TTL_MS);
let cookieJar = '';

type HeavenResult = { id: string; title: string };
type HeavenEpisode = { key: string; num: number };

function captureCookies(headers: Headers) {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const list = getSetCookie ? getSetCookie.call(headers) : [];
  const jar = new Map<string, string>();
  for (const pair of cookieJar.split(';')) {
    const value = pair.trim();
    const index = value.indexOf('=');
    if (index > 0) jar.set(value.slice(0, index), value.slice(index + 1));
  }
  for (const raw of list) {
    const pair = String(raw).split(';')[0]?.trim();
    if (!pair) continue;
    const index = pair.indexOf('=');
    if (index > 0) jar.set(pair.slice(0, index), pair.slice(index + 1));
  }
  cookieJar = [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

async function heavenFetch(url: string, referer = `${BASE}/`, extraHeaders: Record<string, string> = {}): Promise<Response | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: referer, ...(cookieJar ? { Cookie: cookieJar } : {}), ...extraHeaders },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
    captureCookies(res.headers);
    return res;
  } catch {
    return null;
  }
}

async function searchHeaven(query: string): Promise<HeavenResult[]> {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const cached = searchCache.get(normalized);
  if (cached) return cached;
  const res = await heavenFetch(`${BASE}/fastsearch.php?xhr=1&s=${encodeURIComponent(query)}`);
  if (!res?.ok) return [];
  const html = await res.text();
  const results: HeavenResult[] = [];
  for (const match of html.matchAll(/<a\b[^>]*href=['"]\/?anime\.php\?([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/g)) {
    const title =
      match[2].match(/class=['"]fastname['"][^>]*>([^<]+)/i)?.[1]?.trim() ??
      match[2].match(/alt=['"]([^'"]+)/i)?.[1]?.trim() ??
      '';
    if (title) results.push({ id: match[1], title });
  }
  searchCache.set(normalized, results);
  return results;
}

async function findAnimeId(title: string, romajiTitle: string, format?: string | null): Promise<string | null> {
  const cacheKey = `${title}:${romajiTitle}:${format ?? ''}`;
  const cached = idCache.get(cacheKey);
  if (cached) return cached;
  const found = new Map<string, HeavenResult>();
  for (const query of [...new Set([romajiTitle, title].filter(Boolean))]) {
    for (const result of await searchHeaven(query)) if (!found.has(result.id)) found.set(result.id, result);
  }
  if (!found.size) return null;
  const list = [...found.values()];
  const bestTitle = matchBestSlug(list.map((result) => result.title), title, romajiTitle, format);
  const best = list.find((result) => result.title === bestTitle);
  if (!best) return null;
  idCache.set(cacheKey, best.id);
  return best.id;
}

async function fetchEpisodes(animeId: string): Promise<HeavenEpisode[]> {
  const cached = episodeCache.get(animeId);
  if (cached) return cached;
  const res = await heavenFetch(`${BASE}/anime.php?${animeId}`);
  if (!res?.ok) return [];
  const html = await res.text();
  const episodes: HeavenEpisode[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const key =
      match[1].match(/gate[ha]\s*\(\s*["']([^"']+)["']/i)?.[1] ??
      match[1].match(/gate\.php\?[^"']*key=([^&"']+)/i)?.[1];
    const rawNum =
      match[2].match(/class=\s*['"]\s*watch2[^'"]*['"][^>]*>\s*([\d.]+)/i)?.[1] ??
      match[2].match(/episode\s*([\d.]+)/i)?.[1];
    if (!key || !rawNum) continue;
    const num = Number(rawNum);
    if (Number.isFinite(num)) episodes.push({ key: decodeURIComponent(key), num });
  }
  const unique = [...new Map(episodes.map((episode) => [episode.key, episode])).values()].sort((a, b) => a.num - b.num);
  if (unique.length) episodeCache.set(animeId, unique);
  return unique;
}

/** Clave del aviso comentado de ct.animeheaven.me (no es un episodio real). */
export const HEAVEN_PLACEHOLDER_KEY = '2c523c8cd9cc129bd13fc7407fa81220';

/**
 * Extrae el MP4 real del HTML del gate. Los `<source>` comentados son el aviso
 * de "watch episode on animeheaven.me"; los reales llevan la clave del episodio
 * y, si hay alternativas de error (`&error`, `&error2`), se prefiere la primera.
 */
export function extractHeavenSource(html: string, episodeKey = ''): string | null {
  const clean = html.replace(/<!--[\s\S]*?-->/g, '');
  const sources: string[] = [];
  for (const match of clean.matchAll(/<source\b[^>]*\bsrc=['"]([^'"]+)['"]/gi)) {
    const src = match[1].replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(src)) continue;
    if (src.includes(HEAVEN_PLACEHOLDER_KEY)) continue;
    sources.push(src);
  }
  if (!sources.length) return null;
  const key = episodeKey ? decodeURIComponent(episodeKey) : '';
  const matching = key ? sources.filter((src) => src.includes(key)) : sources;
  const pool = matching.length ? matching : sources;
  return pool.find((src) => !/[?&](?:error2?|bot)\b/i.test(src)) ?? pool[0];
}

async function gateStream(episodeKey: string, referer: string): Promise<string | null> {
  const cookie = [cookieJar, `key=${episodeKey}`].filter(Boolean).join('; ');
  const res = await heavenFetch(`${BASE}/gate.php`, referer, {
    Cookie: cookie,
    Origin: BASE,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Cache-Control': 'no-cache',
  });
  if (!res?.ok) return null;
  const html = await res.text();
  // El gate a veces devuelve un reproductor genérico: nunca se expone como episodio.
  if (/watch\s+episode\s+on\s+animeheaven\.me/i.test(html)) return null;
  return extractHeavenSource(html, episodeKey);
}

/** AnimeHeaven solo sirve subtitulado en inglés, así que no se ofrece para doblajes. */
export async function resolveFromAnimeHeaven(
  animeTitle: string,
  episode: number,
  romajiTitle = '',
  format?: string | null,
  sourceEpisodeOffset = 0,
): Promise<ResolvedStream | null> {
  if (!animeheavenEnabled()) return null;
  const animeId = await findAnimeId(animeTitle, romajiTitle, format);
  if (!animeId) return null;
  const episodes = await fetchEpisodes(animeId);
  if (!episodes.length) return null;
  const target = sourceEpisodeForSlug(episode, sourceEpisodeOffset, animeTitle, romajiTitle, format, animeId);
  if (target == null) return null;
  const chosen = episodes.find((item) => item.num === target) ?? episodes.find((item) => item.num === episode);
  if (!chosen) return null;
  const referer = `${BASE}/anime.php?${animeId}`;
  const mp4 = await gateStream(chosen.key, referer);
  if (!mp4) return null;
  return {
    serverName: 'AnimeHeaven (Sub Inglés)',
    audioLanguage: 'ja',
    // La resolución real la comprueba la sonda MP4 del resolver.
    quality: '',
    qualityVerified: false,
    serverType: 'clean',
    asset: {
      id: `heaven-mp4-${chosen.num}`,
      kind: 'mp4',
      src: getClientMediaUrl({ provider: 'animeheaven', targetUrl: mp4, referer: `${BASE}/` }),
      subtitles: [],
      markers: [],
      duration: 1440,
    },
  };
}
