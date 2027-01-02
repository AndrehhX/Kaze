"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { LayoutGroup, motion } from "motion/react";
import * as DM from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Coffee, HardDrive, Info, Keyboard, MonitorPlay, Play, Popcorn, Radio, Search, Server, Volume2 } from "lucide-react";
import { useState, useEffect, useRef, useCallback } from "react";
import type { PlaybackGrant, ServerOption } from "@/lib/media/types";
import { UseCustomSubtitleUploader } from "@/components/anime/request-anime";
import { Player } from "./player";
import { useSettings } from "@/stores/settings";
import { useProgress } from "@/stores/progress";
import { useKazeMotion } from "@/lib/motion";
import { DemoBadge, ErrorPanel, Skeleton } from "@/components/ui/primitives";
import { cn, formatDuration } from "@/lib/utils";
import { CODEC_PREF_KEY, initialCodecPreference, type CodecPreference } from "@/lib/media/codec-preference";
import { Dialog } from "@/components/ui/dialog";
import { EpisodeComments } from "@/components/social/episode-comments";
import { PLAYBACK_REASONS, ReportButton } from "@/components/social/report";

export async function requestGrant(
  seriesId: string,
  episodeId: string,
  preferredAudio?: "latino" | "ingles" | "sub",
  preferredServer?: "fast" | "clean",
  codecPreference?: "av1" | "h264"
): Promise<PlaybackGrant> {
  const payload = {
    seriesId,
    episodeId,
    ...(preferredAudio ? { preferredAudio } : {}),
    ...(preferredServer ? { preferredServer } : {}),
    ...(codecPreference ? { codecPreference } : {}),
  };

  // Intentar obtener la sesión de streaming con tolerancia activa a cold-starts de Serverless.
  // Se usa POST (igual que la app Android): Cloudflare no cachea POST, así que tras un
  // despliegue nunca se sirve una sesión vieja con un stream ya caducado.
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(`/api/playback/session`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.grant) {
        return body.grant as PlaybackGrant;
      }
      // Errores de cliente definitivos (404 no encontrado, 403 prohibido, 401 autenticación)
      if (res.status === 404 || res.status === 403 || res.status === 401) {
        throw Object.assign(new Error(body?.error ?? "Reproducción no disponible"), { status: res.status, reason: body?.reason });
      }
      // Error 502/503/504 o caída temporal: reintentar con espera progresiva
      if (attempt < maxAttempts) {
        const delay = Math.min(attempt * 1500, 4000);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw Object.assign(new Error(body?.error ?? "El servidor de streaming tardó en responder. Reintentando..."), { status: res.status, reason: body?.reason });
    } catch (err: unknown) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 404 || status === 403 || status === 401) throw err;
      if (attempt < maxAttempts) {
        const delay = Math.min(attempt * 1500, 4000);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }
  throw new Error("No se pudo iniciar la reproducción");
}

export function usePlaybackGrant(
  seriesId: string,
  episodeId: string,
  preferredAudio?: "latino" | "ingles" | "sub",
  preferredServer?: "fast" | "clean",
  codecPreference?: "av1" | "h264"
) {
  return useQuery({
    queryKey: ["grant", seriesId, episodeId, preferredAudio, preferredServer, codecPreference],
    queryFn: () => requestGrant(seriesId, episodeId, preferredAudio, preferredServer, codecPreference),
    enabled: Boolean(seriesId && episodeId),
    staleTime: 60 * 60_000,
    placeholderData: (previousData) => previousData,
    // 401/403/404 son respuestas definitivas: reintentarlas solo alarga la espera
    // (y repite scraping en el servidor) cuando el episodio no tiene fuente.
    retry: (failureCount, error) => {
      const status = (error as { status?: number } | null)?.status;
      if (status === 401 || status === 403 || status === 404) return false;
      return failureCount < 2;
    },
    retryDelay: (attempt) => Math.min(attempt * 2000, 5000),
  });
}

const SHORTCUTS: [string, string][] = [
  ["Espacio / K", "Reproducir o pausar"],
  ["J / L", "Retroceder / avanzar 10s"],
  ["← / →", "Retroceder / avanzar 5s"],
  ["↑ / ↓", "Volumen"],
  ["M", "Silenciar"],
  ["C", "Subtítulos"],
  ["F", "Pantalla completa"],
  ["T", "Modo teatro"],
  ["I", "Picture-in-picture"],
  ["Shift + N / P", "Siguiente / episodio previo"],
  ["0–9", "Saltar a 0–90%"],
];

let nextPlayback: { key: string; expiresAt: number } | null = null;

export function WatchClient({ seriesId, episodeId }: { seriesId: string; episodeId: string }) {
  const router = useRouter();
  const episodeKey = `${seriesId}:${episodeId}`;
  const [startedEpisode, setStartedEpisode] = useState<string | null>(null);
  const started = startedEpisode === episodeKey;
  const [preferredAudio, setPreferredAudio] = useState<"latino" | "ingles" | "sub">("latino");
  const [epQuery, setEpQuery] = useState("");
  // null = sin elección explícita: se reproduce el servidor de más calidad y los
  // botones se marcan según lo que de verdad se esté reproduciendo.
  const [preferredServer, setPreferredServer] = useState<"fast" | "clean" | null>(null);
  // H.264 en Apple (sin AV1 por hardware) o si la persona eligió "compatible"
  // porque su equipo mostraba la imagen en verde con AV1.
  const [codecPreference, setCodecPreference] = useState<CodecPreference>(() =>
    typeof window === "undefined" ? "av1" : initialCodecPreference(window.localStorage.getItem(CODEC_PREF_KEY), window.navigator)
  );
  const chooseCodec = useCallback((next: CodecPreference) => {
    setCodecPreference(next);
    try {
      window.localStorage.setItem(CODEC_PREF_KEY, next);
    } catch {
      // Sin almacenamiento: la elección dura solo esta sesión.
    }
  }, []);
  const { data: grant, isLoading, isPlaceholderData, error, refetch } = usePlaybackGrant(
    seriesId,
    episodeId,
    preferredAudio,
    preferredServer ?? undefined,
    codecPreference
  );
  const theater = useSettings((s) => s.player.theater);
  const setPlayerPrefs = useSettings((s) => s.setPlayer);

  // Opciones de servidor REALES de este episodio (cada anime, episodio y audio
  // resuelve distinto): solo se muestran las que de verdad tienen fuente, con su
  // resolución verdadera. Si solo hay una, solo se pinta una.
  const actualQuality = grant?.serverName?.match(/\b(\d{3,4})p\b/i)?.[0];
  const actualKind = grant?.asset.kind;
  const fallbackServerId = grant?.currentServer ?? (actualKind === "mp4" ? "clean" : "fast");
  const serverOptions: ServerOption[] = grant?.availableServers?.length
    ? grant.availableServers
    : grant
      ? [{
          id: fallbackServerId,
          name: actualQuality ?? "Fuente actual",
          badge: actualKind === "mp4" ? "MP4" : "HLS",
          description: actualQuality ? "Resolución informada por la fuente" : "La resolución no está verificada",
          verified: false,
        }]
      : [];
  const fallbackOption: ServerOption = {
    id: grant?.currentServer ?? "clean",
    name: "Fuente actual",
    badge: actualKind === "mp4" ? "MP4" : "HLS",
    description: "La resolución no está verificada",
    verified: false,
  };
  const activeServerId =
    (preferredServer && serverOptions.some((o) => o.id === preferredServer) ? preferredServer : null) ??
    grant?.currentServer ??
    serverOptions[0]?.id ??
    fallbackOption.id;
  const activeServerOption = serverOptions.find((o) => o.id === activeServerId) ?? serverOptions[0] ?? fallbackOption;

  const items = useProgress((s) => s.items);
  const { m, reduced } = useKazeMotion();
  const [help, setHelp] = useState(false);
  const activeEpRef = useRef<HTMLLIElement | null>(null);
  const trackedPlayedEpisodes = useRef<Set<string>>(new Set());
  const trackedCompletedEpisodes = useRef<Set<string>>(new Set());

  useEffect(() => {
    const intent = nextPlayback;
    if (intent?.key !== episodeKey) return;
    const frame = requestAnimationFrame(() => {
      if (nextPlayback !== intent) return;
      nextPlayback = null;
      if (intent.expiresAt > Date.now()) setStartedEpisode(episodeKey);
    });
    return () => cancelAnimationFrame(frame);
  }, [episodeKey]);

  const handleFirstPlay = useCallback(() => {
    const episodeKey = `${seriesId}:${episodeId}`;
    if (trackedPlayedEpisodes.current.has(episodeKey)) return;
    trackedPlayedEpisodes.current.add(episodeKey);

    const animeTitle = grant?.series.title || "Anime";
    const animeId = grant?.series.id || seriesId;
    const epNum = grant?.episode.number ?? (Number(episodeId) || 1);
    const audioLabel =
      preferredAudio === "latino"
        ? "Doblaje español"
        : preferredAudio === "ingles"
          ? "Doblaje inglés"
          : "Sub español";
    const serverLabel = (preferredServer ?? grant?.currentServer ?? "clean") === "fast" ? "HLS" : "MP4 Directo";

    try {
      window.umami?.track("episodio_reproducido", {
        anime: animeTitle,
        animeId,
        episodio: epNum,
        audio: audioLabel,
        servidor: serverLabel,
      });
    } catch {
      // Ignorar silenciosamente si la telemetría falla
    }
  }, [seriesId, episodeId, grant, preferredAudio, preferredServer]);

  const handleComplete = useCallback(() => {
    const episodeKey = `${seriesId}:${episodeId}`;
    if (trackedCompletedEpisodes.current.has(episodeKey)) return;
    trackedCompletedEpisodes.current.add(episodeKey);

    const animeTitle = grant?.series.title || "Anime";
    const animeId = grant?.series.id || seriesId;
    const epNum = grant?.episode.number ?? (Number(episodeId) || 1);
    const audioLabel =
      preferredAudio === "latino"
        ? "Doblaje español"
        : preferredAudio === "ingles"
          ? "Doblaje inglés"
          : "Sub español";
    const serverLabel = (preferredServer ?? grant?.currentServer ?? "clean") === "fast" ? "HLS" : "MP4 Directo";

    try {
      window.umami?.track("episodio_completado", {
        anime: animeTitle,
        animeId,
        episodio: epNum,
        audio: audioLabel,
        servidor: serverLabel,
      });
    } catch {
      // Ignorar silenciosamente si la telemetría falla
    }
  }, [seriesId, episodeId, grant, preferredAudio, preferredServer]);

  const handleAdaptToH264 = useCallback(() => {
    chooseCodec("h264");
  }, [chooseCodec]);

  // iOS/iPadOS ya se detecta en el estado inicial de codecPreference (no hace falta un efecto).

  useEffect(() => {
    if (activeEpRef.current) {
      activeEpRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [episodeId, grant]);

  if (error) {
    const errorStatus = (error as { status?: number }).status;
    const unavailable = errorStatus === 404 || errorStatus === 403;
    return (
      <div className="container-k pt-10">
        <ErrorPanel
          title={unavailable ? "Este episodio no está disponible" : "No se pudo iniciar la reproducción"}
          message={unavailable ? "Todavía no hay una fuente disponible para este episodio. Prueba otro episodio o vuelve más tarde." : (error as Error).message}
          onRetry={() => refetch()}
        />
      </div>
    );
  }

  const rememberPlayback = (nextSeries: string, nextEpisode: string) => {
    if (started) nextPlayback = { key: `${nextSeries}:${nextEpisode}`, expiresAt: Date.now() + 30_000 };
  };
  const go = (id: string) => {
    rememberPlayback(seriesId, id);
    router.push(`/watch/${seriesId}/${id}`);
  };
  const poster = grant?.episode.thumbnail || grant?.series.banner || grant?.series.cover;

  return (
    <LayoutGroup>
      <div className={cn("overflow-x-clip pt-4 transition-colors duration-500", theater && "bg-black/40")}>
        <div className={cn("mx-auto grid gap-6", theater ? "max-w-[1800px] px-0 sm:px-4" : "container-k lg:grid-cols-[1fr_340px]")}>
          <motion.div layout={!reduced} transition={m.spring} className="min-w-0">
            {isLoading || isPlaceholderData || !grant || grant.episode.id !== episodeId ? (
              // data-fs-player: si la página está en pantalla completa, el hueco del reproductor la
              // ocupa entera también mientras carga el episodio siguiente.
              <div data-fs-player className="aspect-video w-full">
                <Skeleton className="h-full w-full !rounded-[var(--k-radius-panel)]" />
              </div>
            ) : !started ? (
              <div data-fs-player className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-[var(--k-radius-panel)] bg-elevated">
                {poster && (
                  <Image src={poster} alt="" fill sizes="(max-width: 1024px) 100vw, 75vw" className="object-cover" />
                )}
                <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.34),transparent_64%)]" />
                <button
                  type="button"
                  aria-label="Reproducir episodio"
                  onClick={() => setStartedEpisode(episodeKey)}
                  className="group relative inline-flex flex-col items-center gap-2.5 rounded-2xl p-2.5 text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                >
                  <motion.span
                    initial={reduced ? false : { scale: 0.82, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={m.spring}
                    className="relative grid size-16 place-items-center rounded-full bg-black/35 shadow-[0_4px_24px_rgba(0,0,0,0.24)] sm:size-20"
                  >
                    <svg aria-hidden="true" viewBox="0 0 80 80" className="pointer-events-none absolute inset-0 size-full -rotate-90 text-white/75">
                      <motion.circle
                        cx="40" cy="40" r="38"
                        fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round"
                        initial={reduced ? false : { pathLength: 0 }}
                        animate={{ pathLength: 1 }}
                        transition={{ duration: 0.55, ease: "easeOut" }}
                      />
                    </svg>
                    <Play aria-hidden="true" className="ml-0.5 size-7 fill-current motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-110 motion-safe:group-active:scale-95 sm:size-9" />
                  </motion.span>
                  <span className="text-sm font-semibold [text-shadow:0_1px_5px_black,0_2px_12px_black]">Reproducir</span>
                </button>
              </div>
            ) : (
              <Player
                key={grant.episode.id}
                grant={grant}
                onNavigateEpisode={go}
                onAdaptCodec={handleAdaptToH264}
                isAdaptedCodec={codecPreference === "h264"}
                onFirstPlay={handleFirstPlay}
                onComplete={handleComplete}
              />
            )}
            {grant && (
              <div className={cn("mt-3", theater && "container-k")}>
                {/* Selector compacto de Audio, Códec y Servidores debajo del reproductor */}
                <div className="relative mb-4 rounded-2xl border border-line bg-surface/85 p-3 backdrop-blur shadow-sm space-y-2.5">
                  <span className="absolute right-2.5 top-2.5 z-10">
                    <ReportButton
                      floating
                      targetType="playback"
                      targetId={`${seriesId}:${episodeId}`}
                      label="Reportar problema"
                      title="Reportar un problema de reproducción"
                      description="Es privado: solo lo ve el staff. Cuéntanos qué falla (y en qué anime/episodio) y lo revisamos."
                      reasons={PLAYBACK_REASONS}
                      context={{
                        anime: grant.series.title,
                        anilistId: grant.series.anilistId,
                        episodio: grant.episode.number,
                        servidor: grant.serverName,
                        audio: grant.audioLanguage,
                        pistas_sub: grant.asset.subtitles.length,
                        resolucion: grant.availableServers?.[0]?.name,
                        codec: codecPreference,
                        navegador: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 140) : "",
                      }}
                    />
                  </span>
                  {/* Fila 1: Idioma de Audio y Códec en una sola fila en escritorio */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pr-9">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted">
                        <Volume2 className="size-3.5 text-primary" /> Audio:
                      </span>
                      <div className="flex w-full sm:inline-flex sm:w-auto gap-1 rounded-xl bg-elevated p-1 border border-line">
                        <button
                          type="button"
                          onClick={() => {
                            setPreferredAudio("latino");
                            setPlayerPrefs({ subtitleLang: null });
                          }}
                          className={cn(
                            "flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap",
                            preferredAudio === "latino"
                              ? "[background:var(--k-btn-bg)] text-[var(--k-btn-fg)] shadow-sm"
                              : "text-muted hover:text-fg"
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "rounded px-1 py-px font-mono text-[0.625rem] font-bold leading-none",
                              preferredAudio === "latino" ? "bg-black/20 text-current" : "bg-surface text-muted border border-line/70"
                            )}
                          >
                            ES
                          </span>
                          <span className="sm:hidden">Español</span>
                          <span className="hidden sm:inline">Doblaje español</span>
                          {grant.isDubbedAvailable === false && (
                            <span className="hidden sm:inline text-[0.625rem] font-mono px-1 rounded bg-black/20 opacity-90">
                              Sin doblaje
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPreferredAudio("ingles");
                            setPlayerPrefs({ subtitleLang: "en" });
                          }}
                          disabled={grant.isEnglishDubAvailable === false}
                          title={grant.isEnglishDubAvailable === true ? "Doblaje inglés disponible" : grant.isEnglishDubAvailable === false ? "No hay una fuente inglesa verificada" : "Se comprobará al elegirlo"}
                          className={cn(
                            "flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap",
                            preferredAudio === "ingles"
                              ? "[background:var(--k-btn-bg)] text-[var(--k-btn-fg)] shadow-sm"
                              : grant.isEnglishDubAvailable === false
                                ? "cursor-not-allowed text-muted/65 opacity-65"
                                : "text-muted hover:text-fg"
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "rounded px-1 py-px font-mono text-[0.625rem] font-bold leading-none",
                              preferredAudio === "ingles" ? "bg-black/20 text-current" : "bg-surface text-muted border border-line/70"
                            )}
                          >
                            EN
                          </span>
                          <span className="sm:hidden">Inglés</span>
                          <span className="hidden sm:inline">Doblaje inglés</span>
                          {grant.isEnglishDubAvailable === false && (
                            <>
                              <span className="hidden sm:inline text-[0.625rem] font-mono">No disponible</span>
                              <span className="sm:hidden text-[0.5625rem] font-mono" aria-hidden="true">No</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label="Japonés original con subtítulos seleccionables"
                          onClick={() => {
                            setPreferredAudio("sub");
                            setPlayerPrefs({ subtitleLang: "es" });
                          }}
                          className={cn(
                            "flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap",
                            preferredAudio === "sub"
                              ? "[background:var(--k-btn-bg)] text-[var(--k-btn-fg)] shadow-sm"
                              : "text-muted hover:text-fg"
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "rounded px-1 py-px font-mono text-[0.625rem] font-bold leading-none",
                              preferredAudio === "sub" ? "bg-black/20 text-current" : "bg-surface text-muted border border-line/70"
                            )}
                          >
                            JP
                          </span>
                          <span className="sm:hidden">Sub</span>
                          <span className="hidden sm:inline">Japonés sub</span>
                        </button>
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2 text-xs"
                      title="Si ves la imagen en verde o en negro con sonido, cambia a H.264."
                    >
                      <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-muted">
                        <MonitorPlay className="size-3.5 text-primary" /> Códec:
                      </span>
                      <MenuSelect
                        ariaLabel="Códec de video"
                        value={codecPreference}
                        onChange={(value) => chooseCodec(value as CodecPreference)}
                        options={[
                          { value: "av1", label: "Automático" },
                          { value: "h264", label: "H.264 (compatible)" },
                        ]}
                      />
                    </div>
                  </div>

                  {/* Fila 2: Selector de Servidor (solo opciones reales de este episodio) */}
                  <div className="pt-2.5 border-t border-line/60 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted">
                        <Server className="size-3.5 text-primary" /> Servidor:
                      </span>
                      <div className="flex w-full sm:inline-flex sm:w-auto gap-1 rounded-xl bg-elevated p-1 border border-line">
                        {serverOptions.map((option) => {
                          const isActive = activeServerId === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              title={option.verified === false ? `${option.description} · Resolución anunciada por el proveedor, sin verificar` : option.description}
                              onClick={() => setPreferredServer(option.id)}
                              className={cn(
                                "flex flex-1 sm:flex-none items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap",
                                isActive
                                  ? "[background:var(--k-btn-bg)] text-[var(--k-btn-fg)] shadow-sm"
                                  : "text-muted hover:text-fg"
                              )}
                            >
                              {option.id === "clean"
                                ? <HardDrive className="size-3.5 shrink-0 opacity-90" aria-hidden />
                                : <Radio className="size-3.5 shrink-0 opacity-90" aria-hidden />}
                              <span>
                                {option.name}
                                {option.verified === false && <span className="opacity-75">†</span>}
                              </span>
                              <span
                                className={cn(
                                  "text-[0.625rem] font-mono px-1.5 py-0.5 rounded leading-none",
                                  isActive ? "bg-black/20 text-current" : "bg-surface/80 text-muted border border-line/50"
                                )}
                              >
                                {option.badge}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {serverOptions.some((option) => option.verified === false) && (
                        <span className="text-[0.6875rem] text-muted">† resolución anunciada, sin verificar</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[0.75rem] text-muted">
                      <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>
                        Activo:{" "}
                        <strong className="text-fg">
                          {activeServerOption.name}
                          {activeServerOption.verified === false && <span className="opacity-60">†</span>} {activeServerOption.badge}
                        </strong>
                      </span>
                      {/hardsub/i.test(grant.serverName ?? "") && (
                        <span
                          className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-amber-300"
                          title="Los subtítulos vienen incrustados en el video: no se pueden cambiar"
                        >
                          Subs integrados
                        </span>
                      )}
                    </div>
                  </div>

                  {(preferredAudio === "latino" || preferredAudio === "ingles") && grant.audioLanguage === "ja" && (
                    <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-xs text-amber-300">
                      <Info className="size-4 shrink-0 text-amber-400" />
                      <span>
                        Este episodio no cuenta con doblaje en el idioma seleccionado. Se está reproduciendo en versión japonesa subtitulada.
                      </span>
                    </div>
                  )}
                </div>

                {/* Banner publicitario respetuoso debajo del reproductor */}

                <div className="flex flex-wrap items-center gap-2">
                  {grant.series.demo && <DemoBadge />}
                  <span className="k-label text-muted truncate max-w-full">
                    {grant.series.title} · Episodio {grant.episode.number}
                  </span>
                </div>
                <h1 className="font-display mt-2 text-section break-words">{grant.episode.title}</h1>
                <p className="mt-2 max-w-3xl text-sm text-muted">{grant.episode.synopsis}</p>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Link href={`/watch-parties?series=${seriesId}&episode=${grant.episode.id}`} className="k-btn k-btn-outline k-btn-sm">
                    <Popcorn className="size-4" aria-hidden /> Ver juntos
                  </Link>
                  <button className="k-btn k-btn-ghost k-btn-sm" onClick={() => setHelp(true)}>
                    <Keyboard className="size-4" aria-hidden /> Atajos
                  </button>
                  <Link href="/apoyar"
                    className="k-btn k-btn-ghost k-btn-sm border border-line/60 hover:bg-elevated text-xs gap-1.5"
                    title="Apoya KAZE: ayuda a pagar el servidor"
                  >
                    <Coffee className="size-3.5 text-[#FF5E5B]" aria-hidden />
                    <span>Apoyar servidor</span>
                  </Link>
                </div>
                <p className="mt-5 text-xs text-muted">
                  {grant.series.license.attribution}{" "}
                  {grant.series.license.url ? (
                    <a className="underline" href={grant.series.license.url} target="_blank" rel="noreferrer">
                      {grant.series.license.name}
                    </a>
                  ) : (
                    <span>{grant.series.license.name}</span>
                  )}
                </p>

                {/* Comentarios del episodio, compartidos (Supabase); en series demo siguen siendo locales */}
                <EpisodeComments
                  seriesId={grant.series.anilistId ? String(grant.series.anilistId) : seriesId}
                  episodeId={grant.episode.id}
                  episodeNumber={grant.episode.number}
                  animeTitle={grant.series.title}
                  cover={grant.series.cover}
                />
              </div>
            )}
          </motion.div>

          {!theater && (
            <motion.aside
              initial={reduced ? false : { opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={m.spring}
              className="min-w-0 lg:sticky lg:top-20 lg:self-start"
            >
              <div className="k-card flex flex-col p-4 max-h-[calc(100vh-6.5rem)]">
                <div className="shrink-0 pb-3 border-b border-line/60">
                  <div className="flex items-center justify-between gap-2">
                    <p className="k-label text-muted truncate">{grant?.series.title ?? "Episodios"}</p>
                    <span className="text-[0.6875rem] font-mono text-muted bg-elevated px-2 py-0.5 rounded-full border border-line shrink-0">
                      {(grant?.episodes ?? []).length} eps
                    </span>
                  </div>
                  {grant?.series.titleJp && (
                    <p className="k-jp text-xs text-muted truncate mt-0.5" lang="ja">
                      {grant.series.titleJp}
                    </p>
                  )}
                  {(grant?.episodes ?? []).length > 6 && (
                    <div className="relative mt-2.5">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" aria-hidden />
                      <input
                        type="search"
                        value={epQuery}
                        onChange={(e) => setEpQuery(e.target.value)}
                        placeholder="Buscar ep. o título…"
                        aria-label="Buscar episodio en la lista"
                        className="k-input w-full !pl-8 !py-1.5 text-xs"
                      />
                    </div>
                  )}
                </div>
                <ol className="mt-3 space-y-1.5 overflow-y-auto pr-1 flex-1 max-h-[580px] scrollbar-thin">
                  {(grant?.episodes ?? [])
                    .filter((ep) => {
                      const q = epQuery.trim().toLowerCase();
                      if (!q) return true;
                      return String(ep.number).includes(q) || (ep.title ?? "").toLowerCase().includes(q);
                    })
                    .map((ep) => {
                    const p = items[`${seriesId}::${ep.id}`];
                    const active = ep.id === episodeId;
                    return (
                      <li key={ep.id} ref={active ? activeEpRef : undefined}>
                        <Link
                          href={`/watch/${seriesId}/${ep.id}`}
                          onClick={(event) => {
                            if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) rememberPlayback(seriesId, ep.id);
                          }}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex items-center gap-3 rounded-[min(var(--k-radius-btn),12px)] p-2 transition-colors hover:bg-[var(--k-btn-ghost)]",
                            active && "bg-primary/15 ring-1 ring-primary/40"
                          )}
                        >
                          {ep.thumbnail ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={ep.thumbnail} alt="" loading="lazy" className="aspect-video w-24 shrink-0 rounded-[min(var(--k-radius-card),8px)] object-cover bg-elevated" referrerPolicy="no-referrer" />
                          ) : (
                            <span className="grid aspect-video w-24 shrink-0 place-items-center rounded-[min(var(--k-radius-card),8px)] bg-gradient-to-br from-primary/40 to-accent/30">
                              <span className="k-outline-num text-2xl">{String(ep.number).padStart(2, "0")}</span>
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{ep.title}</span>
                            <span className="block text-xs text-muted">
                              {formatDuration(ep.duration)}
                              {p?.completed ? " · Visto" : p ? ` · ${formatDuration(p.position)}` : ""}
                            </span>
                            {p && (p.completed || p.position > 0) && (
                              <span className="mt-1 block h-0.5 overflow-hidden rounded bg-line">
                                <span className="block h-full bg-primary" style={{ width: `${p.completed ? 100 : (p.position / Math.max(1, p.duration)) * 100}%` }} />
                              </span>
                            )}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ol>
                {grant?.nextSeason && (
                  <div className="mt-3 pt-3 border-t border-line/60">
                    <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-primary">Siguiente Temporada</span>
                    <Link
                      href={`/watch/${grant.nextSeason.id}/1`}
                      onClick={(event) => {
                        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) rememberPlayback(grant.nextSeason!.id, "1");
                      }}
                      className="mt-1.5 flex items-center gap-3 rounded-[min(var(--k-radius-btn),12px)] p-2 transition-colors hover:bg-elevated border border-line bg-surface/50 group"
                    >
                      {grant.nextSeason.cover ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={grant.nextSeason.cover} alt="" className="aspect-square w-11 shrink-0 rounded-lg object-cover bg-elevated" referrerPolicy="no-referrer" />
                      ) : (
                        <span className="grid aspect-square w-11 shrink-0 place-items-center rounded-lg bg-primary/20 text-primary font-bold text-xs">
                          SEQ
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold group-hover:text-primary transition-colors">{grant.nextSeason.title}</span>
                        <span className="block text-[0.6875rem] text-muted">Comenzar desde el Episodio 1 →</span>
                      </div>
                    </Link>
                  </div>
                )}
              </div>
            </motion.aside>
          )}
        </div>
      </div>

      <Dialog open={help} onOpenChange={setHelp} title="Atajos de teclado" description="Haz foco en el reproductor (clic o Tab).">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 px-5 pb-6 pt-2 text-sm">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt>
                <kbd className="rounded border border-line px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
              </dt>
              <dd className="text-muted">{v}</dd>
            </div>
          ))}
        </dl>
      </Dialog>
    </LayoutGroup>
  );
}

/** Select con menú propio (Radix) para no depender del desplegable nativo del sistema. */
function MenuSelect({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  const current = options.find((option) => option.value === value) ?? options[0];
  return (
    <DM.Root>
      <DM.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className="flex items-center gap-2 rounded-lg border border-line bg-elevated px-2.5 py-1.5 text-xs font-semibold text-fg outline-none transition-colors hover:border-accent focus-visible:border-accent"
        >
          {current?.label}
          <ChevronDown className="size-3.5 opacity-70" aria-hidden />
        </button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content
          align="start"
          sideOffset={6}
          className="z-50 min-w-52 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-xl"
        >
          {options.map((option) => (
            <DM.Item
              key={option.value}
              onSelect={() => onChange(option.value)}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-muted outline-none data-[highlighted]:bg-elevated data-[highlighted]:text-fg"
            >
              {option.label}
              {option.value === value && <Check className="ml-auto size-3.5 text-primary" aria-hidden />}
            </DM.Item>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}
