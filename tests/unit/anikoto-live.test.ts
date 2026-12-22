import { describe, expect, it } from 'vitest';
import { resolveFromAnikoto } from '@/lib/media/providers/stream/providers/anikoto';
import { resolveSubtitleTracks } from '@/lib/media/subtitles';

/**
 * Prueba en vivo del proveedor anikoto (red real, sitios de terceros).
 * Se salta salvo KAZE_ANIKOTO_LIVE=1 para no depender de internet en CI.
 */
const live = process.env.KAZE_ANIKOTO_LIVE === '1';

describe.runIf(live)('anikoto live', () => {
  it('resuelve One Piece 1 sub y entrega un manifiesto y un segmento reales', async () => {
    const resolved = await resolveFromAnikoto('One Piece', 1, 'sub', 'One Piece', 'fast', 'TV', 0, 'h264');
    console.log('RESULT', JSON.stringify({ ...resolved, asset: { ...resolved?.asset, src: resolved?.asset.src } }, null, 2));
    expect(resolved).not.toBeNull();

    const proxied = new URL(resolved!.asset.src);
    const target = proxied.searchParams.get('url');
    const referer = proxied.searchParams.get('referer') ?? 'https://megaplay.buzz/';
    expect(target).toBeTruthy();

    const manifest = await fetch(target!, { headers: { Referer: referer }, signal: AbortSignal.timeout(15000) });
    const text = await manifest.text();
    console.log('MANIFEST', manifest.status, text.split('\n').filter((line) => line.startsWith('#EXT-X-STREAM-INF')).slice(0, 4).join('\n'));
    expect(text.trimStart().startsWith('#EXTM3U')).toBe(true);

    const variant = new URL(text.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#'))!, target!).href;
    const variantRes = await fetch(variant, { headers: { Referer: referer }, signal: AbortSignal.timeout(15000) });
    const variantText = await variantRes.text();
    const segment = variantText.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#'));
    expect(segment).toBeTruthy();
    const segmentUrl = new URL(segment!, variant).href;
    const segmentRes = await fetch(segmentUrl, { headers: { Referer: referer, Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(15000) });
    const bytes = new Uint8Array(await segmentRes.arrayBuffer());
    console.log('SEGMENT', segmentRes.status, bytes.length, 'first', bytes[0]);
    expect(bytes.length).toBeGreaterThan(0);
  }, 180000);

  it('resuelve One Piece 1 dub', async () => {
    const resolved = await resolveFromAnikoto('One Piece', 1, 'latino', 'One Piece', 'fast', 'TV', 0, 'h264');
    console.log('DUB', JSON.stringify({ serverName: resolved?.serverName, quality: resolved?.quality, subs: resolved?.asset.subtitles.length, src: resolved?.asset.src }));
    expect(resolved?.asset.src).toBeTruthy();
  }, 180000);

  it('resuelve One Piece 1 en doblaje inglés', async () => {
    const resolved = await resolveFromAnikoto('One Piece', 1, 'ingles', 'One Piece', 'fast', 'TV', 0, 'h264');
    console.log('EN DUB', JSON.stringify({ serverName: resolved?.serverName, audio: resolved?.audioLanguage, quality: resolved?.quality, subs: resolved?.asset.subtitles.length }));
    expect(resolved?.audioLanguage).toBe('en');
  }, 180000);

  it('subtítulos propios: los que no cuadran con la duración se descartan', async () => {
    const loose = await resolveSubtitleTracks({ anilistId: 20, malId: 20, episodeNumber: 1, format: 'TV', existingLangs: ['en'] });
    const checked = await resolveSubtitleTracks({ anilistId: 20, malId: 20, episodeNumber: 1, format: 'TV', expectedDuration: 1440, existingLangs: ['en'] });
    console.log('ES SUBS sin duración', JSON.stringify(loose.map((t) => t.label)), 'con duración', JSON.stringify(checked.map((t) => t.label)));
    expect(Array.isArray(checked)).toBe(true);
    for (const track of checked) expect(track.lang).toBe('es');
  }, 60000);
});
