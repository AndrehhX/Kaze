/** Preferencia de códec del reproductor web. */
export type CodecPreference = "av1" | "h264";

/** Clave de localStorage: la elección sobrevive entre episodios y sesiones. */
export const CODEC_PREF_KEY = "kaze:codec-preference";

type NavLike = { userAgent?: string; platform?: string; maxTouchPoints?: number };

/** ¿Este navegador puede decodificar AV1? Sin MediaSource (SSR o navegador raro) se asume que sí. */
export function canDecodeAv1(): boolean {
  if (typeof MediaSource === "undefined" || typeof MediaSource.isTypeSupported !== "function") return true;
  return MediaSource.isTypeSupported('video/mp4; codecs="av01.0.05M.08"');
}

/**
 * Apple móvil (iOS/iPadOS) no decodifica AV1 por hardware: pedir AV1 ahí deja el
 * reproductor 15 s bloqueado antes de fallar. iPadOS se anuncia como Mac con
 * pantalla táctil.
 */
export function isAppleMobile(nav: NavLike): boolean {
  const ua = nav.userAgent ?? "";
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isIPadOS = nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1;
  return isIOS || isIPadOS;
}

/**
 * Códec inicial: H.264 en Apple, si el navegador no sabe decodificar AV1 (pantalla
 * negra) o si la persona ya eligió "compatible" antes (pantalla en verde = AV1
 * defectuoso, y no siempre da error).
 */
export function initialCodecPreference(
  stored: string | null,
  nav: NavLike,
  av1Supported = canDecodeAv1(),
): CodecPreference {
  if (stored === "h264") return "h264";
  if (!av1Supported) return "h264";
  return isAppleMobile(nav) ? "h264" : "av1";
}
