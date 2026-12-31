"use client";

/* eslint-disable react-hooks/immutability, react-hooks/set-state-in-effect -- the player drives imperative browser media APIs (HTMLVideoElement, hls.js, TextTrack) from effects and handlers by design. */

import { EndCard } from "@/components/player/end-card";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  Captions,
  Check,
  ChevronRight,
  Gauge,
  ImageIcon,
  ListVideo,
  Loader2,
  Maximize,
  Cast,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  RotateCcw,
  Settings2,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { toast } from "sonner";
import type { PlaybackGrant, TimingMarker } from "@/lib/media/types";
import { useSettings } from "@/stores/settings";
import { useProgress, isEffectivelyComplete } from "@/stores/progress";
import { useLibrary } from "@/stores/library";
import { useAuth } from "@/stores/auth";
import type { MediaSnapshot } from "@/lib/library/types";
import { clamp, cn, formatDuration } from "@/lib/utils";
import { useKazeMotion } from "@/lib/motion";
import { useHls } from "./use-hls";
import { activeCues, CAPTION_COLORS, CAPTION_SIZES, cueText, parseVttCues, type Cue } from "./captions";
import { enhanceSupported, useEnhance, webgpuAvailable } from "./enhance";
import { DEFAULT_PICTURE, PICTURE_PRESETS, pictureFilter, pictureValues, type EnhanceMode, type PicturePrefs } from "@/lib/player/picture";

export type PlayerSync = {
  /** Guests cannot play/pause/seek; the host's state drives them. */
  locked: boolean;
  onLocalAction?: (a: { type: "play" | "pause" | "seek"; position: number }) => void;
  banner?: ReactNode;
};

type Props = {
  grant: PlaybackGrant;
  onNavigateEpisode?: (episodeId: string) => void;
  onVideo?: (v: HTMLVideoElement | null) => void;
  sync?: PlayerSync;
  autoPlay?: boolean;
  /** Persist watch progress (disabled for watch-party guests is not needed; always on). */
  persist?: boolean;
  onAdaptCodec?: () => void;
  isAdaptedCodec?: boolean;
  onEnded?: () => void;
  onFirstPlay?: () => void;
  onComplete?: () => void;
  /** Pistas de subtítulos reales del episodio (para que la página no invente opciones). */
  onTracks?: (tracks: { id: string; label: string; lang: string }[]) => void;
};

type Menu = null | "root" | "quality" | "speed" | "subs" | "audio" | "caption-style" | "picture";
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function Player({
  grant,
  onNavigateEpisode,
  onVideo,
  sync,
  autoPlay = true,
  persist = true,
  onAdaptCodec,
  isAdaptedCodec,
  onEnded: onEndedProp,
  onFirstPlay,
  onComplete,
  onTracks,
}: Props) {
  const asset = grant.asset;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const ambientRef = useRef<HTMLCanvasElement>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [isAdapting, setIsAdapting] = useState(false);
  const isAdaptedRef = useRef(Boolean(isAdaptedCodec));
  const adaptingSrcRef = useRef<string | null>(null);
  useEffect(() => {
    isAdaptedRef.current = Boolean(isAdaptedCodec);
  }, [isAdaptedCodec]);
  const hasTriggeredFirstPlay = useRef(false);
  const hasTriggeredComplete = useRef(false);

  const handleCodecError = useCallback(() => {
    if (onAdaptCodec && !isAdaptedRef.current) {
      adaptingSrcRef.current = asset.src;
      setIsAdapting(true);
      onAdaptCodec();
    }
  }, [onAdaptCodec, asset.src]);

  const { state: hs, setLevel, setAudio, setHlsSubtitle, hls } = useHls(video, asset, retryKey, handleCodecError);
  useEffect(() => {
    onTracks?.(hs.subtitleTracks.map((track) => ({ id: track.id, label: track.label, lang: track.lang })));
  }, [hs.subtitleTracks, onTracks]);
  const prefs = useSettings((s) => s.player);
  const prefsHydrated = useSettings((s) => s.hydrated);
  const setPrefs = useSettings((s) => s.setPlayer);
  const lastNonZeroVolumeRef = useRef(prefs.volume > 0.01 ? prefs.volume : 0.9);
  const saveProgress = useProgress((s) => s.save);
  const { reduced, theme } = useKazeMotion();

  const authUser = useAuth((s) => s.user);
  const authStatus = useAuth((s) => s.status);
  const isLoggedIn = authStatus === "signed-in" && Boolean(authUser);
  const [showAuthGate, setShowAuthGate] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(asset.duration);
  const [buffered, setBuffered] = useState<[number, number][]>([]);
  const [waiting, setWaiting] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<Menu>(null);
  // "Mejorar imagen" (Anime4K): canvas encima del video, solo mientras está activado.
  const [enhCanvas, setEnhCanvas] = useState<HTMLCanvasElement | null>(null);
  const [enhActive, setEnhActive] = useState(false);
  const enhanceMode: EnhanceMode = prefs.enhance ?? "off";
  const picture: PicturePrefs = prefs.picture ?? DEFAULT_PICTURE;
  const videoFilter = pictureFilter(picture);
  // Un MP4 servido directo por el CDN de origen no manda CORS, así que el <video> no puede
  // llevar `crossOrigin="anonymous"` (si lo lleva, el navegador exige CORS y el CDN lo rechaza).
  // Sin CORS el fotograma "mancha" el canvas y Anime4K no puede leerlo.
  const frameAccessible = !(asset.direct && asset.kind === "mp4");
  useEnhance(video, enhanceMode === "off" || !frameAccessible ? null : enhCanvas, enhanceMode, (st) => {
    setEnhActive(st.active);
    // Estadísticas (beta): qué red le tocó a cada equipo y por qué se baja o se apaga.
    if (st.active && st.net && !st.code) window.umami?.track("mejora_imagen_activa", { modo: enhanceMode, red: st.net });
    if (st.code) window.umami?.track(st.active ? "mejora_imagen_baja" : "mejora_imagen_apagada", { modo: enhanceMode, motivo: st.code, red: st.net ?? null });
    if (!st.active && st.reason) {
      toast(st.reason);
      setPrefs({ enhance: "off" });
    } else if (st.reason) toast(st.reason);
  }, frameAccessible);
  const [fullscreen, setFullscreen] = useState(false);
  const [pip, setPip] = useState(false);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [subId, setSubId] = useState<string | null>(null);
  const [subDelay, setSubDelay] = useState(0);
  const [cues, setCues] = useState<Cue[]>([]);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [sidecarBlobs, setSidecarBlobs] = useState<Record<string, string>>({});
  const sidecarCacheRef = useRef<Map<string, { blobUrl: string; cues: Cue[] }>>(new Map());
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  // Último episodio disponible terminado: tarjeta discreta (cuándo sale el siguiente o recomendaciones).
  const [showEndCard, setShowEndCard] = useState(false);
  useEffect(() => setShowEndCard(false), [grant.episode.id]);
  const [flash, setFlash] = useState<{ key: number; icon: ReactNode; label: string } | null>(null);
  const [stats, setStats] = useState<Record<string, string>>({});
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaved = useRef(0);
  const resumed = useRef(false);
  const skippedMarkers = useRef(new Set<string>());
  const locked = Boolean(sync?.locked);

  const fatal = hs.fatal ?? mediaError;

  const lastWatchedTimeRef = useRef(0);
  const targetResumeTimeRef = useRef<number | null>(null);
  const prevAssetSrcRef = useRef(asset.src);
  const prevEpisodeIdRef = useRef(grant.episode.id);

  // Detección síncrona en render: captura la posición antes de que cualquier hook modifique video.src
  // Intencionado: se leen/escriben refs durante el render para guardar el minuto exacto al cambiar de
  // servidor antes de que los efectos cambien video.src. Reescribirlo con estado rompería la reanudación.
  /* eslint-disable react-hooks/refs */
  if (prevEpisodeIdRef.current === grant.episode.id) {
    if (prevAssetSrcRef.current !== asset.src) {
      if (lastWatchedTimeRef.current > 2) {
        targetResumeTimeRef.current = lastWatchedTimeRef.current;
      }
      prevAssetSrcRef.current = asset.src;
    }
  } else {
    prevEpisodeIdRef.current = grant.episode.id;
    prevAssetSrcRef.current = asset.src;
    lastWatchedTimeRef.current = 0;
    targetResumeTimeRef.current = null;
  }
  /* eslint-enable react-hooks/refs */

  const refVideo = useCallback(
    (el: HTMLVideoElement | null) => {
      setVideo(el);
      onVideo?.(el);
    },
    [onVideo],
  );

  // ── Progress persistence ────────────────────────────────────────────
  const persistNow = useCallback(
    (flush = false) => {
      if (!persist || !video || !Number.isFinite(video.duration) || video.duration <= 0) return;
      const epNum = grant.episode.number || parseInt(grant.episode.id, 10) || 1;
      const thumb =
        grant.episode.thumbnail ||
        grant.episodes.find((e) => e.id === grant.episode.id)?.thumbnail ||
        grant.series.banner ||
        grant.series.cover ||
        null;
      saveProgress(
        {
          seriesId: grant.series.id,
          episodeId: grant.episode.id,
          position: video.currentTime,
          duration: video.duration,
          title: grant.episode.title,
          seriesTitle: grant.series.title,
          thumbnail: thumb,
          episodeNumber: epNum,
          isDemo: Boolean(grant.series.demo),
        },
        { flush }
      );
      lastSaved.current = Date.now();

      // Persistencia automática en biblioteca como en Orunei
      const mediaId = Number(grant.series.id);
      if (Number.isInteger(mediaId) && mediaId > 0 && !grant.series.demo && epNum) {
        const lib = useLibrary.getState();
        const existing = lib.entries[mediaId];
        const isNearEnd = isEffectivelyComplete(video.currentTime, video.duration) || video.ended;
        const targetProgress = isNearEnd ? Math.max(existing?.progress ?? 0, epNum) : (existing?.progress ?? 0);
        const totalEps = (grant.series as { episodes?: number | null }).episodes ?? null;
        const isFinished = Boolean(totalEps && targetProgress >= totalEps);
        const nextStatus = isFinished ? "COMPLETED" : (existing?.status === "COMPLETED" ? "COMPLETED" : "CURRENT");

        if (!existing || targetProgress > existing.progress || (isNearEnd && existing.status !== nextStatus)) {
          const snapshot: MediaSnapshot = {
            title: grant.series.title ?? existing?.media?.title ?? "Anime",
            titleNative: grant.series.titleJp ?? null,
            cover: grant.series.cover ?? existing?.media?.cover ?? null,
            banner: grant.series.banner ?? existing?.media?.banner ?? null,
            color: grant.series.color ?? null,
            episodes: totalEps ?? existing?.media?.episodes ?? null,
            format: "TV",
            year: null,
            genres: [],
            averageScore: null,
            studio: null,
            duration: null,
          };
          lib.upsert(
            {
              id: mediaId,
              snapshot,
            },
            {
              progress: targetProgress,
              status: nextStatus,
            }
          );
        }
      }
    },
    [persist, video, saveProgress, grant],
  );

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && persistNow(true);
    const onUnload = () => persistNow(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onUnload);
      persistNow(true);
    };
  }, [persistNow]);

  // Mantener volumen, silencio y velocidad sincronizados incluso tras hidratación tardía,
  // applyRemote(), cambio de códec (asset.src) o cambio de episodio.
  useEffect(() => {
    if (!video) return;
    const nextVol = clamp(Number.isFinite(prefs.volume) ? prefs.volume : 0.9, 0, 1);
    const nextMuted = Boolean(prefs.muted);
    if (nextVol > 0.01) lastNonZeroVolumeRef.current = nextVol;
    if (Math.abs(video.volume - nextVol) >= 0.001) video.volume = nextVol;
    if (video.muted !== nextMuted) video.muted = nextMuted;
    if (video.playbackRate !== prefs.rate) video.playbackRate = prefs.rate;
  }, [video, prefsHydrated, prefs.volume, prefs.muted, prefs.rate, grant.episode.id, asset.src]);

  // ── Video element events ────────────────────────────────────────────
  useEffect(() => {
    if (!video) return;
    const onTime = () => {
      setTime(video.currentTime);
      if (video.currentTime > 0) {
        lastWatchedTimeRef.current = video.currentTime;
      }
      if (
        video.duration > 0 &&
        !hasTriggeredComplete.current &&
        video.currentTime / video.duration >= 0.9
      ) {
        hasTriggeredComplete.current = true;
        onComplete?.();
      }
      if (Date.now() - lastSaved.current > 5000) persistNow();
    };
    const onMeta = () => {
      setDuration(video.duration || asset.duration);
      setWaiting(false);

      const savedProgress = useProgress.getState().get(grant.series.id, grant.episode.id);
      const targetPos =
        targetResumeTimeRef.current !== null && targetResumeTimeRef.current > 2
          ? targetResumeTimeRef.current
          : !resumed.current && savedProgress && !savedProgress.completed && savedProgress.position > 5
          ? savedProgress.position
          : null;

      if (targetPos !== null && targetPos < (video.duration || Infinity) - 5) {
        video.currentTime = targetPos;
        lastWatchedTimeRef.current = targetPos;
        targetResumeTimeRef.current = null;
        resumed.current = true;
        toast(`Continuando desde ${formatDuration(targetPos)}`, {
          action: {
            label: "Empezar de nuevo",
            onClick: () => {
              if (video) video.currentTime = 0;
              lastWatchedTimeRef.current = 0;
              targetResumeTimeRef.current = null;
            },
          },
        });
      } else if (!resumed.current) {
        resumed.current = true;
      }

      if (autoPlay && !locked) video.play().catch(() => setPlaying(false));
    };
    const onProgress = () => {
      const r: [number, number][] = [];
      for (let i = 0; i < video.buffered.length; i++) r.push([video.buffered.start(i), video.buffered.end(i)]);
      setBuffered(r);
    };
    const onPlay = () => {
      setPlaying(true);
      if (!hasTriggeredFirstPlay.current) {
        hasTriggeredFirstPlay.current = true;
        onFirstPlay?.();
      }
    };
    const onPause = () => {
      setPlaying(false);
      persistNow(true);
    };
    const onWaiting = () => setWaiting(true);
    const onPlaying = () => {
      setWaiting(false);
      setIsAdapting(false);
      if (!hasTriggeredFirstPlay.current) {
        hasTriggeredFirstPlay.current = true;
        onFirstPlay?.();
      }
    };
    const onEnded = () => {
      setPlaying(false);
      persistNow(true);
      if (!hasTriggeredComplete.current) {
        hasTriggeredComplete.current = true;
        onComplete?.();
      }
      onEndedProp?.();
      if (!isLoggedIn) {
        setShowAuthGate(true);
        return;
      }
      if ((grant.next || grant.nextSeason) && prefs.autoNext && !locked) setNextCountdown(8);
      if (!grant.next && !grant.nextSeason) setShowEndCard(true);
    };
    const onError = () => {
      if ((video.error?.code === 3 || video.error?.code === 4) && asset.kind === "hls" && onAdaptCodec && !isAdaptedRef.current) {
        adaptingSrcRef.current = asset.src;
        setIsAdapting(true);
        onAdaptCodec();
        return;
      }
      setIsAdapting(false);
      if (video.error && !hls.current) setMediaError("No se pudo reproducir este video.");
    };
    const onVolume = () => {
      if (!useSettings.getState().hydrated) return;
      const cur = useSettings.getState().player;
      if (Math.abs(video.volume - cur.volume) < 0.001 && video.muted === cur.muted) return;
      if (video.volume > 0.01) lastNonZeroVolumeRef.current = video.volume;
      setPrefs({ volume: video.volume, muted: video.muted });
    };
    const onRate = () => setPrefs({ rate: video.playbackRate });
    const onPip = () => setPip(document.pictureInPictureElement === video);
    const evs: [string, EventListener][] = [
      ["timeupdate", onTime],
      ["loadedmetadata", onMeta],
      ["durationchange", () => setDuration(video.duration || asset.duration)],
      ["progress", onProgress],
      ["play", onPlay],
      ["pause", onPause],
      ["waiting", onWaiting],
      ["playing", onPlaying],
      ["canplay", onPlaying],
      ["ended", onEnded],
      ["error", onError],
      ["volumechange", onVolume],
      ["ratechange", onRate],
      ["enterpictureinpicture", onPip],
      ["leavepictureinpicture", onPip],
    ];
    evs.forEach(([e, f]) => video.addEventListener(e, f));
    return () => evs.forEach(([e, f]) => video.removeEventListener(e, f));
    // prefs are read at attach time only; later changes flow through the element.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, grant.episode.id, asset.src]);

  useEffect(() => {
    resumed.current = false;
    skippedMarkers.current.clear();
    setNextCountdown(null);
    setMediaError(null);
    setIsAdapting(false);
    setWaiting(true);
  }, [grant.episode.id, asset.src]);

  useEffect(() => {
    if (!isAdapting) return;
    if (isAdaptedCodec && adaptingSrcRef.current === asset.src) {
      setIsAdapting(false);
      setMediaError("No se pudo reproducir este video.");
      return;
    }
    const timer = setTimeout(() => {
      setIsAdapting(false);
      setMediaError((prev) => prev ?? "No se pudo conectar un stream compatible.");
    }, 8000);
    return () => clearTimeout(timer);
  }, [isAdapting, isAdaptedCodec, asset.src]);

  // ── Fullscreen ─────────────────────────────────────────────────────
  // La pantalla completa se pide sobre el contenedor estable de la página ([data-player-host]),
  // que sobrevive al cambio de episodio. Si no existe (otras páginas), sobre el propio reproductor.
  const fullscreenTarget = useCallback(
    () => (wrapRef.current?.closest("[data-player-host]") as HTMLElement | null) ?? wrapRef.current,
    [],
  );
  useEffect(() => {
    const onFs = () => {
      const fsEl = document.fullscreenElement;
      const isFs = !!fsEl && !!wrapRef.current && fsEl.contains(wrapRef.current);
      setFullscreen(isFs);
      // Tras cambiar de episodio en pantalla completa, el teclado sigue funcionando.
      if (isFs) wrapRef.current?.focus({ preventScroll: true });
    };
    onFs(); // el episodio nuevo puede montarse ya en pantalla completa
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // En iPhone / iPad, webkitEnterFullscreen abre QuickTime/AVPlayer y oculta nuestra capa HTML:
  // activamos el TextTrack nativo mientras dura la pantalla completa nativa.
  useEffect(() => {
    if (!video) return;
    const onBegin = () => setNativeFullscreen(true);
    const onEnd = () => setNativeFullscreen(false);
    video.addEventListener("webkitbeginfullscreen", onBegin);
    video.addEventListener("webkitendfullscreen", onEnd);
    return () => {
      video.removeEventListener("webkitbeginfullscreen", onBegin);
      video.removeEventListener("webkitendfullscreen", onEnd);
    };
  }, [video]);

  // Limpiar object URLs creados para subtítulos al cambiar de episodio/desmontar.
  useEffect(() => {
    const cache = sidecarCacheRef.current;
    return () => {
      for (const entry of cache.values()) URL.revokeObjectURL(entry.blobUrl);
      cache.clear();
    };
  }, [asset.src]);

  const toggleFullscreen = useCallback(async () => {
    const el = fullscreenTarget();
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (el.requestFullscreen) await el.requestFullscreen();
      else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
    } catch {
      toast.error("La pantalla completa no está disponible aquí");
    }
  }, [video, fullscreenTarget]);

  const togglePip = useCallback(async () => {
    if (!video) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      toast.error("Este navegador no admite la imagen en imagen");
    }
  }, [video]);

  // Transmitir a TV: API estándar (Chromecast en Chrome) o AirPlay en Safari/iOS.
  const [castAvailable, setCastAvailable] = useState(false);
  useEffect(() => {
    if (!video) return;
    const hasRemote = "remote" in video && Boolean((video as HTMLVideoElement).remote);
    const hasAirPlay = typeof (video as unknown as { webkitShowPlaybackTargetPicker?: () => void }).webkitShowPlaybackTargetPicker === "function";
    setCastAvailable(hasRemote || hasAirPlay);
  }, [video]);

  const openCast = useCallback(async () => {
    if (!video) return;
    try {
      if (video.remote) await video.remote.prompt();
      else (video as unknown as { webkitShowPlaybackTargetPicker: () => void }).webkitShowPlaybackTargetPicker();
    } catch {
      toast.error("No se pudo abrir la transmisión a TV");
    }
  }, [video]);

  // ── Controls auto-hide ─────────────────────────────────────────────
  const poke = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!wrapRef.current?.matches(":focus-within") || document.activeElement === wrapRef.current) setControlsVisible(false);
    }, 2800);
  }, []);
  useEffect(() => {
    if (!playing || menu || showEpisodes) {
      setControlsVisible(true);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    } else poke();
  }, [playing, menu, showEpisodes, poke]);

  // ── Actions ────────────────────────────────────────────────────────
  const flashIcon = (icon: ReactNode, label: string) => setFlash({ key: Date.now(), icon, label });

  const togglePlay = useCallback(() => {
    if (!video || locked) return;
    if (video.paused) {
      video.play().catch(() => toast.error("El navegador bloqueó la reproducción. Pulsa reproducir otra vez."));
      sync?.onLocalAction?.({ type: "play", position: video.currentTime });
      flashIcon(<Play className="size-8 fill-current" />, "Play");
    } else {
      video.pause();
      sync?.onLocalAction?.({ type: "pause", position: video.currentTime });
      flashIcon(<Pause className="size-8 fill-current" />, "Pause");
    }
  }, [video, locked, sync]);

  const seekTo = useCallback(
    (t: number) => {
      if (!video || locked) return;
      const d = Number.isFinite(video.duration) ? video.duration : duration;
      const target = clamp(t, 0, Math.max(0, d - 0.25));
      video.currentTime = target;
      lastWatchedTimeRef.current = target;
      setTime(target);
      sync?.onLocalAction?.({ type: "seek", position: target });
    },
    [video, locked, duration, sync],
  );

  const changeVolume = useCallback(
    (v: number) => {
      const next = clamp(v, 0, 1);
      const nextMuted = next <= 0;
      if (next > 0.01) lastNonZeroVolumeRef.current = next;
      if (video) {
        video.volume = next;
        video.muted = nextMuted;
      }
      setPrefs({ volume: next, muted: nextMuted });
    },
    [video, setPrefs],
  );

  const toggleMute = useCallback(() => {
    const currentlyMuted = Boolean(prefs.muted || prefs.volume <= 0 || video?.muted);
    if (currentlyMuted) {
      const restored =
        prefs.volume > 0.01
          ? prefs.volume
          : lastNonZeroVolumeRef.current > 0.01
            ? lastNonZeroVolumeRef.current
            : 0.9;
      if (video) {
        video.volume = restored;
        video.muted = false;
      }
      setPrefs({ volume: restored, muted: false });
      return;
    }
    const curVol = video?.volume && video.volume > 0.01 ? video.volume : prefs.volume > 0.01 ? prefs.volume : 0.9;
    lastNonZeroVolumeRef.current = curVol;
    if (video) video.muted = true;
    setPrefs({ volume: curVol, muted: true });
  }, [video, prefs.muted, prefs.volume, setPrefs]);

  // ── Skip markers ───────────────────────────────────────────────────
  const marker: TimingMarker | undefined = (asset.markers || []).find((m) => time >= m.start && time < m.end - 1);

  /**
   * Salta un marcador. Si el ending dura hasta el final del video, NO busca el último segundo
   * (el stream HLS se quedaba "cargando" ahí): da el episodio por terminado y pasa al siguiente.
   */
  const skipMarker = useCallback(
    (mk: TimingMarker, auto: boolean) => {
      skippedMarkers.current.add(`${mk.kind}-${mk.start}`);
      const d = video && Number.isFinite(video.duration) ? video.duration : duration;
      const creditsToEnd = mk.kind === "outro" && d > 0 && mk.end >= d - 3;
      if (!creditsToEnd) {
        seekTo(mk.end);
        return;
      }
      if (!hasTriggeredComplete.current) {
        hasTriggeredComplete.current = true;
        onComplete?.();
      }
      video?.pause();
      persistNow(true);
      const goNext = !locked && isLoggedIn && (!auto || prefs.autoNext);
      if (goNext && grant.next && onNavigateEpisode) onNavigateEpisode(grant.next.id);
      else if (goNext && grant.nextSeason) window.location.href = `/watch/${grant.nextSeason.id}/1`;
      else if (!isLoggedIn) setShowAuthGate(true);
    },
    [video, duration, seekTo, locked, isLoggedIn, prefs.autoNext, grant.next, grant.nextSeason, onNavigateEpisode, onComplete, persistNow],
  );

  useEffect(() => {
    if (!marker || locked) return;
    const key = `${marker.kind}-${marker.start}`;
    const auto = (marker.kind === "intro" && prefs.autoSkipIntro) || (marker.kind === "outro" && prefs.autoSkipOutro);
    if (auto && !skippedMarkers.current.has(key)) {
      skipMarker(marker, true);
      toast(`Saltando ${marker.kind === "intro" ? "intro" : marker.kind === "outro" ? "ending" : "resumen"}`);
    }
  }, [marker, prefs.autoSkipIntro, prefs.autoSkipOutro, skipMarker, locked]);

  // ── Auto-next countdown ────────────────────────────────────────────
  useEffect(() => {
    if (nextCountdown == null) return;
    if (nextCountdown <= 0) {
      setNextCountdown(null);
      if (grant.next) {
        onNavigateEpisode?.(grant.next.id);
      } else if (grant.nextSeason) {
        window.location.href = `/watch/${grant.nextSeason.id}/1`;
      }
      return;
    }
    const t = setTimeout(() => setNextCountdown((n) => (n == null ? null : n - 1)), 1000);
    return () => clearTimeout(t);
  }, [nextCountdown, grant.next, grant.nextSeason, onNavigateEpisode]);

  // ── Subtitles: own renderer (styling + delay) ──────────────────────
  const subTrackEls = useRef<Record<string, HTMLTrackElement | null>>({});
  // El idioma de subtítulos es una preferencia independiente del audio: si cambia
  // (Español / English / Off) se reselecciona la pista que corresponda.
  useEffect(() => {
    if (!hs.subtitleTracks.length) return;
    const pick = prefs.subtitleLang;
    if (!pick) {
      setSubId(null);
      return;
    }
    const current = hs.subtitleTracks.find((track) => track.id === subId);
    if (current && (current.lang === pick || current.lang.startsWith(pick))) return;
    const match = hs.subtitleTracks.find((track) => track.lang === pick) ?? hs.subtitleTracks.find((track) => track.lang.startsWith(pick));
    setSubId(match?.id ?? null);
  }, [hs.subtitleTracks, prefs.subtitleLang, subId]);

  useEffect(() => {
    if (!video) return;
    let cancelled = false;
    const sel = hs.subtitleTracks.find((t) => t.id === subId);
    if (sel?.source === "hls") setHlsSubtitle(sel.hlsIndex!);
    else setHlsSubtitle(-1);

    let track: TextTrack | null = null;
    const resolve = () => {
      for (const t of Array.from(video.textTracks)) {
        const isMatch =
          sel &&
          ((sel.source === "sidecar" && t === subTrackEls.current[sel.id]?.track) ||
            (sel.source !== "sidecar" && t.label === sel.label && (t.kind === "subtitles" || t.kind === "captions")));
        t.mode = nativeFullscreen && isMatch ? "showing" : "hidden";
      }
      if (!sel) return null;
      if (sel.source === "sidecar") return subTrackEls.current[sel.id]?.track ?? null;
      return Array.from(video.textTracks).find((t) => t.label === sel.label && (t.kind === "subtitles" || t.kind === "captions")) ?? null;
    };
    track = resolve();

    // Si es un sidecar (.vtt), lo descargamos y parseamos en JS + lo convertimos a blob:
    // same-origin para que iPhone Safari / PWA nunca lo bloquee ni en línea ni en fullscreen.
    const sideAsset = sel?.source === "sidecar" ? asset.subtitles[Number(sel.id.replace("side-", ""))] : null;
    if (sideAsset?.src) {
      const cached = sidecarCacheRef.current.get(sideAsset.src);
      if (cached) {
        setCues(cached.cues);
      } else {
        void fetch(sideAsset.src)
          .then((r) => (r.ok ? r.text() : ""))
          .then((text) => {
            if (cancelled || !text) return;
            const parsed = parseVttCues(text);
            const blobUrl = URL.createObjectURL(new Blob([text], { type: "text/vtt;charset=utf-8" }));
            sidecarCacheRef.current.set(sideAsset.src, { blobUrl, cues: parsed });
            setSidecarBlobs((prev) => (prev[sideAsset.src] === blobUrl ? prev : { ...prev, [sideAsset.src]: blobUrl }));
            if (parsed.length) setCues(parsed);
          })
          .catch(() => {});
      }
    }

    const read = () => {
      if (sideAsset?.src && sidecarCacheRef.current.get(sideAsset.src)?.cues.length) {
        return;
      }
      // Keep the same array when there is nothing to show so React can bail out.
      if (!track?.cues) return setCues((c) => (c.length ? [] : c));
      setCues(Array.from(track.cues).map((c) => ({ start: c.startTime, end: c.endTime, text: cueText((c as VTTCue).text ?? "") })));
    };
    read();
    const trackEl = sel?.source === "sidecar" ? subTrackEls.current[sel.id] : null;
    const onAdd = () => {
      track = resolve();
      read();
    };
    video.textTracks.addEventListener("addtrack", onAdd);
    trackEl?.addEventListener("load", read);
    const poll = setInterval(read, 2000); // segmented subtitle playlists append cues over time
    track?.addEventListener("cuechange", read);
    return () => {
      cancelled = true;
      video.textTracks.removeEventListener("addtrack", onAdd);
      trackEl?.removeEventListener("load", read);
      track?.removeEventListener("cuechange", read);
      clearInterval(poll);
    };
  }, [subId, hs.subtitleTracks, video, setHlsSubtitle, nativeFullscreen, asset.subtitles]);

  const visibleCues = subId ? activeCues(cues, time, subDelay) : [];

  // ── Ambient mode: soft glow sampled from the frame ─────────────────
  useEffect(() => {
    if (!prefs.ambient || !video || reduced) return;
    const c = ambientRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const t = setInterval(() => {
      if (video.readyState >= 2) {
        try {
          ctx.drawImage(video, 0, 0, c.width, c.height);
        } catch {
          /* cross-origin frames can't be drawn on some engines — ambient just stays dark */
        }
      }
    }, 400);
    return () => clearInterval(t);
  }, [prefs.ambient, video, reduced]);

  // ── Stats ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!prefs.showStats || !video) return;
    const t = setInterval(() => {
      const q = video.getVideoPlaybackQuality?.();
      let ahead = 0;
      for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= video.currentTime && video.buffered.end(i) >= video.currentTime) ahead = video.buffered.end(i) - video.currentTime;
      const lvl = hs.levels.find((l) => l.index === hs.currentLevel);
      setStats({
        Engine: hs.engine ?? "—",
        Resolution: `${video.videoWidth}×${video.videoHeight}`,
        Rendition: lvl ? `${lvl.label} · ${Math.round(lvl.bitrate / 1000)} kbps${hs.autoLevel ? " (auto)" : ""}` : "—",
        Bandwidth: hls.current ? `${Math.round(hls.current.bandwidthEstimate / 1000)} kbps` : "—",
        "Buffer ahead": `${ahead.toFixed(1)} s`,
        "Fotogramas perdidos": q ? `${q.droppedVideoFrames} / ${q.totalVideoFrames}` : "—",
        Session: grant.sessionId.slice(0, 8),
      });
    }, 1000);
    return () => clearInterval(t);
  }, [prefs.showStats, video, hs, hls, grant.sessionId]);

  // ── Keyboard shortcuts ─────────────────────────────────────────────
  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.altKey || e.ctrlKey || e.metaKey) return;
    if ((e.target as HTMLElement).closest("[role=menu]")) return;
    const k = e.key.toLowerCase();
    const handled = () => {
      e.preventDefault();
      poke();
    };
    if (k === " " || k === "k") {
      if ((e.target as HTMLElement).tagName === "BUTTON" && k === " ") return;
      handled();
      togglePlay();
    } else if (k === "arrowright" || k === "l") {
      handled();
      seekTo(time + (k === "l" ? 10 : 5));
    } else if (k === "arrowleft" || k === "j") {
      handled();
      seekTo(time - (k === "j" ? 10 : 5));
    } else if (k === "arrowup") {
      handled();
      changeVolume((video?.volume ?? 1) + 0.05);
      flashIcon(<Volume2 className="size-8" />, `Volume ${Math.round(((video?.volume ?? 1) + 0.05) * 100)}%`);
    } else if (k === "arrowdown") {
      handled();
      changeVolume((video?.volume ?? 1) - 0.05);
    } else if (k === "m") {
      handled();
      toggleMute();
    } else if (k === "f") {
      handled();
      toggleFullscreen();
    } else if (k === "t") {
      handled();
      setPrefs({ theater: !prefs.theater });
    } else if (k === "i") {
      handled();
      togglePip();
    } else if (k === "c") {
      handled();
      const first = hs.subtitleTracks[0];
      setSubId((cur) => (cur ? null : (first?.id ?? null)));
    } else if (k === "n" && e.shiftKey && grant.next && !locked) {
      handled();
      if (!isLoggedIn && (isEffectivelyComplete(time, duration) || time > duration * 0.85)) {
        setShowAuthGate(true);
        return;
      }
      onNavigateEpisode?.(grant.next.id);
    } else if (k === "p" && e.shiftKey && grant.prev && !locked) {
      handled();
      onNavigateEpisode?.(grant.prev.id);
    } else if (/^[0-9]$/.test(k)) {
      handled();
      seekTo((Number(k) / 10) * duration);
    } else if (k === "escape" && menu) {
      handled();
      setMenu(null);
    }
  };

  const pct = duration ? (time / duration) * 100 : 0;
  const selectedSub = hs.subtitleTracks.find((t) => t.id === subId);
  // Calidad real de la fuente: niveles de hls.js o, si no hay, lo que anunció el servidor.
  const sourceQuality =
    hs.levels.length === 1
      ? hs.levels[0].label
      : grant.availableServers?.find((option) => option.id === grant.currentServer)?.name ?? "Original";
  const sourceQualityVerified =
    hs.levels.length === 1 || grant.availableServers?.find((option) => option.id === grant.currentServer)?.verified === true;
  const VolumeIcon = prefs.muted || prefs.volume === 0 ? VolumeX : prefs.volume < 0.5 ? Volume1 : Volume2;
  const showUi = controlsVisible || !playing || Boolean(fatal);

  const captionStyle = useMemo(() => {
    const s = prefs.subtitleStyle;
    return {
      fontSize: CAPTION_SIZES[s.size],
      color: CAPTION_COLORS[s.color],
      background: s.background === "box" ? "rgb(0 0 0 / 0.75)" : "transparent",
      textShadow: s.background === "shadow" ? "0 2px 3px #000, 0 0 2px #000, 0 0 12px rgb(0 0 0 / 0.8)" : "none",
    };
  }, [prefs.subtitleStyle]);

  return (
    <div className="relative">
      {prefs.ambient && !reduced && (
        <canvas ref={ambientRef} width={32} height={18} aria-hidden className="pointer-events-none absolute -inset-[6%] -z-10 size-[112%] opacity-60 blur-3xl saturate-150" />
      )}
      <div
        ref={wrapRef}
        data-fs-player
        tabIndex={0}
        role="region"
        aria-label={`Video player: ${grant.episode.title}`}
        aria-keyshortcuts="Space K J L F M C T I"
        onKeyDown={onKeyDown}
        onMouseMove={poke}
        onTouchStart={poke}
        className={cn(
          "group/player @container relative w-full select-none overflow-hidden bg-black outline-none",
          fullscreen ? "h-full" : "aspect-video",
          fullscreen ? "" : theme === "cyber" ? "k-chamfer" : "rounded-[var(--k-radius-panel)]",
          !showUi && "cursor-none",
        )}
        data-controls={showUi ? "on" : "off"}
      >
        <video ref={refVideo} className="absolute inset-0 size-full" style={videoFilter ? { filter: videoFilter } : undefined} playsInline crossOrigin={frameAccessible ? "anonymous" : undefined} preload="metadata" {...({ "x-webkit-airplay": "allow" } as Record<string, string>)} onClick={() => (menu ? setMenu(null) : togglePlay())} onDoubleClick={toggleFullscreen}>
          {asset.subtitles.map((s, i) => (
            <track key={s.src} ref={(el) => void (subTrackEls.current[`side-${i}`] = el)} kind="subtitles" src={sidecarBlobs[s.src] ?? s.src} srcLang={s.lang} label={s.label} />
          ))}
        </video>
        {/* Mejorar imagen (Anime4K): tapa el video con la versión reescalada; los clics siguen yendo al video. */}
        {enhanceMode !== "off" && (
          <canvas
            ref={setEnhCanvas}
            aria-hidden
            className={cn("pointer-events-none absolute inset-0 size-full object-contain transition-opacity duration-300", enhActive ? "opacity-100" : "opacity-0")}
            style={videoFilter ? { filter: videoFilter } : undefined}
          />
        )}

        {/* Captions */}
        {visibleCues.length > 0 && (
          <div className={cn("pointer-events-none absolute inset-x-0 z-[5] flex flex-col items-center gap-1 px-[6%] text-center transition-[bottom] duration-300", showUi ? "bottom-24" : "bottom-[7%]")} aria-live="off">
            {visibleCues.map((c, i) => (
              <span key={i} className="whitespace-pre-line rounded px-2 py-0.5 font-semibold leading-snug" style={captionStyle}>
                {c.text}
              </span>
            ))}
          </div>
        )}

        {/* Buffering */}
        {waiting && !fatal && (
          <div className="pointer-events-none absolute inset-0 z-[4] grid place-items-center" role="status" aria-label="Buffering">
            <Loader2 className="size-12 animate-spin text-white/90" aria-hidden />
          </div>
        )}

        {/* Center flash */}
        <AnimatePresence>
          {flash && (
            <motion.div
              key={flash.key}
              className="pointer-events-none absolute left-1/2 top-1/2 z-[6] grid size-20 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white"
              initial={{ opacity: 0.9, scale: 0.8 }}
              animate={{ opacity: 0, scale: 1.25 }}
              transition={{ duration: reduced ? 0.2 : 0.6 }}
              onAnimationComplete={() => setFlash(null)}
              aria-hidden
            >
              {flash.icon}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Notificación elegante y sobria de adaptación para iOS / iPadOS */}
        <AnimatePresence>
          {isAdapting && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/90 p-6 text-center backdrop-blur-md"
            >
              <div className="relative mb-4 flex size-14 items-center justify-center rounded-2xl border border-line bg-surface/80 shadow-2xl">
                <Sparkles className="size-6 text-primary animate-pulse" />
              </div>
              <h3 className="font-display text-lg font-semibold tracking-tight text-fg">
                Optimizando para tu dispositivo
              </h3>
              <p className="mt-1.5 max-w-sm text-xs text-muted leading-relaxed">
                Cambiando a un formato H.264 compatible con tu dispositivo.
              </p>
              <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-line/60 bg-elevated/80 px-3.5 py-1.5 text-[0.6875rem] font-mono text-muted">
                <Loader2 className="size-3.5 animate-spin text-primary" />
                <span>Conectando stream nativo...</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Fatal error */}
        {fatal && !isAdapting && (
          <div role="alert" className="absolute inset-0 z-[20] grid place-items-center bg-black/80 p-6 text-center text-white">
            <div>
              <p className="font-display text-xl">Reproducción detenida</p>
              <p className="mt-2 max-w-sm text-sm text-white/75">{fatal}</p>
              <button
                className="k-btn k-btn-primary mt-5"
                onClick={() => {
                  setMediaError(null);
                  setRetryKey((k) => k + 1);
                }}
              >
                <RotateCcw className="size-4" aria-hidden /> Reintentar
              </button>
            </div>
          </div>
        )}

        {/* Skip marker */}
        <AnimatePresence>
          {marker && !locked && !fatal && (
            <motion.button
              key={`${marker.kind}-${marker.start}`}
              initial={{ opacity: 0, x: 20, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 20, scale: 0.95 }}
              transition={{ duration: 0.2 }}
              className="k-btn k-btn-primary absolute bottom-24 right-4 z-[25] sm:right-6 shadow-2xl flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider backdrop-blur"
              onClick={() => skipMarker(marker, false)}
            >
              <span>{marker.kind === "intro" ? "Saltar intro" : marker.kind === "outro" ? "Saltar ending" : "Saltar resumen"}</span>
              <SkipForward className="size-4" aria-hidden />
            </motion.button>
          )}
        </AnimatePresence>

        {/* Auto-next */}
        {nextCountdown != null && (grant.next || grant.nextSeason) && (
          <div className="absolute bottom-24 right-4 z-[13] w-[min(80%,320px)] rounded-[var(--k-radius-card)] bg-black/90 border border-white/10 p-4 text-white sm:right-6 backdrop-blur shadow-xl" role="status">
            <p className="text-xs uppercase tracking-wider text-primary font-bold">
              {grant.next ? `Siguiente episodio en ${nextCountdown}s` : `Siguiente temporada en ${nextCountdown}s`}
            </p>
            <p className="mt-1 font-semibold truncate text-sm">
              {grant.next ? `${grant.next.number}. ${grant.next.title}` : grant.nextSeason?.title}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                className="k-btn k-btn-primary k-btn-sm flex-1 font-semibold"
                onClick={() => {
                  setNextCountdown(null);
                  if (grant.next) {
                    onNavigateEpisode?.(grant.next.id);
                  } else if (grant.nextSeason) {
                    window.location.href = `/watch/${grant.nextSeason.id}/1`;
                  }
                }}
              >
                {grant.next ? "Reproducir ahora" : "Comenzar temporada"}
              </button>
              <button className="k-btn k-btn-sm bg-white/10 text-white hover:bg-white/20" onClick={() => setNextCountdown(null)}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {showEndCard && !grant.next && !grant.nextSeason && <EndCard key={grant.series.id} seriesId={String(grant.series.anilistId ?? grant.series.id)} seriesTitle={grant.series.title} />}

        {/* Modal de cuenta requerida al terminar el episodio */}
        {showAuthGate && (
          <div className="absolute inset-0 z-[25] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md" role="dialog" aria-modal="true">
            <div className="w-full max-w-sm rounded-2xl border border-line bg-surface/95 p-6 shadow-2xl text-center">
              <div className="mx-auto grid size-12 place-items-center rounded-full bg-primary/20 text-primary mb-3">
                <Sparkles className="size-6 text-primary" />
              </div>
              <h3 className="font-display text-xl font-bold text-fg">¡Episodio completado!</h3>
              <p className="mt-2 text-xs text-muted leading-relaxed">
                Para continuar viendo el siguiente episodio y guardar tu historial y progreso en la nube, crea tu cuenta gratuita en Orunei.
              </p>
              <div className="mt-5 space-y-2">
                <Link
                  href={`/register?next=${encodeURIComponent(grant.next ? `/watch/${grant.series.id}/${grant.next.id}` : `/anime/${grant.series.id}`)}`}
                  className="k-btn k-btn-primary w-full !min-h-11 font-semibold flex items-center justify-center gap-2"
                >
                  Crear cuenta gratis
                </Link>
                <Link
                  href={`/login?next=${encodeURIComponent(grant.next ? `/watch/${grant.series.id}/${grant.next.id}` : `/anime/${grant.series.id}`)}`}
                  className="k-btn k-btn-ghost w-full !min-h-10 text-xs text-muted hover:text-fg flex items-center justify-center"
                >
                  Ya tengo cuenta · Iniciar sesión
                </Link>
              </div>
            </div>
          </div>
        )}

        {sync?.banner && <div className="absolute left-3 top-3 z-[14]">{sync.banner}</div>}

        {/* Stats */}
        {prefs.showStats && (
          <div className="absolute left-3 top-3 z-[15] rounded-md bg-black/80 p-3 font-mono text-[0.6875rem] leading-5 text-white/90" aria-label="Estadísticas de reproducción">
            {Object.entries(stats).map(([k, v]) => (
              <div key={k} className="flex gap-4">
                <span className="w-28 text-white/50">{k}</span>
                <span>{v}</span>
              </div>
            ))}
            <button className="mt-1 text-white/60 underline" onClick={() => setPrefs({ showStats: false })}>
              close
            </button>
          </div>
        )}

        {/* Controls */}
        <div className={cn("absolute inset-x-0 bottom-0 z-[10] transition-opacity duration-300", showUi ? "opacity-100" : "pointer-events-none opacity-0")}>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />
          <div className="relative px-3 pb-2 sm:px-5 sm:pb-3">
            {/* Seek bar */}
            <div
              className={cn("group/seek relative flex h-6 items-center", locked ? "cursor-not-allowed" : "cursor-pointer")}
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setHoverX(clamp((e.clientX - r.left) / r.width, 0, 1));
              }}
              onPointerLeave={() => setHoverX(null)}
              onPointerDown={(e) => {
                if (locked) return;
                const el = e.currentTarget;
                el.setPointerCapture(e.pointerId);
                const move = (ev: PointerEvent) => {
                  const r = el.getBoundingClientRect();
                  seekTo(clamp((ev.clientX - r.left) / r.width, 0, 1) * duration);
                };
                move(e.nativeEvent);
                el.addEventListener("pointermove", move);
                el.addEventListener("pointerup", () => el.removeEventListener("pointermove", move), { once: true });
              }}
            >
              <div
                role="slider"
                tabIndex={locked ? -1 : 0}
                aria-label="Seek"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(time)}
                aria-valuetext={`${formatDuration(time)} of ${formatDuration(duration)}`}
                aria-disabled={locked}
                className="relative h-1 w-full rounded-full bg-white/20 transition-[height] group-hover/seek:h-1.5"
              >
                {buffered.map(([a, b], i) => (
                  <div key={i} className="absolute inset-y-0 rounded-full bg-white/30" style={{ left: `${(a / duration) * 100}%`, width: `${((b - a) / duration) * 100}%` }} />
                ))}
                {(asset.markers || []).map((m) => {
                  const leftPct = duration > 0 ? Math.max(0, Math.min(100, (m.start / duration) * 100)) : 0;
                  const rightPct = duration > 0 ? Math.max(leftPct, Math.min(100, (m.end / duration) * 100)) : 0;
                  const widthPct = Math.max(0, rightPct - leftPct);
                  if (widthPct <= 0) return null;
                  return (
                    <div
                      key={`${m.kind}-${m.start}`}
                      className={cn(
                        "absolute inset-y-0 z-[2] rounded-full",
                        m.kind === "intro" ? "bg-amber-400/80" : m.kind === "outro" ? "bg-sky-400/80" : "bg-purple-400/80"
                      )}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={m.kind === "intro" ? "Intro (AniSkip)" : m.kind === "outro" ? "Ending (AniSkip)" : "Resumen (AniSkip)"}
                    />
                  );
                })}
                <div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-primary to-accent" style={{ width: `${pct}%` }} />
                <div className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow transition-transform group-hover/seek:scale-100" style={{ left: `${pct}%` }} />
              </div>
              {hoverX != null && (
                <div className="pointer-events-none absolute -top-8 -translate-x-1/2 rounded bg-black/85 px-2 py-0.5 font-mono text-xs text-white" style={{ left: `${hoverX * 100}%` }}>
                  {formatDuration(hoverX * duration)}
                </div>
              )}
            </div>

            <div className="mt-1 flex items-center gap-1 text-white sm:gap-2">
              <CtrlButton label={playing ? "Pause (K)" : "Play (K)"} onClick={togglePlay} disabled={locked}>
                {playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 fill-current" />}
              </CtrlButton>
              {grant.prev && onNavigateEpisode && !locked && (
                <CtrlButton label="Episodio anterior (Shift+P)" onClick={() => onNavigateEpisode(grant.prev!.id)} className="@max-2xl:hidden">
                  <SkipBack className="size-5" />
                </CtrlButton>
              )}
              {grant.next && onNavigateEpisode && !locked && (
                <CtrlButton
                  label="Siguiente episodio (Shift+N)"
                  onClick={() => {
                    if (!isLoggedIn && (isEffectivelyComplete(time, duration) || time > duration * 0.85)) {
                      setShowAuthGate(true);
                      return;
                    }
                    onNavigateEpisode(grant.next!.id);
                  }}
                >
                  <SkipForward className="size-5" />
                </CtrlButton>
              )}
              <div className="group/vol flex items-center">
                <CtrlButton label={prefs.muted || prefs.volume <= 0 ? "Unmute (M)" : "Mute (M)"} onClick={toggleMute}>
                  <VolumeIcon className="size-5" />
                </CtrlButton>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={prefs.muted ? 0 : prefs.volume}
                  onChange={(e) => changeVolume(Number(e.target.value))}
                  aria-label="Volumen"
                  className="pointer-events-none w-0 accent-white opacity-0 transition-all duration-200 focus:pointer-events-auto focus:w-20 focus:opacity-100 group-hover/vol:pointer-events-auto group-hover/vol:w-20 group-hover/vol:opacity-100 @max-md:hidden"
                />
              </div>
              <span className="ml-1 whitespace-nowrap font-mono text-xs tabular-nums text-white/85">
                {formatDuration(time)} <span className="text-white/45">/ {formatDuration(duration)}</span>
              </span>
              <span className="flex-1" />
              {onNavigateEpisode && (
                <CtrlButton label="Episodios" onClick={() => setShowEpisodes((s) => !s)} pressed={showEpisodes} className="@max-sm:hidden">
                  <ListVideo className="size-5" />
                </CtrlButton>
              )}
              <CtrlButton
                label="Calidad de video"
                onClick={() => setMenu(menu === "quality" ? null : "quality")}
                pressed={menu === "quality"}
                className="@max-sm:hidden"
              >
                <span className="text-[10px] font-black tracking-tight border border-current rounded px-1 py-0.5 leading-none">
                  {hs.levels.find((l) => l.index === hs.currentLevel)?.label || sourceQuality}
                </span>
              </CtrlButton>
              <CtrlButton label={selectedSub ? "Subtítulos activados (C)" : "Subtítulos desactivados (C)"} onClick={() => setMenu(menu === "subs" ? null : "subs")} pressed={Boolean(selectedSub || menu === "subs")} className="@max-sm:hidden">
                <Captions className="size-5" />
              </CtrlButton>
              <CtrlButton label="Configuración" onClick={() => setMenu(menu ? null : "root")} pressed={Boolean(menu && menu !== "subs" && menu !== "quality")}>
                <Settings2 className={cn("size-5 transition-transform", menu && menu !== "subs" && menu !== "quality" && "rotate-45")} />
              </CtrlButton>
              <CtrlButton label="Imagen en imagen (I)" onClick={togglePip} pressed={pip} className="@max-xl:hidden">
                <PictureInPicture2 className="size-5" />
              </CtrlButton>
              {castAvailable && (
                <CtrlButton label="Transmitir a TV" onClick={openCast} className="@max-xl:hidden">
                  <Cast className="size-5" />
                </CtrlButton>
              )}
              <CtrlButton label={prefs.theater ? "Salir de modo teatro (T)" : "Modo teatro (T)"} onClick={() => setPrefs({ theater: !prefs.theater })} pressed={prefs.theater} className="max-lg:hidden @max-lg:hidden">
                <RectangleHorizontal className="size-5" />
              </CtrlButton>
              <CtrlButton label={fullscreen ? "Salir de pantalla completa (F)" : "Pantalla completa (F)"} onClick={toggleFullscreen}>
                {fullscreen ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
              </CtrlButton>
            </div>
          </div>
        </div>

        {/* Settings menus */}
        <AnimatePresence>
          {menu && (
            <motion.div
              role="menu"
              aria-label="Ajustes del reproductor"
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: reduced ? 0 : 0.16 }}
              className="absolute bottom-16 right-3 z-[30] max-h-[min(82%,28rem)] w-[19rem] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-[min(var(--k-radius-panel),16px)] bg-black/92 p-1.5 pb-2 text-sm text-white shadow-2xl backdrop-blur sm:right-5"
              onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setMenu(null))}
            >
              {menu === "root" && (
                <>
                  <MenuRow icon={<Gauge className="size-4" />} label="Velocidad" value={`${prefs.rate}×`} onClick={() => setMenu("speed")} />
                  <MenuRow
                    icon={<Settings2 className="size-4" />}
                    label="Calidad"
                    value={
                      hs.levels.length > 1
                        ? hs.autoLevel
                          ? `Auto${hs.levels.find((l) => l.index === hs.currentLevel) ? ` (${hs.levels.find((l) => l.index === hs.currentLevel)!.label})` : ""}`
                          : (hs.levels.find((l) => l.index === hs.currentLevel)?.label ?? sourceQuality)
                        : sourceQuality
                    }
                    onClick={() => setMenu("quality")}
                    disabled={false}
                  />
                  <MenuRow icon={<Captions className="size-4" />} label="Subtítulos" value={selectedSub?.label ?? "Desactivados"} onClick={() => setMenu("subs")} />
                  <MenuRow icon={<Maximize className="size-4" />} label="Pantalla completa" value={fullscreen ? "Activa" : ""} onClick={() => void toggleFullscreen()} />
                  <MenuRow icon={<Volume2 className="size-4" />} label="Pista de audio" value={hs.audioTracks.find((a) => a.index === hs.audioTrack)?.label ?? "Predeterminado"} onClick={() => setMenu("audio")} disabled={hs.audioTracks.length < 2} />
                  <MenuRow icon={<Captions className="size-4" />} label="Estilo de subtítulos" value="" onClick={() => setMenu("caption-style")} />
                  <MenuRow
                    icon={<ImageIcon className="size-4" />}
                    label="Imagen"
                    value={[enhanceMode !== "off" ? "Mejorada" : null, picture.preset === "custom" ? "Personal" : picture.preset !== "normal" ? PICTURE_PRESETS[picture.preset].label : null].filter(Boolean).join(" · ") || "Normal"}
                    onClick={() => setMenu("picture")}
                  />
                  <ToggleRow label="Reproducir siguiente episodio" on={prefs.autoNext} onChange={(v) => setPrefs({ autoNext: v })} />
                  <ToggleRow label="Omitir intros automáticamente" on={prefs.autoSkipIntro} onChange={(v) => setPrefs({ autoSkipIntro: v })} />
                  <ToggleRow label="Omitir créditos automáticamente" on={prefs.autoSkipOutro} onChange={(v) => setPrefs({ autoSkipOutro: v })} />
                  <ToggleRow label="Modo ambiental" icon={<Sparkles className="size-4" />} on={prefs.ambient} onChange={(v) => setPrefs({ ambient: v })} />
                  <ToggleRow label="Estadísticas de reproducción" icon={<Activity className="size-4" />} on={prefs.showStats} onChange={(v) => setPrefs({ showStats: v })} />
                </>
              )}
              {menu === "picture" && (
                <SubMenu title="Imagen" back={() => setMenu("root")}>
                  <p className="flex items-center gap-1.5 px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                    Mejorar imagen <span className="rounded bg-[var(--k-primary)] px-1 py-px text-[9px] text-white">Beta</span>
                  </p>
                  {enhanceSupported() ? (
                    <>
                      <Choice label="Apagado" on={enhanceMode === "off"} onClick={() => setPrefs({ enhance: "off" })} />
                      <Choice label="Máxima" hint="Líneas nítidas" on={enhanceMode === "max"} onClick={() => setPrefs({ enhance: "max" })} />
                      <Choice label="Ligera" hint="Equipos modestos" on={enhanceMode === "light"} onClick={() => setPrefs({ enhance: "light" })} />
                      <p className="px-3 pb-2 text-[11px] leading-snug text-white/50">Reescala y define las líneas con tu tarjeta gráfica (Anime4K). Se nota sobre todo en 720p y en pantallas grandes. Si tu equipo no da, se ajusta o se apaga solo. Gasta más batería.</p>
                    </>
                  ) : (
                    <p className="px-3 pb-2 text-xs leading-snug text-white/60">
                      {webgpuAvailable() ? "Disponible en computadoras: en el celular casi no se nota y gasta batería." : "Tu navegador no tiene WebGPU. Prueba con Chrome o Edge actualizados en una computadora."}
                    </p>
                  )}
                  <p className="border-t border-white/10 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-white/50">Color</p>
                  {(Object.keys(PICTURE_PRESETS) as (keyof typeof PICTURE_PRESETS)[]).map((k) => (
                    <Choice key={k} label={PICTURE_PRESETS[k].label} hint={PICTURE_PRESETS[k].hint} on={picture.preset === k} onClick={() => setPrefs({ picture: { ...PICTURE_PRESETS[k], preset: k } })} />
                  ))}
                  <Choice label="Personalizado" on={picture.preset === "custom"} onClick={() => setPrefs({ picture: { ...pictureValues(picture), preset: "custom" } })} />
                  {picture.preset === "custom" && (
                    <div className="space-y-2 px-3 pb-2 pt-1">
                      {(
                        [
                          ["brightness", "Brillo", 60, 150],
                          ["contrast", "Contraste", 60, 150],
                          ["saturation", "Saturación", 0, 200],
                        ] as const
                      ).map(([key, label, min, max]) => (
                        <label key={key} className="block text-xs">
                          <span className="flex justify-between text-white/70">
                            {label} <span>{picture[key]} %</span>
                          </span>
                          <input
                            type="range"
                            min={min}
                            max={max}
                            step={1}
                            value={picture[key]}
                            onChange={(e) => setPrefs({ picture: { ...picture, preset: "custom", [key]: Number(e.target.value) } })}
                            className="mt-1 w-full accent-[var(--k-primary)]"
                            aria-label={label}
                          />
                        </label>
                      ))}
                      <button className="w-full rounded bg-white/10 py-1.5 text-xs hover:bg-white/20" onClick={() => setPrefs({ picture: DEFAULT_PICTURE })}>
                        Restablecer
                      </button>
                    </div>
                  )}
                </SubMenu>
              )}
              {menu === "speed" && (
                <SubMenu title="Velocidad" back={() => setMenu("root")}>
                  {SPEEDS.map((s) => (
                    <Choice key={s} label={s === 1 ? "Normal" : `${s}×`} on={prefs.rate === s} onClick={() => video && (video.playbackRate = s)} />
                  ))}
                </SubMenu>
              )}
              {menu === "quality" && (
                <SubMenu title="Calidad de video" back={() => setMenu("root")}>
                  {hs.levels.length > 1 ? (
                    <>
                      <Choice label="Automático" hint="Ajuste dinámico" on={hs.autoLevel} onClick={() => setLevel(-1)} />
                      {[...hs.levels].sort((a, b) => b.height - a.height).map((l) => (
                        <Choice key={l.index} label={`${l.label}`} hint={`${Math.round(l.bitrate / 1000)} kbps`} on={!hs.autoLevel && hs.currentLevel === l.index} onClick={() => setLevel(l.index)} />
                      ))}
                    </>
                  ) : (
                    <>
                      <Choice label={sourceQuality} hint={sourceQualityVerified ? "Calidad de la fuente" : "Anunciada, sin verificar"} on={true} onClick={() => {}} />
                      <p className="px-3 py-2 text-xs text-white/60">
                        {sourceQualityVerified
                          ? `Esta fuente entrega una sola calidad (${sourceQuality}). Se reproduce tal cual.`
                          : `Esta fuente anuncia una sola calidad (${sourceQuality}), pero no se ha verificado. Se reproduce tal cual.`}
                      </p>
                    </>
                  )}
                </SubMenu>
              )}
              {menu === "audio" && (
                <SubMenu title="Pista de audio" back={() => setMenu("root")}>
                  {hs.audioTracks.map((a) => (
                    <Choice key={a.index} label={a.label} hint={a.lang} on={hs.audioTrack === a.index} onClick={() => setAudio(a.index)} />
                  ))}
                </SubMenu>
              )}
              {menu === "subs" && (
                <SubMenu title="Subtítulos" back={() => setMenu("root")}>
                  <Choice label="Desactivados" on={!subId} onClick={() => (setSubId(null), setPrefs({ subtitleLang: null }))} />
                  {hs.subtitleTracks.map((t) => (
                    <Choice key={t.id} label={t.label} hint={t.lang} on={subId === t.id} onClick={() => (setSubId(t.id), setPrefs({ subtitleLang: t.lang || null }))} />
                  ))}
                  {!hs.subtitleTracks.length && (
                    <div className="px-3 py-2 text-xs text-white/70">
                      <p className="font-semibold text-white">Sin pistas de subtítulos</p>
                      <p className="mt-1 text-white/60">
                        El episodio no ofrece subtítulos seleccionables. Si el video los trae, están incrustados en la imagen y no se pueden cambiar desde aquí.
                      </p>
                    </div>
                  )}
                  {subId && (
                    <div className="mt-1 border-t border-white/10 px-3 py-2">
                      <p className="text-xs text-white/60">Sincronización de subtítulos</p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <button className="k-btn k-btn-sm bg-white/10 text-white" onClick={() => setSubDelay((d) => Math.round((d - 0.25) * 100) / 100)} aria-label="Mostrar subtítulos antes">
                          −0.25s
                        </button>
                        <span className="flex-1 text-center font-mono text-xs tabular-nums">{subDelay > 0 ? "+" : ""}{subDelay.toFixed(2)}s</span>
                        <button className="k-btn k-btn-sm bg-white/10 text-white" onClick={() => setSubDelay((d) => Math.round((d + 0.25) * 100) / 100)} aria-label="Mostrar subtítulos después">
                          +0.25s
                        </button>
                      </div>
                    </div>
                  )}
                </SubMenu>
              )}
              {menu === "caption-style" && (
                <SubMenu title="Estilo de subtítulos" back={() => setMenu("root")}>
                  <p className="px-3 pt-1 text-xs text-white/60">Tamaño de fuente</p>
                  <div className="flex gap-1 px-2 py-1.5">
                    {(["s", "m", "l", "xl"] as const).map((s) => (
                      <button key={s} className={cn("flex-1 rounded py-1.5 text-xs uppercase font-bold", prefs.subtitleStyle.size === s ? "bg-white text-black" : "bg-white/10")} onClick={() => setPrefs({ subtitleStyle: { ...prefs.subtitleStyle, size: s } })} aria-pressed={prefs.subtitleStyle.size === s}>
                        {s}
                      </button>
                    ))}
                  </div>
                  <p className="px-3 pt-1 text-xs text-white/60">Color del texto</p>
                  <div className="flex gap-1 px-2 py-1.5">
                    {(["white", "yellow", "cyan"] as const).map((c) => (
                      <button key={c} className={cn("flex-1 rounded py-1.5 text-xs capitalize font-medium", prefs.subtitleStyle.color === c ? "ring-2 ring-white" : "")} style={{ color: CAPTION_COLORS[c], background: "rgb(255 255 255 / 0.1)" }} onClick={() => setPrefs({ subtitleStyle: { ...prefs.subtitleStyle, color: c } })} aria-pressed={prefs.subtitleStyle.color === c}>
                        {c === "white" ? "Blanco" : c === "yellow" ? "Amarillo" : "Cian"}
                      </button>
                    ))}
                  </div>
                  <p className="px-3 pt-1 text-xs text-white/60">Fondo</p>
                  <div className="flex gap-1 px-2 py-1.5">
                    {(["none", "shadow", "box"] as const).map((b) => (
                      <button key={b} className={cn("flex-1 rounded py-1.5 text-xs capitalize", prefs.subtitleStyle.background === b ? "bg-white text-black" : "bg-white/10")} onClick={() => setPrefs({ subtitleStyle: { ...prefs.subtitleStyle, background: b } })} aria-pressed={prefs.subtitleStyle.background === b}>
                        {b}
                      </button>
                    ))}
                  </div>
                </SubMenu>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Episode selector */}
        <AnimatePresence>
          {showEpisodes && onNavigateEpisode && (
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 38 }}
              className="absolute inset-y-0 right-0 z-[25] w-[min(85%,320px)] overflow-y-auto bg-black/90 p-3 text-white backdrop-blur"
              role="dialog"
              aria-label="Episodios"
            >
              <p className="px-2 pb-2 text-xs uppercase tracking-wider text-white/60">{grant.series.title}</p>
              <ul className="space-y-1">
                {grant.episodes.map((ep) => {
                  const p = useProgress.getState().get(grant.series.id, ep.id);
                  return (
                    <li key={ep.id}>
                      <button
                        disabled={locked}
                        className={cn("flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-white/10 disabled:opacity-50", ep.id === grant.episode.id && "bg-white/15")}
                        onClick={() => (setShowEpisodes(false), onNavigateEpisode(ep.id))}
                        aria-current={ep.id === grant.episode.id ? "true" : undefined}
                      >
                        <span className="w-6 text-center font-mono text-white/60">{ep.number}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{ep.title}</span>
                          {p && (p.completed || p.position > 0) && (
                            <span className="block h-0.5 w-full overflow-hidden rounded bg-white/15">
                              <span className="block h-full bg-primary" style={{ width: `${p.completed ? 100 : (p.position / p.duration) * 100}%` }} />
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-white/50">{formatDuration(ep.duration)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function CtrlButton({ label, onClick, children, pressed, disabled, className }: { label: string; onClick: () => void; children: ReactNode; pressed?: boolean; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      className={cn("grid size-10 shrink-0 place-items-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:bg-white/20 disabled:opacity-40", pressed && "text-[var(--k-accent)]", className)}
    >
      {children}
    </button>
  );
}

function MenuRow({ icon, label, value, onClick, disabled }: { icon: ReactNode; label: string; value: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-left text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:text-white/50"
    >
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1 truncate whitespace-nowrap">{label}</span>
      <span className="max-w-[104px] shrink-0 truncate text-xs text-white/65">{value}</span>
      <ChevronRight className="size-4 shrink-0 text-white/50" aria-hidden />
    </button>
  );
}

function ToggleRow({ label, on, onChange, icon }: { label: string; on: boolean; onChange: (v: boolean) => void; icon?: ReactNode }) {
  return (
    <button role="menuitemcheckbox" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-left hover:bg-white/10">
      {icon ?? <span className="size-4" />}
      <span className="flex-1">{label}</span>
      <span className={cn("relative h-5 w-9 rounded-full transition-colors", on ? "bg-[var(--k-primary)]" : "bg-white/25")} aria-hidden>
        <span className={cn("absolute top-0.5 size-4 rounded-full bg-white transition-[left]", on ? "left-[18px]" : "left-0.5")} />
      </span>
    </button>
  );
}

function SubMenu({ title, back, children }: { title: string; back?: () => void; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-white/10 px-2 pb-1.5 pt-1">
        {back && (
          <button onClick={back} className="rounded px-1.5 py-1 text-white/70 hover:bg-white/10" aria-label="Atrás">
            ‹
          </button>
        )}
        <span className="text-xs font-semibold uppercase tracking-wider text-white/70">{title}</span>
      </div>
      <div className="pt-1">{children}</div>
    </div>
  );
}

function Choice({ label, hint, on, onClick }: { label: string; hint?: string; on: boolean; onClick: () => void }) {
  return (
    <button role="menuitemradio" aria-checked={on} onClick={onClick} className="flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-left hover:bg-white/10">
      <span className="grid size-4 place-items-center">{on && <Check className="size-4" />}</span>
      <span className="flex-1">{label}</span>
      {hint && <span className="text-xs text-white/50">{hint}</span>}
    </button>
  );
}
