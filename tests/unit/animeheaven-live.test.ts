import { describe, expect, it } from 'vitest';
import { resolveFromAnimeHeaven } from '@/lib/media/providers/stream/providers/animeheaven';
import { probeMp4Resolution } from '@/lib/media/mp4-probe';

/**
 * Prueba en vivo de AnimeHeaven (red real, sitios de terceros).
 * Se salta salvo KAZE_ANIMEHEAVEN_LIVE=1.
 */
const live = process.env.KAZE_ANIMEHEAVEN_LIVE === '1';

describe.runIf(live)('animeheaven live', () => {
  it('resuelve One Piece 1, entrega MP4 y la sonda lee su resolución real', async () => {
    const resolved = await resolveFromAnimeHeaven('One Piece', 1, 'One Piece', 'TV', 0);
    console.log('HEAVEN', JSON.stringify({ serverName: resolved?.serverName, quality: resolved?.quality, src: resolved?.asset.src }));
    expect(resolved?.asset.kind).toBe('mp4');

    const proxied = new URL(resolved!.asset.src);
    const target = proxied.searchParams.get('url')!;
    const referer = proxied.searchParams.get('referer') ?? undefined;
    const probe = await probeMp4Resolution(target, referer);
    console.log('PROBE', probe);
    expect(probe?.height).toBeGreaterThan(0);
    expect(probe?.width).toBeGreaterThan(0);
  }, 120000);
});
