/**
 * Lee la resolución real de un MP4 sin descargarlo entero.
 *
 * Recorre las cajas de nivel superior con peticiones `Range` mínimas, localiza
 * `moov` (al principio en faststart o al final) y saca el ancho/alto del `tkhd`
 * de la pista de vídeo. Nunca lanza: si el host no acepta Range o el formato no
 * es MP4, devuelve null y la resolución se queda como "sin verificar".
 */

export type Mp4Resolution = { width: number; height: number };

const HEADER_BYTES = 512 * 1024;
const TAIL_BYTES = 512 * 1024;
const MAX_MOOV_BYTES = 8 * 1024 * 1024;
const MAX_TOP_LEVEL_BOXES = 24;

type Box = { type: string; start: number; header: number; size: number };

function readBox(buf: Buffer, offset: number, end: number): Box | null {
  if (offset + 8 > end) return null;
  let size = buf.readUInt32BE(offset);
  const type = buf.toString('latin1', offset + 4, offset + 8);
  let header = 8;
  if (size === 1) {
    if (offset + 16 > end) return null;
    size = Number(buf.readBigUInt64BE(offset + 8));
    header = 16;
  } else if (size === 0) {
    size = end - offset;
  }
  if (size < header || offset + size > end) return null;
  return { type, start: offset, header, size };
}

function* childBoxes(buf: Buffer, start: number, end: number): Generator<Box> {
  let offset = start;
  while (offset + 8 <= end) {
    const box = readBox(buf, offset, end);
    if (!box) return;
    yield box;
    offset += box.size;
  }
}

/** Ancho/alto (16.16 fixed) del tkhd, o null si no es una pista con imagen. */
export function tkhdResolution(buf: Buffer, tkhd: Box): Mp4Resolution | null {
  const data = tkhd.start + tkhd.header;
  if (data + 4 > tkhd.start + tkhd.size) return null;
  const version = buf[data];
  const widthOffset = data + (version === 1 ? 88 : 76);
  if (widthOffset + 8 > tkhd.start + tkhd.size) return null;
  const width = buf.readUInt32BE(widthOffset) / 65536;
  const height = buf.readUInt32BE(widthOffset + 4) / 65536;
  return width > 0 && height > 0 ? { width: Math.round(width), height: Math.round(height) } : null;
}

/** Resolución máxima de vídeo dentro de un `moov` ya descargado. */
export function resolutionFromMoov(buf: Buffer, moovStart: number, moovEnd: number): Mp4Resolution | null {
  let best: Mp4Resolution | null = null;
  for (const trak of childBoxes(buf, moovStart, moovEnd)) {
    if (trak.type !== 'trak') continue;
    for (const child of childBoxes(buf, trak.start + trak.header, trak.start + trak.size)) {
      if (child.type !== 'tkhd') continue;
      const res = tkhdResolution(buf, child);
      if (res && (!best || res.height > best.height)) best = res;
    }
  }
  return best;
}

/** Busca `moov` en un trozo inicial del archivo; devuelve también dónde está si sigue fuera. */
export function findMoov(buf: Buffer): { resolution: Mp4Resolution | null; start: number | null; size: number | null } {
  let offset = 0;
  for (let count = 0; count < MAX_TOP_LEVEL_BOXES && offset + 8 <= buf.length; count++) {
    let size = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > buf.length) break;
      size = Number(buf.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      break;
    }
    if (size < header) break;
    if (type === 'moov') {
      // Si el moov no cabe en el trozo descargado, se devuelve su posición para pedirlo aparte.
      const fits = offset + size <= buf.length;
      const resolution = fits ? resolutionFromMoov(buf, offset + header, offset + size) : null;
      return { resolution, start: offset, size };
    }
    if (offset + size > buf.length) break;
    offset += size;
  }
  return { resolution: null, start: null, size: null };
}

/** `moov` al final del archivo (sin faststart): se busca desde el final del trozo descargado. */
export function findMoovAtEnd(buf: Buffer, fileSize: number): Mp4Resolution | null {
  const base = fileSize - buf.length;
  for (let index = buf.length - 8; index >= 0; index--) {
    if (buf.toString('latin1', index + 4, index + 8) !== 'moov') continue;
    const size = buf.readUInt32BE(index);
    if (size < 8 || base + index + size !== fileSize) continue;
    return resolutionFromMoov(buf, index + 8, index + size);
  }
  return null;
}

async function fetchRange(url: string, start: number, end: number, referer?: string): Promise<{ buf: Buffer; total: number | null } | null> {
  try {
    const res = await fetch(url, {
      headers: {
        Range: `bytes=${start}-${end}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(2500),
      cache: 'no-store',
    });
    // Sin soporte de Range no se puede leer solo la cabecera: no se descarga el vídeo entero.
    if (res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const total = Number(res.headers.get('content-range')?.split('/')[1]) || null;
    return { buf: Buffer.from(await res.arrayBuffer()), total };
  } catch {
    return null;
  }
}

/** Resolución real del MP4, o null si no se puede comprobar. */
export async function probeMp4Resolution(url: string, referer?: string): Promise<Mp4Resolution | null> {
  if (!url || !/^https:\/\//i.test(url)) return null;
  const head = await fetchRange(url, 0, HEADER_BYTES - 1, referer);
  if (!head) return null;
  const moov = findMoov(head.buf);
  if (moov.resolution) return moov.resolution;
  if (moov.start != null && moov.size != null && moov.size <= MAX_MOOV_BYTES) {
    const chunk = await fetchRange(url, moov.start, moov.start + moov.size - 1, referer);
    if (chunk) {
      const inner = findMoov(chunk.buf);
      if (inner.resolution) return inner.resolution;
    }
  }
  if (head.total && head.total > head.buf.length) {
    const tailStart = Math.max(0, head.total - TAIL_BYTES);
    const tail = await fetchRange(url, tailStart, head.total - 1, referer);
    if (tail) return findMoovAtEnd(tail.buf, head.total);
  }
  return null;
}
