import type { MediaAsset } from "./types";

/**
 * Reproducción directa (sin proxy) de ficheros progresivos.
 *
 * Por qué existe: cada episodio HLS se pide en trozos (~350–400 peticiones) y cada
 * trozo consume cuota del Worker y ancho de banda de la VPS. Un MP4 se pide una vez
 * (con `Range`) y el navegador lo baja del CDN de origen, así que no cuesta nada.
 *
 * Requisitos comprobados el 13/12/2026 contra mp4upload:
 * - Sin `Referer` devuelve `206` y `Content-Range`; con el `Referer` de orunei.sbs
 *   devuelve `403`. Por eso `/watch` se sirve con `Referrer-Policy: no-referrer`.
 * - No manda `Access-Control-Allow-Origin`, pero un `<video src>` no necesita CORS
 *   (solo `fetch`/hls.js lo necesitan). Por eso aquí solo admitimos `mp4`, nunca `m3u8`.
 */
export const DIRECT_MEDIA_HOSTS = ["mp4upload.com", "yourupload.com", "cdn.anihoshi.tv"] as const;

/** Extrae el destino real de una URL de proxy y decide si se puede pedir directo. */
export function directPlaybackTarget(src: string): string | null {
  if (!src) return null;
  try {
    const outer = new URL(src);
    const target = outer.searchParams.get("url");
    if (!target) return null;
    const inner = new URL(target);
    if (inner.protocol !== "https:") return null;
    if (/\.m3u8$/i.test(inner.pathname)) return null;
    const host = inner.hostname.toLowerCase();
    const allowed = DIRECT_MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    return allowed ? inner.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Devuelve el asset con `direct` y `fallbackSrc` cuando el origen lo permite.
 * El proxy se conserva intacto en `src` como red de seguridad.
 */
export function withDirectPlayback(asset: MediaAsset): MediaAsset {
  if (asset.kind !== "mp4" || asset.direct) return asset;
  const direct = directPlaybackTarget(asset.src);
  if (!direct || direct === asset.src) return asset;
  return { ...asset, direct, fallbackSrc: asset.src };
}
