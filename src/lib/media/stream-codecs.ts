type ReadBytes = (offset: number, length: number) => Promise<Buffer | null>;

export type CompatibleTracks = { video: boolean; audio: boolean };

type Box = { type: string; start: number; end: number };

async function readBox(read: ReadBytes, offset: number, limit: number): Promise<Box | null> {
  const header = await read(offset, 8);
  if (!header) return null;
  const type = header.toString("ascii", 4, 8);
  let size = header.readUInt32BE(0);
  let headerSize = 8;
  if (size === 1) {
    const extended = await read(offset + headerSize, 8);
    if (!extended) return null;
    size = Number(extended.readBigUInt64BE(0));
    headerSize = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  const end = offset + size;
  if (size < headerSize || !Number.isSafeInteger(end) || end > limit) return null;
  return { type, start: offset + headerSize, end };
}

async function* boxes(read: ReadBytes, start: number, limit: number) {
  for (let offset = start, count = 0; offset + 8 <= limit && count < 128; count++) {
    const box = await readBox(read, offset, limit);
    if (!box) return;
    yield box;
    offset = box.end;
  }
}

async function findBox(read: ReadBytes, type: string, start: number, end: number) {
  for await (const box of boxes(read, start, end)) if (box.type === type) return box;
  return null;
}

function descriptor(bytes: Buffer, offset: number, limit: number) {
  if (offset >= limit) return null;
  const tag = bytes[offset++];
  let size = 0;
  for (let i = 0; i < 4 && offset < limit; i++) {
    const byte = bytes[offset++];
    size = size * 128 + (byte & 127);
    if (!(byte & 128)) {
      const end = offset + size;
      return end <= limit ? { tag, start: offset, end } : null;
    }
  }
  return null;
}

async function isAac(read: ReadBytes, entry: Box): Promise<boolean> {
  if (entry.type !== "mp4a" || entry.start + 28 > entry.end) return false;
  const soundHeader = await read(entry.start, 28);
  if (!soundHeader || soundHeader.readUInt16BE(8) !== 0) return false;
  const esds = await findBox(read, "esds", entry.start + 28, entry.end);
  if (!esds || esds.end - esds.start > 1024) return false;
  const data = await read(esds.start, esds.end - esds.start);
  if (!data) return false;

  const es = descriptor(data, 4, data.length);
  if (!es || es.tag !== 3 || es.start + 3 > es.end) return false;
  const flags = data[es.start + 2];
  let start = es.start + 3;
  if (flags & 0x80) start += 2;
  if (flags & 0x40) start += 1 + (data[start] ?? 0);
  if (flags & 0x20) start += 2;
  const decoder = descriptor(data, start, es.end);
  if (!decoder || decoder.tag !== 4 || decoder.start + 13 > decoder.end) return false;
  const objectType = data[decoder.start];
  if (objectType === 0x67) return true; // MPEG-2 AAC LC
  if (objectType !== 0x40) return false;
  const config = descriptor(data, decoder.start + 13, decoder.end);
  return config?.tag === 5 && config.start < config.end && [2, 5, 29].includes(data[config.start] >> 3);
}

/** Lee las descripciones de pista de moov, incluso cuando mdat está antes. */
export async function readCompatibleMp4Tracks(
  read: ReadBytes, start = 0, end = Infinity,
): Promise<CompatibleTracks | null> {
  const moov = await findBox(read, "moov", start, end);
  if (!moov) return null;
  const result = { video: false, audio: false };
  let offset = moov.start;
  for await (const track of boxes(read, moov.start, moov.end)) {
    offset = track.end;
    if (track.type !== "trak") continue;
    const media = await findBox(read, "mdia", track.start, track.end);
    if (!media) return null;
    const handler = await findBox(read, "hdlr", media.start, media.end);
    const format = handler && handler.start + 12 <= handler.end && await read(handler.start + 8, 4);
    if (!format) return null;
    const type = format.toString("ascii");
    if (type !== "vide" && type !== "soun") continue;

    const info = await findBox(read, "minf", media.start, media.end);
    const table = info && await findBox(read, "stbl", info.start, info.end);
    const descriptions = table && await findBox(read, "stsd", table.start, table.end);
    if (!descriptions || descriptions.start + 8 > descriptions.end) return null;
    const header = await read(descriptions.start, 8);
    const count = header?.readUInt32BE(4) ?? 0;
    if (count < 1 || count > 16) return null;

    let seen = 0;
    let entryEnd = descriptions.start + 8;
    for await (const entry of boxes(read, descriptions.start + 8, descriptions.end)) {
      if (++seen > count) return null;
      if (type === "vide" ? entry.type !== "avc1" && entry.type !== "avc3" : !await isAac(read, entry)) return null;
      entryEnd = entry.end;
    }
    if (seen !== count || entryEnd !== descriptions.end) return null;
    result[type === "vide" ? "video" : "audio"] = true;
  }
  // Una lectura incompleta podría ocultar otra pista con un códec incompatible.
  return offset === moov.end ? result : null;
}

const TS_PACKET_SIZE = 188;

function findSection(packets: Buffer, pid: number, table: number): Buffer | null {
  let section = Buffer.alloc(0);
  for (let offset = 0; offset + TS_PACKET_SIZE <= packets.length; offset += TS_PACKET_SIZE) {
    const packet = packets.subarray(offset, offset + TS_PACKET_SIZE);
    if (packet[0] !== 0x47) return null;
    if (((packet[1] & 0x1f) << 8 | packet[2]) !== pid || packet[1] & 0x80 || !(packet[3] & 0x10)) continue;
    let start = packet[3] & 0x20 ? 5 + packet[4] : 4;
    if (start >= TS_PACKET_SIZE) continue;
    if (packet[1] & 0x40) {
      start += 1 + packet[start];
      if (packet[start] !== table) continue;
      section = Buffer.alloc(0);
    } else if (!section.length) {
      continue;
    }
    section = Buffer.concat([section, packet.subarray(start)]);
    if (section.length < 3) continue;
    const length = 3 + (section.readUInt16BE(1) & 0x0fff);
    if (length > 1024) return null;
    if (section.length >= length) return section.subarray(0, length);
  }
  return null;
}

/** Obtiene AVC y AAC de las tablas PAT/PMT de un segmento MPEG-TS. */
export function readCompatibleTsTracks(packets: Buffer): CompatibleTracks | null {
  const pat = findSection(packets, 0, 0);
  if (!pat) return null;
  let pmtPid: number | undefined;
  for (let offset = 8; offset + 4 <= pat.length - 4; offset += 4) {
    if (pat.readUInt16BE(offset) === 0) continue;
    if (pmtPid !== undefined) return null;
    pmtPid = pat.readUInt16BE(offset + 2) & 0x1fff;
  }
  const pmt = pmtPid === undefined ? null : findSection(packets, pmtPid, 2);
  if (!pmt || pmt.length < 16) return null;
  const end = pmt.length - 4;
  let offset = 12 + (pmt.readUInt16BE(10) & 0x0fff);
  const tracks = { video: false, audio: false };
  while (offset + 5 <= end) {
    const type = pmt[offset];
    if (type === 0x1b) tracks.video = true; // AVC
    else if (type === 0x0f) tracks.audio = true; // AAC con ADTS
    else if (type !== 0x15 && type !== 0x86) return null; // ID3 y SCTE-35
    offset += 5 + (pmt.readUInt16BE(offset + 3) & 0x0fff);
  }
  return offset === end ? tracks : null;
}
