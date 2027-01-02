import { fetchAniSkipMarkers } from '../aniskip';
import { isMalIdDubbedInSpanish, resolveMalId } from '../dub-catalog';
import type { MediaAsset, TimingMarker } from '../types';
import { isStreamAvailable } from '../stream-availability';
import { isAuthorizedCdnUrl } from '../stream-policy';
import { mergeSubtitleTracks, resolveSubtitleTracks } from '../subtitles';
import { probeMp4Resolution } from '../mp4-probe';
import { DIRECT_PROVIDER_HOSTS, mediaUrlForProvider, type DirectMediaProvider } from './stream/http';
import type { ResolvedStream, StreamResolutionOptions } from './stream/types';
import { resolveFromAnimeAV1 } from './stream/providers/animeav1';
import { resolveFromAnimeFLV } from './stream/providers/animeflv';
import { resolveFromAnikoto } from './stream/providers/anikoto';
import { resolveFromAnixo } from './stream/providers/anixo';
import { resolveFromAniDap } from './stream/providers/anidap';
import { resolveFromAniFlow } from './stream/providers/aniflow';
import { resolveFromAnimeHeaven } from './stream/providers/animeheaven';
import { resolveFromGogoAnime } from './stream/providers/gogoanime';
import { resolveFromJKanime } from './stream/providers/jkanime';
import { resolveFromLatanime } from './stream/providers/latanime';
import { resolveFromMegaPlayAni } from './stream/providers/megaplay-ani';
import { resolveFromMegaVid } from './stream/providers/megavid';
import { resolveFromMonosChinos } from './stream/providers/monoschinos';
import { resolveFromReanime } from './stream/providers/reanime';

// API pública histórica: se mantiene re-exportada desde aquí para no tocar a los consumidores.
export { getClientMediaUrl } from './stream/http';
export type { DirectMediaProvider } from './stream/http';
export { extractMP4Upload } from './stream/extractors';
export { matchBestSlug, parseSeasonInfo } from './stream/title';
export type { ResolvedStream, SeasonInfo, StreamResolutionOptions } from './stream/types';

/** Resolves one server for the optional live direct-delivery audit; never called by playback. */
export async function resolveDirectProviderTestCandidate(
  provider: DirectMediaProvider,
  options: StreamResolutionOptions,
): Promise<{ url: string; kind: MediaAsset['kind']; serverName: string } | null> {
  const malId = options.malId ?? resolveMalId(options.anilistId);
  const audio = options.preferredAudio || 'sub';
  const candidates: Array<Promise<ResolvedStream | null>> = [];

  if (provider === 'zilla-hls') {
    candidates.push(resolveFromAnimeAV1(options.title, options.episodeNumber, 'sub', options.titleRomaji, 'fast', options.format, options.sourceEpisodeOffset));
  } else if (provider === 'jkanime-hls') {
    candidates.push(resolveFromJKanime(malId, options.title, options.episodeNumber, options.titleRomaji, options.format, options.sourceEpisodeOffset));
  } else if (provider === 'okru') {
    candidates.push(resolveFromLatanime(malId, options.title, options.episodeNumber, 'latino', 'fast', options.titleRomaji, options.format, options.sourceEpisodeOffset));
  } else if (provider === 'mp4upload' || provider === 'yourupload') {
    const targetHost = provider === 'mp4upload' ? 'mp4upload.com' : 'yourupload.com';
    const checks: Array<() => Promise<ResolvedStream | null>> = [
      () => resolveFromAnimeAV1(options.title, options.episodeNumber, audio, options.titleRomaji, 'clean', options.format, options.sourceEpisodeOffset),
      () => resolveFromLatanime(malId, options.title, options.episodeNumber, audio === 'castellano' ? 'castellano' : 'latino', 'clean', options.titleRomaji, options.format, options.sourceEpisodeOffset),
      () => resolveFromMonosChinos(malId, options.title, options.episodeNumber, options.titleRomaji, 'clean', options.format, options.sourceEpisodeOffset),
      () => resolveFromAnimeFLV(options.title, options.episodeNumber, malId, options.titleRomaji, options.format, options.sourceEpisodeOffset),
    ];
    for (const check of checks) {
      const found = await check().catch(() => null);
      if (found && mediaUrlForProvider(found.asset.src, targetHost)) {
        return { url: mediaUrlForProvider(found.asset.src, targetHost)!, kind: found.asset.kind, serverName: found.serverName };
      }
    }
    return null;
  }

  for (const task of candidates) {
    const found = await task.catch(() => null);
    if (!found) continue;
    const url = mediaUrlForProvider(found.asset.src, DIRECT_PROVIDER_HOSTS[provider]);
    if (url) return { url, kind: found.asset.kind, serverName: found.serverName };
  }
  return null;
}

/** URL real del CDN para un asset envuelto por el proxy, solo si está en la lista blanca. */
function directMediaTarget(asset: { direct?: string; src: string }): { url: string; referer?: string } | null {
  if (asset.direct) return { url: asset.direct };
  try {
    const outer = new URL(asset.src);
    const target = outer.searchParams.get('url');
    if (!target || !isAuthorizedCdnUrl(target)) return null;
    return { url: target, referer: outer.searchParams.get('referer') ?? undefined };
  } catch {
    return null;
  }
}

const streamCache = new Map<string, { value: ResolvedStream | null; expiresAt: number }>();const streamInflight = new Map<string, Promise<ResolvedStream | null>>();
const STREAM_TTL_HIT_MS = 20 * 60_000;
const STREAM_TTL_MISS_MS = 3 * 60_000;

function serverOptionFor(stream: ResolvedStream) {
  const isHls = stream.asset.kind === 'hls';
  return {
    id: isHls ? 'fast' as const : 'clean' as const,
    name: stream.quality || 'Fuente actual',
    badge: isHls ? 'HLS' : 'MP4 Directo',
    description: isHls ? 'Streaming por segmentos' : 'Directo desde el CDN, sin proxy',
  };
}

/**
 * Ejecuta una lista de proveedores en paralelo respetando su prioridad estricta:
 * devuelve el primer resultado válido tan pronto como los de mayor prioridad
 * hayan terminado en null, reduciendo la latencia en frío sin invertir el orden.
 */
async function firstResolvedByPriority(
  tasks: Array<() => Promise<ResolvedStream | null>>,
): Promise<ResolvedStream | null> {
  if (!tasks.length) return null;
  const settled: Array<{ done: boolean; value: ResolvedStream | null }> = tasks.map(() => ({
    done: false,
    value: null,
  }));

  return new Promise((resolve) => {
    let finished = false;
    const tryCommit = () => {
      if (finished) return;
      for (let i = 0; i < settled.length; i++) {
        if (!settled[i].done) return;
        if (settled[i].value) {
          finished = true;
          resolve(settled[i].value);
          return;
        }
      }
      finished = true;
      resolve(null);
    };

    tasks.forEach((run, index) => {
      Promise.resolve()
        .then(run)
        .catch(() => null)
        .then((value) => {
          settled[index] = { done: true, value: value ?? null };
          tryCommit();
        });
    });
  });
}

/**
 * Resuelve y extrae el mejor stream para un episodio determinado.
 * Implementa matriz de dos dimensiones con fallback automático transparente:
 * 1) Doblaje: Servidor Rápido (HLS 1080p) y Servidor Limpio Sin Marcas (MP4Upload/OkRu 1080p).
 * 2) Sub Español: Servidor Rápido (Zilla/JKanime HLS 1080p) y Servidor Limpio Sin Marcas (MP4Upload/YourUpload 1080p).
 */
export async function resolvePlayableStream(
  opts: StreamResolutionOptions
): Promise<ResolvedStream | null> {
  const cacheKey = [
    opts.anilistId,
    opts.episodeNumber,
    opts.preferredAudio ?? "default",
    opts.preferredServer ?? "fast",
    opts.codecPreference ?? "av1",
    opts.format ?? "",
    opts.sourceEpisodeOffset ?? 0,
  ].join(":");

  const cached = streamCache.get(cacheKey);
  let excludeAssetIds = opts.excludeAssetIds ?? [];
  if (cached && Date.now() < cached.expiresAt) {
    if (cached.value && await isStreamAvailable(cached.value.asset)) {
      return cached.value;
    }
    if (cached.value?.asset.id) excludeAssetIds = [...new Set([...excludeAssetIds, cached.value.asset.id])];
    streamCache.delete(cacheKey);
  }

  const pending = streamInflight.get(cacheKey);
  if (pending) return pending;

  const task = resolvePlayableStreamUncached({ ...opts, excludeAssetIds }).then(async (res) => {
    if (res?.asset.kind === 'mp4') {
      // La resolución del MP4 la anuncia el proveedor: se comprueba en la cabecera
      // del propio archivo (Range) y solo entonces se marca como verificada.
      const target = directMediaTarget(res.asset);
      const resolution = target
        ? await Promise.race([
            probeMp4Resolution(target.url, target.referer).catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
          ])
        : null;
      if (resolution) {
        res.quality = `${resolution.height}p`;
        res.qualityVerified = true;
      }
    }
    if (res) {
      const hasSpanish = (res.asset.subtitles ?? []).some((track) => track.lang.toLowerCase().startsWith('es'));
      // Best effort: los subtítulos en español nunca deben bloquear ni tumbar la reproducción.
      const extra = await Promise.race([
        resolveSubtitleTracks({
          anilistId: opts.anilistId,
          malId: opts.malId,
          episodeNumber: opts.episodeNumber,
          format: opts.format,
          expectedDuration: res.asset.durationVerified ? res.asset.duration : undefined,
          existingLangs: res.asset.subtitles.map((track) => track.lang),
        }).catch(() => []),
        new Promise<[]>((resolve) => setTimeout(() => resolve([]), hasSpanish ? 2000 : 3500)),
      ]);
      if (extra.length) res.asset.subtitles = mergeSubtitleTracks(res.asset.subtitles ?? [], extra);
    }
    streamCache.set(cacheKey, {
      value: res,
      expiresAt: Date.now() + (res ? STREAM_TTL_HIT_MS : STREAM_TTL_MISS_MS),
    });
    if (streamCache.size > 400) {
      const oldest = streamCache.keys().next().value;
      if (oldest) streamCache.delete(oldest);
    }
    return res;
  });

  streamInflight.set(cacheKey, task);
  task.finally(() => streamInflight.delete(cacheKey)).catch(() => {});
  return task;
}

async function resolvePlayableStreamUncached(
  opts: StreamResolutionOptions
): Promise<ResolvedStream | null> {
  const malId = opts.malId ? String(opts.malId) : resolveMalId(opts.anilistId);
  const isDubbed = malId ? isMalIdDubbedInSpanish(malId) : false;

  // 1. Obtener timing markers de AniSkip en paralelo
  const malIdNum = Number(malId) || 0;
  const markersPromise = malIdNum
    ? fetchAniSkipMarkers(malIdNum, opts.episodeNumber)
    : Promise.resolve<TimingMarker[]>([]);

  let streamResult: ResolvedStream | null = null;
  const wantClean = opts.preferredServer === 'clean';
  const forceH264 = opts.codecPreference === 'h264';
  const isDubRequested = opts.preferredAudio === 'latino' || opts.preferredAudio === 'castellano' || opts.preferredAudio === 'ingles';
  const isSubRequested = opts.preferredAudio === 'sub';
  const serverPref: 'fast' | 'clean' = wantClean ? 'clean' : 'fast';

  const expectedKind = (server: 'fast' | 'clean'): MediaAsset['kind'] => server === 'clean' ? 'mp4' : 'hls';
  const onlyRequestedKind = async (
    task: Promise<ResolvedStream | null>,
    server: 'fast' | 'clean',
  ): Promise<ResolvedStream | null> => {
    try {
      const stream = await task;
      if (
        !stream?.asset?.src ||
        stream.asset.kind !== expectedKind(server) ||
        opts.excludeAssetIds?.includes(stream.asset.id) ||
        !(await isStreamAvailable(stream.asset))
      ) return null;
      // El tipo reproducido es la fuente de verdad; los nombres heredados de los
      // scrapers no siempre coinciden con el formato que devolvieron.
      stream.serverType = server;
      return stream;
    } catch {
      return null;
    }
  };
  const tryLat = (d: string, srv: 'fast' | 'clean') =>
    onlyRequestedKind(resolveFromLatanime(malId, opts.title, opts.episodeNumber, d, srv, opts.titleRomaji, opts.format, opts.sourceEpisodeOffset), srv);
  const tryAv1 = (aud: string, srv: 'fast' | 'clean') =>
    onlyRequestedKind(resolveFromAnimeAV1(opts.title, opts.episodeNumber, aud, opts.titleRomaji, srv, opts.format, opts.sourceEpisodeOffset), srv);
  const tryJk = (srv: 'fast' | 'clean' = 'fast') =>
    onlyRequestedKind(resolveFromJKanime(malId, opts.title, opts.episodeNumber, opts.titleRomaji, opts.format, opts.sourceEpisodeOffset), srv);
  const tryMc = (srv: 'fast' | 'clean') =>
    onlyRequestedKind(resolveFromMonosChinos(malId, opts.title, opts.episodeNumber, opts.titleRomaji, srv, opts.format, opts.sourceEpisodeOffset), srv);
  const tryFlv = (srv: 'fast' | 'clean' = 'clean') =>
    onlyRequestedKind(resolveFromAnimeFLV(opts.title, opts.episodeNumber, malId, opts.titleRomaji, opts.format, opts.sourceEpisodeOffset), srv);
  // Anikoto solo entrega HLS: se ofrece en el servidor "fast" y como último recurso.
  const tryAni = (aud: string) =>
    onlyRequestedKind(resolveFromAnikoto(opts.title, opts.episodeNumber, aud, opts.titleRomaji, 'fast', opts.format, opts.sourceEpisodeOffset, opts.codecPreference), 'fast');
  // AniFlow resuelve por ID de AniList y entrega HLS 1080p (Katana → Buzz): va primero.
  const tryFlow = (aud: string) =>
    onlyRequestedKind(resolveFromAniFlow(opts.anilistId, opts.episodeNumber, aud, opts.codecPreference, opts.excludeAssetIds), 'fast');
  // MegaPlay directo por AniList ID entrega HLS multi-calidad (1080p + 360p) + softsubs multi-idioma + JP/EN dub.
  const tryMegaPlayAni = (aud: string) =>
    onlyRequestedKind(resolveFromMegaPlayAni(opts.anilistId, opts.episodeNumber, aud, opts.codecPreference, opts.excludeAssetIds), 'fast');
  // Reanime (FlixCloud HD-2) resuelve por AniList ID con HLS multi-calidad, audio dual JP/EN y softsubs (.ass/.srt).
  const tryReanime = (aud: string) =>
    onlyRequestedKind(resolveFromReanime(opts.anilistId, opts.episodeNumber, aud, opts.codecPreference, opts.excludeAssetIds), 'fast');
  // Anixo (anistream) resuelve directo por AniList ID con HLS 1080p, 9 idiomas .vtt y marcas intro/outro.
  const tryAnixo = (aud: string) =>
    onlyRequestedKind(resolveFromAnixo(opts.anilistId, opts.episodeNumber, aud, opts.codecPreference, opts.excludeAssetIds), 'fast');
  // AniDap (Kite → Yuki → Zuna → Beep) es el respaldo HLS en sub japonés y dub inglés.
  const tryAdp = (aud: string) =>
    onlyRequestedKind(resolveFromAniDap(opts.anilistId, opts.episodeNumber, aud, opts.codecPreference, opts.excludeAssetIds), 'fast');
  // MegaVid (por MAL ID) y GogoAnime (MegaPlay + AniHoshi) refuerzan japonés e inglés con HLS y MP4 R2 con softsubs.
  const tryMegaVid = (aud: string, srv: 'fast' | 'clean') =>
    onlyRequestedKind(resolveFromMegaVid(malId, opts.episodeNumber, aud, srv, opts.codecPreference), srv);
  const tryGogo = (aud: string, srv: 'fast' | 'clean') =>
    onlyRequestedKind(resolveFromGogoAnime(opts.title, opts.episodeNumber, aud, opts.titleRomaji, srv, opts.format, opts.sourceEpisodeOffset, opts.codecPreference), srv);
  // AnimeHeaven solo tiene MP4 en japonés subtitulado en inglés.
  const tryHeaven = () =>
    onlyRequestedKind(resolveFromAnimeHeaven(opts.title, opts.episodeNumber, opts.titleRomaji, opts.format, opts.sourceEpisodeOffset), 'clean');

  // --- A. SOLICITUD EXPLÍCITA DE DOBLAJE (Latino, Castellano o Inglés) ---
  if (isDubRequested) {
    if (opts.preferredAudio === 'ingles') {
      // AniFlow ofrece doblaje inglés real; AniDap, MegaVid, GogoAnime y anikoto quedan de respaldo. Los
      // proveedores en español no deben interpretar "ingles" como su doblaje latino.
      if (!wantClean) {
        // Oleada 1 (directo por AniList ID) y Oleada 2 (respaldos por MAL/slug) en paralelo con prioridad estricta.
        streamResult = await firstResolvedByPriority([
          () => tryFlow('ingles'),
          () => tryMegaPlayAni('ingles'),
          () => tryReanime('ingles'),
          () => tryAnixo('ingles'),
          () => tryAdp('ingles'),
        ]);
        if (!streamResult) {
          streamResult = await firstResolvedByPriority([
            () => tryMegaVid('ingles', 'fast'),
            () => tryGogo('ingles', 'fast'),
            () => tryAni('ingles'),
          ]);
        }
      } else {
        streamResult = await firstResolvedByPriority([
          () => tryMegaVid('ingles', 'clean'),
          () => tryGogo('ingles', 'clean'),
        ]);
      }
    } else if (opts.preferredAudio === 'castellano') {
      // Solo Latanime tiene catálogo específico de castellano; AnimeAV1 y Anikoto nunca deben suplantarlo.
      streamResult = await tryLat('castellano', serverPref);
    } else if (wantClean) {
      if (!forceH264) {
        // Mismo criterio que en SUB: el MP4 1080p de AnimeAV1 gana al MP4 720p de Latanime
        // porque ninguno de los dos cuesta peticiones al Worker.
        streamResult = await tryAv1('latino', 'clean');
        if (!streamResult) streamResult = await tryLat('latino', 'clean');
      } else {
        streamResult = await tryLat('latino', 'clean');
      }
    } else {
      const [av1Res, latRes] = await Promise.allSettled([
        tryAv1('latino', 'fast'),
        tryLat('latino', 'fast'),
      ]);
      streamResult =
        (av1Res.status === 'fulfilled' && av1Res.value) ? av1Res.value :
        (latRes.status === 'fulfilled' && latRes.value) ? latRes.value : null;
    }

    if (streamResult) {
      const markers = await markersPromise;
      // AniSkip manda; si no tiene marcas, se conservan las que dio el proveedor (AniFlow).
      if (markers.length) streamResult.asset.markers = markers;
      streamResult.availableServers = [serverOptionFor(streamResult)];
      if (!streamResult.serverType) {
        streamResult.serverType = streamResult.serverName.includes('Limpio') || streamResult.serverName.includes('Directo') ? 'clean' : 'fast';
      }
      return streamResult;
    }

    // Si se solicitó DUB y no se encontró doblaje, retornar null para que provider.ts maneje la transparencia.
    // ¡NUNCA devolver subtitulado en japonés bajo la etiqueta de doblaje!
    return null;
  }

  // --- B. SOLICITUD EXPLÍCITA DE SUB ESPAÑOL ---
  if (isSubRequested) {
    if (forceH264) {
      if (wantClean) {
        streamResult = await tryMc('clean');
        if (!streamResult) streamResult = await tryMegaVid('sub', 'clean');
        if (!streamResult) streamResult = await tryGogo('sub', 'clean');
        if (!streamResult) streamResult = await tryFlv('clean');
        if (!streamResult) streamResult = await tryHeaven();
      } else {
        streamResult = await firstResolvedByPriority([
          () => tryFlow('sub'),
          () => tryMegaPlayAni('sub'),
          () => tryReanime('sub'),
          () => tryAnixo('sub'),
          () => tryAdp('sub'),
        ]);
        if (!streamResult) {
          streamResult = await firstResolvedByPriority([
            () => tryMegaVid('sub', 'fast'),
            () => tryGogo('sub', 'fast'),
            () => tryJk(),
            () => tryMc('fast'),
          ]);
        }
      }
    } else {
      if (wantClean) {
        // 1080p MP4 primero: AnimeAV1 sirve el mismo episodio en MP4 1920x1080 (AV1)
        // mientras MonosChinos se queda en 720p. Los dos son MP4 directos (0 peticiones
        // al Worker), así que no hay motivo para no quedarse con el de más resolución.
        streamResult = await tryAv1('sub', 'clean');
        if (!streamResult) {
          streamResult = await firstResolvedByPriority([
            () => tryMc('clean'),
            () => tryMegaVid('sub', 'clean'),
            () => tryGogo('sub', 'clean'),
            () => tryFlv('clean'),
            () => tryHeaven(),
          ]);
        }
      } else {
        streamResult = await firstResolvedByPriority([
          () => tryFlow('sub'),
          () => tryMegaPlayAni('sub'),
          () => tryReanime('sub'),
          () => tryAnixo('sub'),
          () => tryAdp('sub'),
        ]);
        if (!streamResult) {
          streamResult = await firstResolvedByPriority([
            () => tryMegaVid('sub', 'fast'),
            () => tryGogo('sub', 'fast'),
            () => tryJk(),
            () => tryAv1('sub', 'fast'),
            () => tryMc('fast'),
            () => tryAni('sub'),
          ]);
        }
      }
    }

    if (streamResult) {
      const markers = await markersPromise;
      // AniSkip manda; si no tiene marcas, se conservan las que dio el proveedor (AniFlow).
      if (markers.length) streamResult.asset.markers = markers;
      streamResult.availableServers = [serverOptionFor(streamResult)];
      if (!streamResult.serverType) {
        streamResult.serverType = streamResult.serverName.includes('Limpio') || streamResult.serverName.includes('Directo') ? 'clean' : 'fast';
      }
      return streamResult;
    }

    // Si se solicitó SUB y no se encontró, retornar null
    return null;
  }

  // --- C. CARGA POR DEFECTO (Ni DUB ni SUB especificado explícitamente) ---
  if (isDubbed) {
    streamResult = await tryLat('latino', serverPref);
    if (!streamResult && !forceH264) streamResult = await tryAv1('latino', serverPref);
  }
  if (!streamResult && serverPref === 'fast') {
    streamResult = await firstResolvedByPriority([
      () => tryFlow('sub'),
      () => tryMegaPlayAni('sub'),
      () => tryReanime('sub'),
      () => tryAnixo('sub'),
      () => tryAdp('sub'),
    ]);
  }
  if (!streamResult && serverPref === 'fast') {
    streamResult = await firstResolvedByPriority([
      () => tryMegaVid('sub', 'fast'),
      () => tryGogo('sub', 'fast'),
      () => tryJk('fast'),
    ]);
  }
  if (!streamResult) streamResult = await tryMc(serverPref);
  if (!streamResult && serverPref === 'clean') {
    streamResult = await firstResolvedByPriority([
      () => tryMegaVid('sub', 'clean'),
      () => tryGogo('sub', 'clean'),
      () => tryFlv('clean'),
      () => tryHeaven(),
    ]);
  }
  if (!streamResult && serverPref === 'fast') streamResult = await tryAni(isDubbed ? 'latino' : 'sub');

  // --- E. Inyectar marcas AniSkip y lista de servidores disponibles ---
  if (streamResult) {
    const markers = await markersPromise;
    // AniSkip manda; si no tiene marcas, se conservan las que dio el proveedor (AniFlow).
    if (markers.length) streamResult.asset.markers = markers;
    streamResult.availableServers = [serverOptionFor(streamResult)];
    if (!streamResult.serverType) {
      streamResult.serverType = streamResult.serverName.includes('Limpio') || streamResult.serverName.includes('Directo') ? 'clean' : 'fast';
    }
  }

  return streamResult;
}
