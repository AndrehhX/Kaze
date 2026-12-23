import { describe, expect, it } from 'vitest';
import { findMoov, findMoovAtEnd, resolutionFromMoov, tkhdResolution } from '@/lib/media/mp4-probe';

function box(type: string, payload: Buffer): Buffer {
  const out = Buffer.alloc(8 + payload.length);
  out.writeUInt32BE(out.length, 0);
  out.write(type, 4, 'latin1');
  payload.copy(out, 8);
  return out;
}

function tkhd(width: number, height: number, version: 0 | 1 = 0): Buffer {
  const payload = Buffer.alloc(version === 1 ? 96 : 84);
  payload[0] = version;
  const widthOffset = version === 1 ? 88 : 76;
  payload.writeUInt32BE(width * 65536, widthOffset);
  payload.writeUInt32BE(height * 65536, widthOffset + 4);
  return box('tkhd', payload);
}

function moov(width: number, height: number, version: 0 | 1 = 0): Buffer {
  return box('moov', box('trak', Buffer.concat([box('mdia', Buffer.from('ignore')), tkhd(width, height, version)])));
}

describe('sonda de resolución MP4', () => {
  it('lee el tkhd de la pista de vídeo (16.16 fixed)', () => {
    const file = Buffer.concat([box('ftyp', Buffer.from('isom0000')), moov(1920, 1080)]);
    expect(findMoov(file).resolution).toEqual({ width: 1920, height: 1080 });
  });

  it('funciona con tkhd versión 1', () => {
    const file = Buffer.concat([box('ftyp', Buffer.from('isom0000')), moov(1280, 720, 1)]);
    expect(findMoov(file).resolution).toEqual({ width: 1280, height: 720 });
  });

  it('encuentra moov al final del archivo (sin faststart)', () => {
    const head = Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('mdat', Buffer.alloc(64))]);
    const tail = moov(854, 480);
    const file = Buffer.concat([head, tail]);
    expect(findMoov(head).resolution).toBeNull();
    expect(findMoovAtEnd(tail, file.length)).toEqual({ width: 854, height: 480 });
  });

  it('devuelve null si no hay pista de vídeo válida', () => {
    const file = Buffer.concat([box('ftyp', Buffer.from('isom0000')), moov(0, 0)]);
    expect(findMoov(file).resolution).toBeNull();
    const audioOnly = box('moov', box('trak', box('tkhd', Buffer.alloc(84))));
    expect(resolutionFromMoov(audioOnly, 8, audioOnly.length)).toBeNull();
  });

  it('ignora cajas mal formadas sin lanzar', () => {
    const broken = Buffer.from([0, 0, 0, 99, 109, 111, 111, 118, 1, 2]);
    expect(findMoov(broken).resolution).toBeNull();
    expect(tkhdResolution(broken, { type: 'tkhd', start: 0, header: 8, size: 10 })).toBeNull();
  });
});
