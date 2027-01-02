"use client";

import Link from "next/link";
import Image from "next/image";
import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight, Clapperboard, EyeOff, Film, Info, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaHero } from "@/lib/anilist/types";
import { cleanDescription, cn, formatLabel, statusLabel, genreLabel } from "@/lib/utils";
import { useKazeMotion } from "@/lib/motion";
import { useLibrary } from "@/stores/library";
import { ListMenu } from "@/components/anime/list-actions";
import { displayTitle, ScorePill } from "@/components/anime/anime-card";
import { TrailerDialog } from "@/components/anime/trailer-dialog";

const SLIDE_MS = 8000;
const PREVIEW_SLIDE_MS = 16000;
const PREVIEW_DELAY_MS = 650;

type HeroClipEntry = { src?: string };
type HeroClipManifest = { clips?: Record<string, HeroClipEntry> };

function safeHeroClipSrc(manifest: HeroClipManifest | null, id?: number): string | null {
  if (!manifest?.clips || !id) return null;
  const src = manifest.clips[String(id)]?.src;
  return typeof src === "string" && /^\/hero-clips\/\d+\.mp4(?:\?[\w=-]+)?$/.test(src) ? src : null;
}

export function HeroCarousel({
  items,
  kickerPrefix,
  trendingIds,
  logos = {},
  fanarts = {},
}: {
  items: MediaHero[];
  kickerPrefix: string;
  trendingIds: number[];
  logos?: Record<number, string>;
  fanarts?: Record<number, string>;
}) {
  const kicker = (i: number) => {
    const cur = items[i];
    const rank = trendingIds.indexOf(cur?.id);
    const year = cur?.seasonYear ?? cur?.startDate?.year;
    if (rank >= 0) return year ? `Tendencia #${rank + 1} · ${year}` : `Tendencia #${rank + 1}`;
    return `Popular · ${kickerPrefix}`;
  };
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [trailer, setTrailer] = useState<MediaHero | null>(null);
  const [progressKey, setProgressKey] = useState(0);
  const [failedLogos, setFailedLogos] = useState<Record<number, boolean>>({});
  const [canAutoPreview, setCanAutoPreview] = useState(false);
  const [previewEnabled, setPreviewEnabled] = useState(true);
  const [clipManifest, setClipManifest] = useState<HeroClipManifest | null>(null);
  const [readyForId, setReadyForId] = useState<number | null>(null);
  const [playingForId, setPlayingForId] = useState<number | null>(null);
  const [failedClips, setFailedClips] = useState<Record<number, boolean>>({});
  const [previewMuted, setPreviewMuted] = useState(true);
  const { reduced, theme } = useKazeMotion();
  const regionRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const count = items.length;
  const item = items[index];
  const entry = useLibrary((s) => (item ? s.entries[item.id] : undefined));
  const activeClipSrc = item && !failedClips[item.id] ? safeHeroClipSrc(clipManifest, item.id) : null;
  const stopped = paused || userPaused || Boolean(trailer) || reduced || !previewMuted;

  const safeTrailerId =
    item?.trailer?.site === "youtube" && /^[\w-]{6,20}$/.test(item.trailer.id)
      ? item.trailer.id
      : null;

  const go = useCallback(
    (i: number) => {
      setIndex(((i % count) + count) % count);
      setProgressKey((k) => k + 1);
      setReadyForId(null);
      setPlayingForId(null);
      setPreviewMuted(true);
    },
    [count],
  );

  // Solo activa mini-clips MP4 en escritorio/laptop con puntero fino y sin ahorro de datos.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px) and (pointer: fine)");
    const readSaveData = () =>
      Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
    const update = () => setCanAutoPreview(mq.matches && !readSaveData());
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    if (!canAutoPreview || reduced) return;
    const ctrl = new AbortController();
    fetch("/hero-clips/manifest.json", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: HeroClipManifest | null) => {
        if (data?.clips) setClipManifest(data);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [canAutoPreview, reduced]);

  const activeSlideDuration = canAutoPreview && previewEnabled && activeClipSrc ? PREVIEW_SLIDE_MS : SLIDE_MS;

  useEffect(() => {
    if (stopped || count < 2) return;
    const t = setTimeout(() => go(index + 1), activeSlideDuration);
    return () => clearTimeout(t);
  }, [index, stopped, count, go, progressKey, activeSlideDuration]);

  useEffect(() => {
    const onVis = () => setPaused(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    if (!item || !canAutoPreview || !previewEnabled || !activeClipSrc || trailer || reduced) return;
    const id = item.id;
    const timer = setTimeout(() => setReadyForId(id), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [item, canAutoPreview, previewEnabled, activeClipSrc, trailer, reduced]);

  const togglePreviewMute = () => {
    const nextMuted = !previewMuted;
    setPreviewMuted(nextMuted);
    if (videoRef.current) videoRef.current.muted = nextMuted;
  };

  if (!item) return null;
  const title = displayTitle(item);
  const desc = cleanDescription(item.description);
  const studio = item.studios.nodes[0]?.name;
  const tint = item.coverImage.color ?? "var(--k-primary)";
  const nativeTitle =
    item.title.native && item.title.native.trim().toLowerCase() !== title.trim().toLowerCase()
      ? item.title.native
      : null;

  const targetEp = entry?.progress ? Math.min(entry.progress + 1, item.episodes ?? entry.progress + 1) : 1;
  const playLabel = entry?.progress ? `Continuar Ep. ${targetEp}` : "Ver ahora";

  const showVideoClip = Boolean(canAutoPreview && previewEnabled && readyForId === item.id && activeClipSrc && !trailer && !reduced);
  const videoPlaying = playingForId === item.id;
  const bgArt = fanarts[item.id] ?? item.bannerImage;

  const titleLen = title.length;
  const titleSizeClass =
    titleLen > 40
      ? "text-2xl sm:text-3xl md:text-4xl xl:text-[2.75rem] leading-[1.08]"
      : titleLen > 24
        ? "text-3xl sm:text-4xl md:text-5xl xl:text-[3.5rem] leading-[1.02]"
        : "text-4xl sm:text-5xl md:text-6xl xl:text-[4.25rem] leading-[0.96]";

  return (
    <section
      ref={regionRef}
      aria-roledescription="carrusel"
      aria-label="Anime destacado"
      translate="no"
      suppressHydrationWarning
      className="relative isolate z-0 -mt-[var(--k-nav-h)] h-[min(76svh,640px)] min-h-[500px] max-h-[680px] md:h-[min(82svh,640px)] md:min-h-[560px] overflow-hidden notranslate flex flex-col justify-between"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => !regionRef.current?.contains(e.relatedTarget as Node) && setPaused(false)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(index + 1);
        if (e.key === "ArrowLeft") go(index - 1);
      }}
    >
      {/* Background layers */}
      <div className="absolute inset-0 z-0 overflow-hidden bg-bg" aria-hidden>
        <AnimatePresence initial={false}>
          <motion.div
            key={item.id}
            className="absolute inset-0"
            initial={{ opacity: 0, scale: reduced ? 1 : 1.04 }}
            animate={{ opacity: 1, scale: reduced ? 1 : 1.08 }}
            exit={{ opacity: 0 }}
            transition={{ opacity: { duration: reduced ? 0.2 : 0.85 }, scale: { duration: reduced ? 0.2 : 12, ease: "linear" } }}
          >
            {bgArt ? (
              <Image
                src={bgArt}
                alt=""
                fill
                priority={index === 0}
                loading={index === 0 ? "eager" : "lazy"}
                fetchPriority={index === 0 ? "high" : "auto"}
                sizes="100vw"
                className={cn("object-cover object-[50%_28%]", theme === "zen" && "saturate-[0.85]")}
                unoptimized
              />
            ) : (
              <Image
                src={item.coverImage.extraLarge ?? ""}
                alt=""
                fill
                priority={index === 0}
                loading={index === 0 ? "eager" : "lazy"}
                fetchPriority={index === 0 ? "high" : "auto"}
                sizes="100vw"
                className="scale-125 object-cover blur-2xl"
                unoptimized
              />
            )}
          </motion.div>
        </AnimatePresence>

        {/* Mini-clip MP4 nativo estilo Netflix (solo escritorio, sin UI ni controles externos) */}
        {showVideoClip && activeClipSrc && (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- Clip visual decorativo mudo (aria-hidden) en el fondo del Hero
          <video
            ref={videoRef}
            key={`${item.id}-${activeClipSrc}`}
            src={activeClipSrc}
            autoPlay
            muted={previewMuted}
            loop
            playsInline
            preload="auto"
            aria-hidden="true"
            onPlaying={() => setPlayingForId(item.id)}
            onError={() => setFailedClips((prev) => ({ ...prev, [item.id]: true }))}
            className={cn(
              "pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-700",
              theme === "zen" && "saturate-[0.85]",
              videoPlaying ? "opacity-100" : "opacity-0",
            )}
          />
        )}

        <div
          className="pointer-events-none absolute inset-0 z-[1] transition-colors duration-1000"
          style={{ background: `radial-gradient(ellipse at 78% 35%, ${tint}2e, transparent 60%)` }}
        />
        <div className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-r from-bg via-bg/75 to-transparent" />
        <div className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-t from-bg via-bg/35 to-bg/25" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-[72%] bg-gradient-to-t from-bg via-bg/85 to-transparent md:hidden" />
        {theme === "cyber" && <div className="k-scanlines z-[1] opacity-60" />}
      </div>

      <div className="container-k relative z-10 flex h-full items-end pb-20 sm:pb-24 pt-[calc(var(--k-nav-h)+1rem)] md:items-center">
        <div className="max-w-2xl flex flex-col justify-center" aria-live={stopped ? "polite" : "off"}>
          <motion.div
            key={item.id}
            role="group"
            aria-roledescription="diapositiva"
            aria-label={`${index + 1} de ${count}: ${title}`}
            translate="no"
            suppressHydrationWarning
            initial={reduced ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduced ? 0.15 : 0.35, ease: "easeOut" }}
          >
            <p className="k-label mb-2 flex items-center gap-3 text-primary-ink" suppressHydrationWarning>
              <span className="h-px w-8 bg-current" aria-hidden />
              {kicker(index)}
            </p>
            {logos[item.id] && !failedLogos[item.id] ? (
              <div className="mb-1">
                <h1 className="sr-only">{title}</h1>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={logos[item.id]}
                  alt={title}
                  loading="eager"
                  referrerPolicy="no-referrer"
                  ref={(img) => {
                    if (img?.complete && img.naturalWidth && img.naturalHeight && img.naturalWidth / img.naturalHeight < 1.5) {
                      setFailedLogos((prev) => ({ ...prev, [item.id]: true }));
                    }
                  }}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth && img.naturalHeight && img.naturalWidth / img.naturalHeight < 1.5) {
                      setFailedLogos((prev) => ({ ...prev, [item.id]: true }));
                    }
                  }}
                  onError={() => setFailedLogos((prev) => ({ ...prev, [item.id]: true }))}
                  className="max-h-20 sm:max-h-24 md:max-h-28 max-w-[min(85vw,420px)] w-auto object-contain object-left drop-shadow-[0_4px_24px_rgb(0_0_0/0.65)]"
                />
              </div>
            ) : (
              <h1
                className={cn(
                  "font-display text-balance-k max-w-2xl xl:max-w-3xl line-clamp-2 overflow-hidden break-words drop-shadow-[0_2px_16px_rgb(0_0_0/0.45)]",
                  titleSizeClass,
                )}
                title={title}
                suppressHydrationWarning
              >
                {title}
              </h1>
            )}
            {nativeTitle && (
              <p
                className="k-jp mt-1.5 line-clamp-1 max-w-xl text-xs sm:text-sm text-fg/65"
                lang="ja"
                title={nativeTitle}
              >
                {nativeTitle}
              </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs sm:text-sm text-fg/85">
              <ScorePill score={item.averageScore} className="text-xs sm:text-sm text-fg" />
              {item.episodes && <span suppressHydrationWarning>{item.episodes} episodios</span>}
              {item.status && (
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn("size-1.5 rounded-full", item.status === "RELEASING" ? "bg-success" : "bg-muted")} aria-hidden />
                  {statusLabel(item.status)}
                </span>
              )}
              {item.format && <span>{formatLabel(item.format)}</span>}
              {studio && <span className="text-fg/70">{studio}</span>}
            </div>
            <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Géneros">
              {item.genres.slice(0, 4).map((g) => (
                <li key={g}>
                  <Link href={`/discover?genres=${encodeURIComponent(g)}`} className="k-chip !py-1 !px-2.5 text-xs backdrop-blur">
                    {genreLabel(g)}
                  </Link>
                </li>
              ))}
            </ul>
            {desc && (
              <p className="line-clamp-3 mt-3 max-w-xl text-xs sm:text-[0.9375rem] leading-relaxed text-fg/80 max-sm:line-clamp-2">
                {desc}
              </p>
            )}
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Link href={`/watch/${item.id}/${targetEp}`} prefetch={false} className="k-btn k-btn-primary font-bold shadow-lg shadow-primary/25">
                <Play className="size-4 fill-current" aria-hidden /> {playLabel}
              </Link>
              <ListMenu media={item} className="!bg-surface/80 backdrop-blur" />
              <Link href={`/anime/${item.id}`} prefetch={false} className="k-btn k-btn-ghost backdrop-blur">
                <Info className="size-4" aria-hidden /> Más info
              </Link>
              {safeTrailerId && (
                <button
                  type="button"
                  className="k-btn k-btn-ghost backdrop-blur"
                  onClick={() => setTrailer(item)}
                >
                  <Clapperboard className="size-4" aria-hidden /> Tráiler
                </button>
              )}
            </div>
          </motion.div>
        </div>
      </div>

      {/* Slide navigation & preview controls */}
      <div className="container-k absolute inset-x-0 bottom-4 z-20 flex items-center gap-3">
        <span className="k-outline-num text-2xl sm:text-3xl max-sm:hidden" aria-hidden>
          {String(index + 1).padStart(2, "0")}
        </span>
        <div className="flex flex-1 gap-1.5" role="tablist" aria-label="Elegir título destacado">
          {items.map((it, i) => (
            <button
              key={it.id}
              role="tab"
              aria-selected={i === index}
              aria-label={`Ver ${displayTitle(it)}`}
              onClick={() => go(i)}
              className="group relative h-10 flex-1 max-w-24"
            >
              <span className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-fg/20">
                {i === index && (
                  <span
                    key={progressKey}
                    className="block h-full origin-left rounded-full bg-gradient-to-r from-primary to-accent"
                    style={{ animation: stopped ? "none" : `k-hero-progress ${activeSlideDuration}ms linear forwards`, transform: stopped ? "scaleX(1)" : undefined }}
                  />
                )}
                {i < index && <span className="block h-full bg-fg/50" />}
              </span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {canAutoPreview && activeClipSrc && (
            <>
              <button
                type="button"
                className="k-btn k-btn-ghost k-btn-icon k-btn-sm min-h-10 min-w-10 backdrop-blur"
                onClick={togglePreviewMute}
                aria-label={previewMuted ? "Activar sonido de vista previa" : "Silenciar vista previa"}
                aria-pressed={!previewMuted}
                title={previewMuted ? "Activar sonido" : "Silenciar"}
              >
                {previewMuted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
              </button>
              <button
                type="button"
                className="k-btn k-btn-ghost k-btn-icon k-btn-sm min-h-10 min-w-10 backdrop-blur"
                onClick={() => {
                  const next = !previewEnabled;
                  setPreviewEnabled(next);
                  if (!next) {
                    setReadyForId(null);
                    setPlayingForId(null);
                    setPreviewMuted(true);
                  }
                }}
                aria-label={previewEnabled ? "Ocultar vista previa animada" : "Mostrar vista previa animada"}
                aria-pressed={previewEnabled}
                title={previewEnabled ? "Ocultar vista previa" : "Vista previa"}
              >
                {previewEnabled ? <Film className="size-4" /> : <EyeOff className="size-4" />}
              </button>
            </>
          )}
          <button type="button" className="k-btn k-btn-ghost k-btn-icon k-btn-sm min-h-10 min-w-10 backdrop-blur" onClick={() => go(index - 1)} aria-label="Título anterior">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" className="k-btn k-btn-ghost k-btn-icon k-btn-sm min-h-10 min-w-10 backdrop-blur" onClick={() => setUserPaused((p) => !p)} aria-label={userPaused ? "Reanudar rotación automática" : "Pausar rotación automática"} aria-pressed={userPaused}>
            {userPaused ? <Play className="size-4" /> : <Pause className="size-4" />}
          </button>
          <button type="button" className="k-btn k-btn-ghost k-btn-icon k-btn-sm min-h-10 min-w-10 backdrop-blur" onClick={() => go(index + 1)} aria-label="Siguiente título">
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
      <style>{`@keyframes k-hero-progress{from{transform:scaleX(0)}to{transform:scaleX(1)}}`}</style>
      {trailer?.trailer && <TrailerDialog open onOpenChange={(o) => !o && setTrailer(null)} youtubeId={trailer.trailer.id} title={displayTitle(trailer)} />}
    </section>
  );
}

export function HeroSkeleton() {
  return (
    <div className="relative -mt-[var(--k-nav-h)] min-h-[min(82svh,640px)] overflow-hidden">
      <div className="k-skeleton absolute inset-0 !rounded-none opacity-60" />
      <div className="container-k relative flex min-h-[min(82svh,640px)] flex-col justify-end gap-4 pb-24">
        <div className="k-skeleton h-3 w-40" />
        <div className="k-skeleton h-16 w-[min(90%,560px)]" />
        <div className="k-skeleton h-4 w-72" />
        <div className="flex gap-2">
          <div className="k-skeleton h-11 w-36" />
          <div className="k-skeleton h-11 w-32" />
        </div>
      </div>
    </div>
  );
}
