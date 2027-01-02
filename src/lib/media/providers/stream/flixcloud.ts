import { USER_AGENT, fetchWithWorkerFallback } from './http';

const FLIXCLOUD_DEFAULT_ORIGIN = 'https://flixcloud.cc';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type FlixcloudSubtitle = {
  url: string;
  language?: string;
  format?: string;
  default?: boolean;
};

export type FlixcloudChapter = {
  start?: number;
  end?: number;
  title?: string;
} | null;

export type FlixcloudResult = {
  url: string;
  playlistKey: string | null;
  audioType: string | null;
  subtitles: FlixcloudSubtitle[];
  intro: FlixcloudChapter;
  outro: FlixcloudChapter;
};

export function canExtractFlixcloud(url: string): boolean {
  return /^https?:\/\/(?:[a-z0-9-]+\.)?flixcloud\.cc\/e\//i.test(url);
}

function b64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function readLeb(bytes: Uint8Array, pos: number): [number, number] {
  let value = 0;
  let shift = 0;
  let next = 0;
  do {
    next = bytes[pos++];
    value |= (next & 127) << shift;
    shift += 7;
  } while (next & 128);
  return [value, pos];
}

function extractPlaylistKeyFromWasm(wasmBytes: Uint8Array): string | null {
  let position = 8;
  while (position < wasmBytes.length) {
    const section = wasmBytes[position++];
    const [size, nextPosition] = readLeb(wasmBytes, position);
    position = nextPosition;
    if (section === 11) {
      const end = position + size;
      let dataPosition = position;
      const [count, countPos] = readLeb(wasmBytes, dataPosition);
      dataPosition = countPos;
      for (let i = 0; i < count && dataPosition < end; i++) {
        const [, flagsPos] = readLeb(wasmBytes, dataPosition);
        dataPosition = flagsPos;
        if (wasmBytes[dataPosition] !== 65) break;
        dataPosition++;
        const [, offsetPos] = readLeb(wasmBytes, dataPosition);
        dataPosition = offsetPos;
        if (wasmBytes[dataPosition] === 11) dataPosition++;
        const [dataLength, lenPos] = readLeb(wasmBytes, dataPosition);
        dataPosition = lenPos;
        const segment = wasmBytes.slice(dataPosition, dataPosition + dataLength);
        dataPosition += dataLength;
        if (segment.length >= 64) {
          const out = new Uint8Array(32);
          for (let j = 0; j < 32; j++) out[j] = segment[j] ^ segment[j + 32];
          return btoa(String.fromCharCode(...out));
        }
      }
    }
    position += size;
  }
  return null;
}

function extractSsrLiteral(html: string): string | null {
  const match = html.match(/\{type:"data",data:(\{)/);
  if (!match || match.index === undefined) return null;
  const start = html.indexOf('{', match.index + match[0].length - 1);
  if (start < 0) return null;
  let depth = 0;
  let inString: '"' | "'" | null = null;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}' && --depth === 0) {
      return html.slice(start, i + 1);
    }
  }
  return null;
}

function parseJsLiteral(source: string): Record<string, unknown> {
  let index = 0;
  const ws = () => {
    while (index < source.length && /\s/.test(source[index])) index++;
  };
  const readStr = (quote: '"' | "'") => {
    let out = '';
    index++;
    while (index < source.length && source[index] !== quote) {
      if (source[index] === '\\') {
        index++;
        const ch = source[index++];
        out += { n: '\n', t: '\t', r: '\r', '"': '"', "'": "'", '\\': '\\' }[ch] ?? ch;
      } else {
        out += source[index++];
      }
    }
    index++;
    return out;
  };
  const readKey = (): string => {
    ws();
    if (source[index] === '"') return readStr('"');
    if (source[index] === "'") return readStr("'");
    const m = source.slice(index).match(/^[a-zA-Z_$][a-zA-Z0-9_$]*/);
    if (!m) throw new Error(`Bad SSR key at ${index}`);
    index += m[0].length;
    return m[0];
  };
  const readVal = (): unknown => {
    ws();
    const ch = source[index];
    if (ch === '{') {
      const obj: Record<string, unknown> = {};
      index++;
      ws();
      while (index < source.length && source[index] !== '}') {
        if (source[index] === ',') {
          index++;
          ws();
          continue;
        }
        const k = readKey();
        ws();
        index++; // ':'
        obj[k] = readVal();
        ws();
      }
      index++;
      return obj;
    }
    if (ch === '[') {
      const arr: unknown[] = [];
      index++;
      ws();
      while (index < source.length && source[index] !== ']') {
        if (source[index] === ',') {
          index++;
          ws();
          continue;
        }
        arr.push(readVal());
        ws();
      }
      index++;
      return arr;
    }
    if (ch === '"') return readStr('"');
    if (ch === "'") return readStr("'");
    if (source.startsWith('true', index)) {
      index += 4;
      return true;
    }
    if (source.startsWith('false', index)) {
      index += 5;
      return false;
    }
    if (source.startsWith('null', index)) {
      index += 4;
      return null;
    }
    if (source.startsWith('undefined', index)) {
      index += 9;
      return null;
    }
    if (source.startsWith('!0', index)) {
      index += 2;
      return true;
    }
    if (source.startsWith('!1', index)) {
      index += 2;
      return false;
    }
    const numMatch = source.slice(index).match(/^-?[\d.]+([eE][+-]?\d+)?/);
    if (numMatch) {
      index += numMatch[0].length;
      return Number.parseFloat(numMatch[0]);
    }
    throw new Error(`Unexpected SSR token at ${index}`);
  };
  return readVal() as Record<string, unknown>;
}

function parseWasmTransform(bytes: Uint8Array): { step: number; transform: (b: number) => number } {
  let position = 8;
  while (position < bytes.length) {
    const section = bytes[position++];
    const [size, nextPos] = readLeb(bytes, position);
    position = nextPos;
    if (section === 10) {
      position++; // count
      const [bodySize, afterSize] = readLeb(bytes, position);
      position = afterSize + bodySize;
      break;
    }
    position += size;
  }
  const [funcSize, funcStart] = readLeb(bytes, position);
  const body = bytes.slice(funcStart, funcStart + funcSize);
  const xorEnd = [32, 2, 32, 5, 106, 45, 0, 0, 115, 33, 6];
  let transformStart = -1;
  outer: for (let i = 0; i < body.length - xorEnd.length; i++) {
    for (let j = 0; j < xorEnd.length; j++) if (body[i + j] !== xorEnd[j]) continue outer;
    transformStart = i + xorEnd.length;
    break;
  }
  if (transformStart < 0) throw new Error('WASM transform start not found');

  let transformEnd = -1;
  let step = 36;
  for (let i = transformStart; i < body.length - 4; i++) {
    if (body[i] === 32 && body[i + 1] === 5 && body[i + 2] === 65) {
      const [val, nextIdx] = readLeb(body, i + 3);
      if (body[nextIdx] === 108) {
        transformEnd = i;
        step = val;
        break;
      }
    }
  }
  if (transformEnd < 0) throw new Error('WASM keystream end not found');

  const code = body.slice(transformStart, transformEnd);
  const transform = (inputByte: number): number => {
    let local = inputByte & 255;
    const stack: number[] = [];
    let idx = 0;
    while (idx < code.length) {
      const op = code[idx++];
      if (op === 32) {
        const [localIndex, next] = readLeb(code, idx);
        idx = next;
        stack.push(localIndex === 6 ? local : 0);
      } else if (op === 33) {
        const [localIndex, next] = readLeb(code, idx);
        idx = next;
        const val = stack.pop() ?? 0;
        if (localIndex === 6) local = val & 255;
      } else if (op === 65) {
        const [val, next] = readLeb(code, idx);
        idx = next;
        stack.push(val);
      } else if (op === 106) {
        const r = stack.pop() ?? 0;
        const l = stack.pop() ?? 0;
        stack.push((l + r) & 255);
      } else if (op === 107) {
        const r = stack.pop() ?? 0;
        const l = stack.pop() ?? 0;
        stack.push((l - r + 256) & 255);
      } else if (op === 113) {
        const r = stack.pop() ?? 0;
        const l = stack.pop() ?? 0;
        stack.push((l & r) & 255);
      } else if (op === 114) {
        const r = stack.pop() ?? 0;
        const l = stack.pop() ?? 0;
        stack.push((l | r) & 255);
      } else if (op === 115) {
        const r = stack.pop() ?? 0;
        const l = stack.pop() ?? 0;
        stack.push((l ^ r) & 255);
      } else if (op === 116) {
        const r = stack.pop() ?? 0;
        const l = stack.pop() ?? 0;
        stack.push((l << (r & 7)) & 255);
      } else if (op === 118) {
        const r = stack.pop() ?? 0;
        const l = stack.pop() ?? 0;
        stack.push((l >>> (r & 7)) & 255);
      }
    }
    return local;
  };
  return { step, transform };
}

/** Descifra un manifiesto HLS `_v8` de FlixCloud usando `playlistKey` (XOR cíclico). */
export function decryptFlixPlaylist(rawText: string, playlistKey?: string | null): string {
  const trimmed = String(rawText ?? '').trim();
  if (!playlistKey || !trimmed || trimmed.startsWith('#EXTM3U')) return rawText;
  try {
    const key = b64ToBytes(playlistKey);
    const cipher = b64ToBytes(trimmed);
    if (!key.length || !cipher.length) return rawText;
    const out = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i++) {
      out[i] = cipher[i] ^ key[i % key.length];
    }
    const decoded = decoder.decode(out);
    return decoded.trimStart().startsWith('#EXTM3U') ? decoded : rawText;
  } catch {
    return rawText;
  }
}

export async function extractFlixcloud(
  embedUrl: string,
  referer = 'https://reanime.to/',
  timeoutMs = 5000,
): Promise<FlixcloudResult | null> {
  if (!canExtractFlixcloud(embedUrl)) return null;
  const origin = new URL(embedUrl).origin || FLIXCLOUD_DEFAULT_ORIGIN;
  const htmlRes = await fetchWithWorkerFallback(embedUrl, {
    headers: {
      'User-Agent': USER_AGENT,
      Referer: referer,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    timeoutMs,
    referer,
  });
  if (!htmlRes.ok) throw new Error(`FlixCloud HTTP ${htmlRes.status}`);
  const html = await htmlRes.text();
  const ssrRaw = extractSsrLiteral(html);
  if (!ssrRaw) throw new Error('FlixCloud SSR block missing');
  const data = parseJsLiteral(ssrRaw);

  const seed = typeof data.obfuscation_seed === 'string' ? data.obfuscation_seed : '';
  if (!seed) throw new Error('FlixCloud obfuscation_seed missing');

  let first = seed;
  for (let i = 0; i < 3; i++) first = await sha256Hex(first + i);
  let second = first;
  for (let i = 0; i < 3; i++) second = await sha256Hex(second + i);

  const keyField = `kf_${first.substring(8, 16)}`;
  const ivField = `ivf_${first.substring(16, 24)}`;
  const containerName = `cd_${first.substring(24, 32)}`;
  const arrayName = `ad_${first.substring(32, 40)}`;
  const objectName = `od_${first.substring(40, 48)}`;
  const tokenField = `${first.substring(48, 64)}_${first.substring(56, 64)}`;
  const keyFrag2Field = `${second.substring(0, 16)}_${second.substring(16, 24)}`;

  const cryptoData = data.obfuscated_crypto_data as Record<string, Record<string, Array<Record<string, Record<string, string>>>>> | undefined;
  const obj = cryptoData?.[containerName]?.[arrayName]?.[0]?.[objectName];
  const fragmentB64 = obj?.[keyField];
  const ivB64 = obj?.[ivField];
  const keyFrag2B64 = typeof data[keyFrag2Field] === 'string' ? data[keyFrag2Field] : '';
  const token = typeof data[tokenField] === 'string' ? data[tokenField] : '';
  const wPayloadB64 = typeof data.w_payload === 'string' ? data.w_payload : '';
  if (!fragmentB64 || !ivB64 || !keyFrag2B64 || !token || !wPayloadB64) {
    throw new Error('FlixCloud crypto fields incomplete');
  }

  const tokenRes = await fetchWithWorkerFallback(`${origin}/api/m3u8/${encodeURIComponent(token)}`, {
    headers: {
      'User-Agent': USER_AGENT,
      Referer: embedUrl,
      Origin: origin,
    },
    timeoutMs,
    referer: embedUrl,
  });
  if (!tokenRes.ok) throw new Error(`FlixCloud token HTTP ${tokenRes.status}`);
  const tokenData = (await tokenRes.json()) as Record<string, string>;
  const videoKey = (await sha256Hex(`${token}vid`)).substring(0, 10);
  const tokenKey = (await sha256Hex(`${token}key`)).substring(0, 10);
  if (!tokenData[videoKey] || !tokenData[tokenKey]) {
    throw new Error('FlixCloud token payload incomplete');
  }

  const fragment = b64ToBytes(fragmentB64);
  const iv = b64ToBytes(ivB64);
  const keyFragment = b64ToBytes(keyFrag2B64);
  const videoBytes = b64ToBytes(tokenData[videoKey]);
  const tokenBytes = b64ToBytes(tokenData[tokenKey]);
  const wasmBytes = b64ToBytes(wPayloadB64);

  const playlistKey = extractPlaylistKeyFromWasm(wasmBytes);
  const seedNumber = Number.parseInt(seed.substring(0, 8), 16);
  const { step, transform } = parseWasmTransform(wasmBytes);
  const wasmOutBuf = new ArrayBuffer(fragment.length);
  const wasmOut = new Uint8Array(wasmOutBuf);
  for (let i = 0; i < fragment.length; i++) {
    const val = fragment[i] ^ keyFragment[i] ^ (tokenBytes[i] & 255);
    wasmOut[i] = transform(val) ^ ((i * step + seedNumber) & 255);
  }

  const material = await globalThis.crypto.subtle.importKey('raw', wasmOut, { name: 'PBKDF2' }, false, ['deriveBits']);
  const saltBytes = new Uint8Array(new ArrayBuffer(seed.length));
  for (let i = 0; i < seed.length; i++) saltBytes[i] = seed.charCodeAt(i);
  const derivedBuf = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 1000, hash: 'SHA-256' },
    material,
    256,
  );
  const derived = new Uint8Array(new ArrayBuffer(32));
  derived.set(new Uint8Array(derivedBuf));
  for (let i = 0; i < 32; i++) derived[i] ^= seed.charCodeAt(i % seed.length);
  const aesKeyBytes = await globalThis.crypto.subtle.digest('SHA-256', derived);
  const aesKey = await globalThis.crypto.subtle.importKey('raw', aesKeyBytes, { name: 'AES-CBC' }, false, ['decrypt']);
  const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-CBC', iv }, aesKey, videoBytes);
  const url = decoder.decode(plainBuf).trim().replace(/\0+$/, '');
  if (!/^https?:\/\//i.test(url)) throw new Error('FlixCloud decrypted value is not a URL');

  return {
    url,
    playlistKey,
    audioType: typeof data.audio_type === 'string' ? data.audio_type : null,
    subtitles: Array.isArray(data.subtitles) ? (data.subtitles as FlixcloudSubtitle[]) : [],
    intro: (data.intro_chapter as FlixcloudChapter) ?? null,
    outro: (data.outro_chapter as FlixcloudChapter) ?? null,
  };
}
