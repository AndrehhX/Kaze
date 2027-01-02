import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { demoProvider } from "./demo-catalog";
import { animeStreamingProvider } from "./anime-provider";
import { resolvePlayableStream, type ResolvedStream } from "./providers/stream-resolver";
import { isMalIdDubbedInSpanish, resolveMalId } from "./dub-catalog";
import { withDirectPlayback } from "./direct-playback";
import { buildServerOptions } from "./server-options";
import { isStreamAvailable } from "./stream-availability";
import type { CatalogSeries, Entitlement, PlaybackGrant, ServerOption } from "./types";

/**
 * Server-cached wrapper for anime series metadata so watch/[animeId]/[episodeId]
 * upgrades to static/ISR without triggering uncached fetches on every request.
 */
export async function getCachedAnimeSeries(seriesId: string): Promise<CatalogSeries | null> {
  "use cache";
  cacheLife("days");
  cacheTag(`series:${seriesId}`);
  return animeStreamingProvider.getSeries(seriesId);
}

const getResolverEndpoint = () =>
  process.env.STREAM_RESOLVER_URL || "https://resolver.orunei.sbs/api/stream/resolve";
// El resolver de la VPS puede tardar hasta ~14 s en AniFlow o en confirmar un "no está".
// Si se corta antes, la web repite todo el scraping en local y duplica la espera.
const RESOLVER_TIMEOUT_MS = 15000;
const STREAM_HIT_TTL_MS = 3600_000;
const STREAM_HIT_MAX = 150;

const streamHitCache = new Map<string, { stream: ResolvedStream; expiresAt: number }>();
const streamInFlight = new Map<string, Promise<ResolvedStream | null>>();

/** Resolución numérica de `quality` ("1080p" → 1080). */
function streamQualityScore(quality?: string | null): number {
  const match = /(\d{3,4})\s*p/i.exec(quality ?? "");
  return match ? Number(match[1]) : 0;
}

function hasSpanishSubtitles(stream: ResolvedStream): boolean {
  return (stream.asset?.subtitles ?? []).some((track) => track.lang.toLowerCase().startsWith("es"));
}

function needsSeparateSpanishSubs(stream: ResolvedStream): boolean {
  return /^(?:ani(?:flow|dap|koto|xo)|mega(?:vid|play)|gogoanime|reanime)\b/i.test(stream.serverName ?? "");
}

/**
 * ¿`candidate` es mejor que `current` para el audio reproducido?
 * - Siempre gana la resolución real más alta (1080p > 720p > sin verificar).
 * - En japonés (`sub`) y doblaje inglés (`ingles`), una fuente de subs aparte
 *   sin pistas en español no debe desplazar a una que sí traiga subtítulos en español.
 * - A igual resolución y cobertura de español: en doblaje español prefiere MP4 directo
 *   (0 peticiones al Worker); en japonés (`sub`) e inglés (`ingles`) prefiere HLS
 *   (subtítulos aparte sin quemar), manteniendo siempre el MP4 en el otro botón.
 */
function isBetterStream(
  candidate: ResolvedStream | null,
  current: ResolvedStream | null,
  audio?: "latino" | "castellano" | "ingles" | "sub",
): boolean {
  if (!candidate?.asset?.src) return false;
  if (!current?.asset?.src) return true;
  if (audio === "sub" || audio === "ingles") {
    const candidateReadableEs = !needsSeparateSpanishSubs(candidate) || hasSpanishSubtitles(candidate);
    const currentReadableEs = !needsSeparateSpanishSubs(current) || hasSpanishSubtitles(current);
    if (candidateReadableEs !== currentReadableEs) return candidateReadableEs;
  }
  const candidateScore = streamQualityScore(candidate.quality);
  const currentScore = streamQualityScore(current.quality);
  if (candidateScore !== currentScore) return candidateScore > currentScore;
  const candidateIsMp4 = candidate.asset.kind === "mp4";
  const currentIsMp4 = current.asset.kind === "mp4";
  if (candidateIsMp4 === currentIsMp4) return false;
  const preferMp4 = audio === "latino" || audio === "castellano";
  return preferMp4 ? candidateIsMp4 : !candidateIsMp4;
}

/** Ejecuta `task` pero nunca espera más de `ms` (los scrapers ajenos se atascan). */
function withDeadline<T>(task: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([task.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/** Reject media URLs that would make the Azure application/backend carry video bytes. */
export function isAzureMediaTarget(value: string, depth = 0): boolean {
  if (depth > 2) return true;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const azureSuffixes = ['azurewebsites.net', 'azureedge.net', 'azurefd.net', 'azurestaticapps.net', 'azurecontainerapps.io', 'azure-api.net', 'blob.core.windows.net', 'cloudapp.azure.com', 'trafficmanager.net'];
    const configuredOrigin = process.env.AZURE_MEDIA_ORIGIN?.trim();
    if (configuredOrigin) {
      try {
        const configuredHost = new URL(configuredOrigin).hostname.toLowerCase();
        if (host === configuredHost || host.endsWith(`.${configuredHost}`)) return true;
      } catch {}
    }
    if (azureSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) return true;
    const nested = url.searchParams.get('url');
    return nested ? isAzureMediaTarget(nested, depth + 1) : false;
  } catch {
    return true;
  }
}

type VpsLookupResult =
  | { kind: "hit"; stream: ResolvedStream }
  | { kind: "miss" }
  | { kind: "unavailable" };

function getCachedStreamHit(key: string): ResolvedStream | null {
  const entry = streamHitCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    streamHitCache.delete(key);
    return null;
  }
  return entry.stream;
}

function setCachedStreamHit(key: string, stream: ResolvedStream) {
  const now = Date.now();
  streamHitCache.delete(key);
  streamHitCache.set(key, { stream, expiresAt: now + STREAM_HIT_TTL_MS });
  if (streamHitCache.size > STREAM_HIT_MAX) {
    for (const [k, v] of streamHitCache) if (v.expiresAt <= now) streamHitCache.delete(k);
    while (streamHitCache.size > STREAM_HIT_MAX) {
      const oldest = streamHitCache.keys().next().value;
      if (oldest === undefined) break;
      streamHitCache.delete(oldest);
    }
  }
}

/**
 * Consulta el microservicio resolver en la VPS (alta velocidad en RAM vía Redis).
 * Distingue entre miss confirmado (`notFound: true`, evita re-scrapear en Next) y
 * fallo/timeout de red (activa el fallback local transparente).
 */
async function fetchFromVpsResolver(input: {
  anilistId: number;
  malId: number | null;
  title: string;
  titleRomaji: string;
  format?: string;
  episodeNumber: number;
  sourceEpisodeOffset?: number;
  preferredAudio: "latino" | "castellano" | "ingles" | "sub" | undefined;
  preferredServer: "fast" | "clean" | undefined;
  codecPreference: "av1" | "h264" | undefined;
}): Promise<VpsLookupResult> {
  try {
    const params = new URLSearchParams({
      anilistId: String(input.anilistId || 0),
      episodeNumber: String(input.episodeNumber || 1),
      title: input.title || "",
      romaji: input.titleRomaji || "",
      audio: input.preferredAudio || "sub",
      server: input.preferredServer || "fast",
      codec: input.codecPreference || "av1",
    });
    if (input.malId) params.set("malId", String(input.malId));
    if (input.format) params.set("format", input.format);

    const res = await fetch(`${getResolverEndpoint()}?${params.toString()}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(RESOLVER_TIMEOUT_MS),
    });

    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data && data.asset && data.asset.src) {
        const expectedKind = input.preferredServer === "clean" ? "mp4" : input.preferredServer === "fast" ? "hls" : null;
        if (expectedKind && data.asset.kind !== expectedKind) {
          // Una respuesta cruzada no puede alimentar el botón de otro formato:
          // permite que el resolver local busque una fuente del modo solicitado.
          return { kind: "unavailable" };
        }
        return { kind: "hit", stream: data as ResolvedStream };
      }
      if (data && data.notFound) {
        return { kind: "miss" };
      }
      return { kind: "miss" };
    }
    if (res.status === 404) return { kind: "miss" };
    console.warn(`[Hybrid Resolver] Fallback to local resolver due to VPS HTTP ${res.status}`);
  } catch (err) {
    console.warn("[Hybrid Resolver] Fallback to local resolver due to VPS error/timeout:", err);
  }
  return { kind: "unavailable" };
}

/**
 * Resuelve la fuente de video reutilizando caché en memoria (solo hits) y
 * deduplicación en vuelo, evitando ruido `STREAM_MISS` dentro de `"use cache"`.
 */
async function resolveCachedStream(input: {
  anilistId: number;
  malId: number | null;
  title: string;
  titleRomaji: string;
  format?: string;
  episodeNumber: number;
  sourceEpisodeOffset?: number;
  preferredAudio: "latino" | "castellano" | "ingles" | "sub" | undefined;
  preferredServer: "fast" | "clean" | undefined;
  codecPreference: "av1" | "h264" | undefined;
}): Promise<ResolvedStream | null> {
  const key = `${input.anilistId}:${input.episodeNumber}:${input.sourceEpisodeOffset ?? 0}:${input.preferredAudio ?? "sub"}:${input.preferredServer ?? "fast"}:${input.codecPreference ?? "av1"}`;
  const hit = getCachedStreamHit(key);
  if (hit && await isStreamAvailable(hit.asset)) return hit;
  if (hit) streamHitCache.delete(key);

  const existing = streamInFlight.get(key);
  if (existing) return existing;

  const task = (async () => {
    // El microservicio remoto aún solo conoce el número local del episodio.
    // En una temporada partida devolvería la Parte 1; esas llamadas resuelven
    // directamente con el catálogo local, que sí aplica sourceEpisodeOffset.
    const vps: VpsLookupResult = input.sourceEpisodeOffset
      ? { kind: "unavailable" }
      : await fetchFromVpsResolver(input);
    if (vps.kind === "hit" && await isStreamAvailable(vps.stream.asset)) {
      let best = vps.stream;
      // El microservicio de la VPS devuelve a veces el MP4 720p de MonosChinos aunque
      // AnimeAV1 tenga ese mismo episodio en MP4 1920x1080. Como los dos son MP4
      // directos (0 peticiones al Worker), no hay motivo para no quedarse con el mejor:
      // se prueba también el resolver local y gana el de más resolución. Se salta en
      // `h264` (iOS), donde el MP4 AV1 de AnimeAV1 no se podría decodificar.
      if (
        input.codecPreference !== "h264" &&
        best.asset?.kind === "mp4" &&
        streamQualityScore(best.quality) < 1080
      ) {
        const local = await withDeadline(resolvePlayableStream(input), 5000);
        if (isBetterStream(local, best)) best = local as ResolvedStream;
      }
      setCachedStreamHit(key, best);
      return best;
    }
    if (vps.kind === "miss") {
      return null;
    }
    const local = await resolvePlayableStream(input);
    if (local && local.asset?.src) {
      setCachedStreamHit(key, local);
      return local;
    }
    return null;
  })();

  streamInFlight.set(key, task);
  try {
    return await task;
  } finally {
    streamInFlight.delete(key);
  }
}

export async function resolveSeries(seriesId: string) {
  const demo = await demoProvider.getSeries(seriesId);
  if (demo) return { provider: demoProvider, series: demo };
  const anime = await getCachedAnimeSeries(seriesId);
  if (anime) return { provider: animeStreamingProvider, series: anime };
  return null;
}

export async function findPlayableForAniList(anilistId: number) {
  const demo = await demoProvider.findByAniListId(anilistId);
  if (demo) return demo;
  return getCachedAnimeSeries(String(anilistId));
}

export async function listPlayableSeries() {
  return demoProvider.listSeries();
}

export type GrantResult = { ok: true; grant: PlaybackGrant } | { ok: false; entitlement: Entitlement; status: number };

export async function createPlaybackGrant(
  seriesId: string,
  episodeId: string,
  userId: string | null,
  preferredAudio?: "latino" | "castellano" | "ingles" | "sub",
  preferredServer?: "fast" | "clean",
  codecPreference?: "av1" | "h264",
): Promise<GrantResult> {
  const found = await resolveSeries(seriesId);
  if (!found) return { ok: false, entitlement: { allowed: false, reason: "not-licensed" }, status: 404 };
  const { provider, series } = found;
  const entitlement = await provider.checkEntitlement({ seriesId, episodeId, userId });
  if (!entitlement.allowed) return { ok: false, entitlement, status: entitlement.reason === "auth-required" ? 401 : 403 };

  const idx = series.episodes.findIndex((e) => e.id === episodeId);
  if (idx < 0) {
    return { ok: false, entitlement: { allowed: false, reason: "unknown-episode" }, status: 404 };
  }
  const ep = series.episodes[idx];
  const { asset, ...episode } = ep;

  let playAsset = asset;
  let audioLanguage: "es-419" | "es-ES" | "ja" | "en" | undefined;
  let serverName: string | undefined;
  let isDubbedAvailable: boolean | undefined;
  let availableServers: ServerOption[] | undefined;
  let currentServer: "fast" | "clean" | undefined;

  if (series.anilistId) {
    const malId = series.malId ? String(series.malId) : resolveMalId(series.anilistId);
    isDubbedAvailable = malId ? isMalIdDubbedInSpanish(malId) : false;

    // Si se solicitó DUB pero el catálogo confirma que el anime NO tiene doblaje en español,
    // ir directamente a "sub" (Japonés) para resolver instantáneamente (<1s) sin timeouts
    const targetAudio =
      (preferredAudio === "latino" || preferredAudio === "castellano") && !isDubbedAvailable
        ? "sub"
        : preferredAudio;

    const resolveFor = (server: "fast" | "clean", audio = targetAudio) =>
      resolveCachedStream({
        anilistId: series.anilistId!,
        malId: malId ? Number(malId) : null,
        title: series.title,
        titleRomaji: series.titleRomaji || "",
        format: series.format || undefined,
        episodeNumber: Number(episodeId) || 1,
        sourceEpisodeOffset: series.sourceEpisodeOffset ?? 0,
        preferredAudio: audio,
        preferredServer: server,
        codecPreference,
      });

    // Se resuelven LOS DOS servidores en paralelo. Así:
    //  - el reproductor solo ofrece lo que de verdad existe para este episodio;
    //  - cada opción lleva su resolución real (nunca se promete "720p" si la fuente es 1080p);
    //  - si el servidor pedido no tiene el episodio se usa el otro en lugar de fallar.
    const preferMp4Default = targetAudio === "latino" || targetAudio === "castellano";
    const mainServer: "fast" | "clean" = preferredServer ?? (preferMp4Default ? "clean" : "fast");
    const altServer: "fast" | "clean" = mainServer === "clean" ? "fast" : "clean";
    const [mainResult, altResult] = await Promise.all([
      resolveFor(mainServer),
      resolveFor(altServer),
    ]);

    let resolved = mainResult ?? altResult;
    // Servidor que acaba reproduciendo (para marcar el botón que corresponde).
    let resolvedServer: "fast" | "clean" = mainResult ? mainServer : altServer;
    // Fuentes que alimentan el selector de servidor: las del audio pedido y, si hubo
    // que caer a subtitulado, las de esa versión (la que de verdad se reproduce).
    let sources: [ResolvedStream | null, ResolvedStream | null] = [mainResult, altResult];

    // Sin elección explícita de servidor gana el mejor según resolución y formato preferido
    // (MP4 en doblaje español; HLS en japonés/inglés por los subtítulos aparte).
    if (!preferredServer && isBetterStream(altResult, mainResult, targetAudio)) {
      resolved = altResult;
      resolvedServer = altServer;
    }

    // Si se pidió DUB (o inglés, que se resuelve como doblaje) pero este anime o
    // episodio no tiene doblaje disponible, se cae a la versión japonesa subtitulada:
    if (
      !resolved &&
      (preferredAudio === "latino" || preferredAudio === "castellano" || preferredAudio === "ingles")
    ) {
      const subMainServer: "fast" | "clean" = preferredServer ?? "fast";
      const subAltServer: "fast" | "clean" = subMainServer === "fast" ? "clean" : "fast";
      const [subMain, subAlt] = await Promise.all([
        resolveFor(subMainServer, "sub"),
        resolveFor(subAltServer, "sub"),
      ]);
      const useAlt = !preferredServer && isBetterStream(subAlt, subMain, "sub");
      const subResolved = useAlt ? subAlt : (subMain ?? subAlt);
      if (subResolved) {
        resolved = {
          ...subResolved,
          audioLanguage: "ja",
          serverName: `${subResolved.serverName} (Doblaje no disponible)`,
        };
        resolvedServer = useAlt || !subMain ? subAltServer : subMainServer;
        sources = [subMain, subAlt];
      }
    }

    if (resolved) {
      playAsset = resolved.asset;
      audioLanguage = resolved.audioLanguage;
      serverName = resolved.serverName;
      currentServer = resolved.serverType ?? resolvedServer;
      availableServers = buildServerOptions(mainServer, sources[0], altServer, sources[1], currentServer);
    }
  }

  if (!playAsset.src || isAzureMediaTarget(playAsset.src)) {
    return {
      ok: false,
      entitlement: { allowed: false, reason: "not-licensed" },
      status: 404,
    };
  }

  // MP4 servido directo por el CDN de origen: el navegador no gasta peticiones del
  // Worker ni ancho de banda de la VPS. El proxy queda como respaldo.
  playAsset = withDirectPlayback(playAsset);

  const brief = (i: number) => {
    const e = series.episodes[i];
    return e ? { id: e.id, number: e.number, title: e.title } : null;
  };
  // true = hay fuente inglesa; false = se pidió y no hay; undefined = aún sin comprobar.
  const isEnglishDubAvailable = audioLanguage === 'en' ? true : preferredAudio === 'ingles' ? false : undefined;
  return {    ok: true,
    grant: {
      sessionId: `${series.id}-${ep.id}`,
      series: {
        id: series.id,
        title: series.title,
        titleJp: series.titleJp,
        license: series.license,
        demo: series.demo,
        color: series.color,
        anilistId: series.anilistId,
        banner: series.banner,
        cover: series.cover,
      },
      episode,
      asset: playAsset,
      next: brief(idx + 1),
      prev: brief(idx - 1),
      episodes: series.episodes.map((e) => ({ id: e.id, number: e.number, title: e.title, thumbnail: e.thumbnail, duration: e.asset.duration })),
      expiresAt: Date.now() + 6 * 3600_000,
      audioLanguage,
      serverName,
      isDubbedAvailable,
      isEnglishDubAvailable,
      availableServers,
      currentServer,
      nextSeason: series.nextSeason || null,
    },
  };
}
