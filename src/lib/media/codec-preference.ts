/** Preferencia de códec del reproductor web. */
export type CodecPreference = "av1" | "h264";

/** Clave de localStorage: la elección sobrevive entre episodios y sesiones. */
export const CODEC_PREF_KEY = "kaze:codec-preference";

type NavLike = { userAgent?: string; platform?: string; maxTouchPoints?: number };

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
 * Códec inicial: H.264 en Apple o si la persona ya eligió "compatible" antes
 * (pantalla en verde = decodificador AV1 defectuoso, y no siempre da error).
 */
export function initialCodecPreference(stored: string | null, nav: NavLike): CodecPreference {
  if (stored === "h264") return "h264";
  return isAppleMobile(nav) ? "h264" : "av1";
}
