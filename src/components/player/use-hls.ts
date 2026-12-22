"use client";

/* eslint-disable react-hooks/immutability, react-hooks/set-state-in-effect -- the player drives imperative browser media APIs (HTMLVideoElement, hls.js, TextTrack) from effects and handlers by design. */

import { useCallback, useEffect, useRef, useState } from "react";
import type Hls from "hls.js";
import type { MediaAsset } from "@/lib/media/types";

export type QualityLevel = { index: number; height: number; bitrate: number; label: string };
export type AudioTrack = { index: number; label: string; lang: string };
export type SubTrack = { id: string; label: string; lang: string; source: "sidecar" | "hls" | "native"; hlsIndex?: number };

export type HlsState = {
  levels: QualityLevel[];
  currentLevel: number;
  autoLevel: boolean;
  audioTracks: AudioTrack[];
  audioTrack: number;
  subtitleTracks: SubTrack[];
  fatal: string | null;
  engine: "hls.js" | "native" | "progressive" | null;
};

/**
 * Attaches an authorized HLS/MP4 asset to a <video>. Uses hls.js where MSE is
 * available, native HLS on Safari/iOS, and plain src for progressive files.
 */
export function useHls(video: HTMLVideoElement | null, asset: MediaAsset, retryKey: number, onCodecError?: () => void) {
  const hlsRef = useRef<Hls | null>(null);
  const [state, setState] = useState<HlsState>({ levels: [], currentLevel: -1, autoLevel: true, audioTracks: [], audioTrack: 0, subtitleTracks: [], fatal: null, engine: null });

  useEffect(() => {
    if (!video) return;
    let destroyed = false;
    let removeListeners = () => {};
    const sidecar: SubTrack[] = asset.subtitles.map((s, i) => ({ id: `side-${i}`, label: s.label, lang: s.lang, source: "sidecar" }));
    setState((s) => ({ ...s, fatal: null, levels: [], audioTracks: [], subtitleTracks: sidecar }));

    if (asset.kind === "mp4") {
      // MP4 directo: el navegador pide `Range` al CDN de origen y no necesita CORS.
      // Si el CDN rechaza la reproducción (enlace caducado, host caído), se vuelve al proxy.
      const fallback = asset.direct && asset.fallbackSrc ? asset.fallbackSrc : null;
      video.src = asset.direct || asset.src;
      setState((s) => ({ ...s, engine: "progressive" }));
      const onMp4Error = () => {
        if (fallback && video.getAttribute("src") !== fallback) {
          video.src = fallback;
          video.load();
          return;
        }
        onCodecError?.();
      };
      video.addEventListener("error", onMp4Error);
      return () => {
        video.removeEventListener("error", onMp4Error);
        video.pause();
      };
    }

    (async () => {
      // Priorizar el reproductor nativo por hardware de Apple en iPadOS/iOS para evitar cuellos de botella de MSE
      const isAppleDevice =
        typeof window !== "undefined" &&
        (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

      // En reproducción nativa (Safari/iOS) las pistas no llegan por eventos de hls.js:
      // se enumeran directamente del <video> en cuanto el manifiesto las registra.
      type NativeAudioTrack = { label?: string; language?: string; enabled: boolean };
      type NativeMediaElement = HTMLVideoElement & {
        audioTracks?: { length: number; [index: number]: NativeAudioTrack; addEventListener?: EventTarget["addEventListener"]; removeEventListener?: EventTarget["removeEventListener"] };
      };
      const nativeVideo = video as NativeMediaElement;
      const syncNativeTracks = () => {
        const textTracks: SubTrack[] = Array.from(video.textTracks)
          .filter((t) => t.kind === "subtitles" || t.kind === "captions")
          .map((t, i) => ({ id: `native-${i}`, label: t.label || t.language || `Subtítulos ${i + 1}`, lang: t.language || "", source: "native" as const }));
        const audioList = nativeVideo.audioTracks;
        const audioTracks: AudioTrack[] = [];
        if (audioList) {
          for (let i = 0; i < audioList.length; i++) {
            const t = audioList[i];
            audioTracks.push({ index: i, label: t.label || t.language || `Audio ${i + 1}`, lang: t.language || "" });
          }
        }
        setState((s) => ({ ...s, subtitleTracks: [...sidecar, ...textTracks], audioTracks }));
      };
      const attachNative = () => {
        setState((s) => ({ ...s, engine: "native" }));
        const onChange = () => syncNativeTracks();
        video.textTracks.addEventListener("addtrack", onChange);
        nativeVideo.audioTracks?.addEventListener?.("addtrack", onChange);
        video.addEventListener("loadedmetadata", onChange);
        syncNativeTracks();
        return () => {
          video.textTracks.removeEventListener("addtrack", onChange);
          nativeVideo.audioTracks?.removeEventListener?.("addtrack", onChange);
          video.removeEventListener("loadedmetadata", onChange);
        };
      };

      if (isAppleDevice && video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = asset.src;
        const detachNative = attachNative();
        const onNativeErr = () => {
          if ((video.error?.code === 3 || video.error?.code === 4) && onCodecError) {
            onCodecError();
          }
        };
        video.addEventListener("error", onNativeErr, { once: true });
        removeListeners = () => {
          detachNative();
          video.removeEventListener("error", onNativeErr);
        };
        return;
      }

      const { default: HlsCtor } = await import("hls.js");
      if (destroyed) return;
      if (!HlsCtor.isSupported()) {
        if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = asset.src;
          const detachNative = attachNative();
          const onNativeErr = () => {
            if ((video.error?.code === 3 || video.error?.code === 4) && onCodecError) {
              onCodecError();
            }
          };
          video.addEventListener("error", onNativeErr, { once: true });
          removeListeners = () => {
            detachNative();
            video.removeEventListener("error", onNativeErr);
          };
        } else {
          setState((s) => ({ ...s, fatal: "Este navegador no puede reproducir flujos HLS." }));
        }
        return;
      }
      const hls = new HlsCtor({
        enableWorker: true,
        capLevelToPlayerSize: true,
        startLevel: -1,
        backBufferLength: 60,
        // Consumo: hls.js por defecto puede bajar hasta 10 min por adelantado (maxMaxBufferLength 600).
        // Si alguien cierra antes, eso se pidió al Worker y a la VPS para nada. 30–60 s bastan para
        // que no se corte y la calidad es la misma.
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        maxBufferSize: 40 * 1000 * 1000,
        // Text tracks are rendered by our own caption layer (styling + delay).
        renderTextTracksNatively: true,
      });
      hlsRef.current = hls;

      const onVideoDecodeErr = () => {
        if ((video.error?.code === 3 || video.error?.code === 4) && onCodecError) {
          hls.destroy();
          hlsRef.current = null;
          onCodecError();
        }
      };
      video.addEventListener("error", onVideoDecodeErr);
      removeListeners = () => video.removeEventListener("error", onVideoDecodeErr);

      hls.attachMedia(video);
      hls.on(HlsCtor.Events.MEDIA_ATTACHED, () => hls.loadSource(asset.src));
      hls.on(HlsCtor.Events.MANIFEST_PARSED, (_e, data) => {
        const levels = data.levels
          .map((l, index) => ({ index, height: l.height, bitrate: l.bitrate, label: l.height ? `${l.height}p` : `${Math.round(l.bitrate / 1000)} kbps` }))
          .filter((l) => l.height > 0 || data.levels.length === 1);
        setState((s) => ({ ...s, levels, engine: "hls.js" }));
      });
      hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_e, d) => setState((s) => ({ ...s, currentLevel: d.level, autoLevel: hls.autoLevelEnabled })));
      hls.on(HlsCtor.Events.AUDIO_TRACKS_UPDATED, (_e, d) =>
        setState((s) => ({ ...s, audioTracks: d.audioTracks.map((t, index) => ({ index, label: t.name || t.lang || `Track ${index + 1}`, lang: t.lang ?? "" })), audioTrack: hls.audioTrack })),
      );
      hls.on(HlsCtor.Events.AUDIO_TRACK_SWITCHED, (_e, d) => setState((s) => ({ ...s, audioTrack: d.id })));
      hls.on(HlsCtor.Events.SUBTITLE_TRACKS_UPDATED, (_e, d) =>
        setState((s) => ({
          ...s,
          subtitleTracks: [...sidecar, ...d.subtitleTracks.map((t, i) => ({ id: `hls-${i}`, label: t.name || t.lang || `Subtitles ${i + 1}`, lang: t.lang ?? "", source: "hls" as const, hlsIndex: i }))],
        })),
      );
      let mediaRecoveries = 0;
      hls.on(HlsCtor.Events.ERROR, (_e, data) => {
        const detailsStr = String(data.details || "").toLowerCase();
        const isCodecError =
          data.details === "bufferAddCodecError" ||
          detailsStr.includes("codec") ||
          detailsStr.includes("incompatible") ||
          (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && (video.error?.code === 3 || video.error?.code === 4));

        if (isCodecError && onCodecError) {
          video.removeEventListener("error", onVideoDecodeErr);
          hls.destroy();
          hlsRef.current = null;
          onCodecError();
          return;
        }

        if (!data.fatal) return;
        if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
          mediaRecoveries++;
          hls.recoverMediaError();
          return;
        }
        if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR) {
          setState((s) => ({ ...s, fatal: navigator.onLine ? "No se pudo conectar con el video. Puede que el servidor no esté disponible." : "No tienes conexión. Vuelve a conectarte para seguir viendo." }));
        } else {
          setState((s) => ({ ...s, fatal: "No se pudo decodificar este video." }));
        }
        hls.destroy();
        hlsRef.current = null;
      });
    })().catch(() => setState((s) => ({ ...s, fatal: "No se pudo cargar el reproductor." })));

    return () => {
      destroyed = true;
      removeListeners();
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [video, asset.src, asset.direct, asset.fallbackSrc, asset.kind, asset.subtitles, retryKey]);

  const setLevel = useCallback((index: number) => {
    const h = hlsRef.current;
    if (!h) return;
    h.currentLevel = index; // -1 → auto
    setState((s) => ({ ...s, autoLevel: index === -1, currentLevel: index === -1 ? s.currentLevel : index }));
  }, []);
  const setAudio = useCallback((index: number) => {
    if (hlsRef.current) {
      hlsRef.current.audioTrack = index;
      return;
    }
    // Safari/iOS nativo: AudioTrackList no es estándar, pero existe en el elemento.
    const list = (video as (HTMLVideoElement & { audioTracks?: { length: number; [i: number]: { enabled: boolean } } }) | null)?.audioTracks;
    if (!list) return;
    for (let i = 0; i < list.length; i++) list[i].enabled = i === index;
    setState((s) => ({ ...s, audioTrack: index }));
  }, [video]);
  const setHlsSubtitle = useCallback((index: number) => {
    const h = hlsRef.current;
    if (!h) return;
    h.subtitleTrack = index;
    h.subtitleDisplay = index >= 0;
  }, []);
  return { state, hls: hlsRef, setLevel, setAudio, setHlsSubtitle };
}
