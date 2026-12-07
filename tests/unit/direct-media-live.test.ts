import { chromium } from '@playwright/test';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveDirectProviderTestCandidate, type DirectMediaProvider } from '@/lib/media/providers/stream-resolver';

const PROVIDERS: DirectMediaProvider[] = ['zilla-hls', 'jkanime-hls', 'okru', 'mp4upload', 'yourupload'];
const isLiveRun = process.env.ORUNEI_DIRECT_LIVE === '1';

async function probeBrowser(page: import('@playwright/test').Page, candidate: { url: string; kind: string }) {
  const network = await page.evaluate(async ({ url, kind }) => {
    const read = async (target: string, method = 'GET', range = '') => {
      const headers: Record<string, string> = {};
      if (range) headers.Range = range;
      const response = await fetch(target, { method, headers, mode: 'cors', credentials: 'omit', cache: 'no-store' });
      return response;
    };

    let cors = false;
    let mediaUrl = url;
    let manifestStatus = 0;
    try {
      if (kind === 'hls') {
        for (let depth = 0; depth < 5; depth += 1) {
          const response = await read(mediaUrl);
          manifestStatus = response.status;
          const allowOrigin = response.headers.get('access-control-allow-origin');
          cors = cors && (allowOrigin === '*' || allowOrigin === location.origin);
          if (!cors && (allowOrigin === '*' || allowOrigin === location.origin)) cors = true;
          if (!response.ok) break;
          const text = await response.text();
          const mapUri = text.match(/#EXT-X-MAP:[^\n]*URI="([^"]+)"/i)?.[1];
          const resource = mapUri || text.split(/\r?\n/).find((line) => line.trim() && !line.trim().startsWith('#'));
          if (!resource) break;
          mediaUrl = new URL(resource, mediaUrl).href;
          if (!/\.m3u8(?:$|\?)/i.test(mediaUrl)) break;
        }
      } else {
        const response = await read(mediaUrl, 'HEAD').catch(() => null);
        const allowOrigin = response?.headers.get('access-control-allow-origin');
        cors = Boolean(response && (allowOrigin === '*' || allowOrigin === location.origin));
        manifestStatus = response?.status || 0;
      }
    } catch (error) {
      return { cors: false, manifestStatus, mediaUrl, rangeStatus: 0, contentRange: '', error: error instanceof Error ? error.name : 'fetch-error' };
    }

    try {
      const ranged = await read(mediaUrl, 'GET', 'bytes=0-4095');
      const rangeStatus = ranged.status;
      const contentRange = ranged.headers.get('content-range') || '';
      const allowOrigin = ranged.headers.get('access-control-allow-origin');
      const rangeCors = allowOrigin === '*' || allowOrigin === location.origin;
      const bytes = await ranged.arrayBuffer();
      return { cors: cors && rangeCors, manifestStatus, mediaUrl, rangeStatus, contentRange, rangeBytes: bytes.byteLength, error: '' };
    } catch (error) {
      return { cors: false, manifestStatus, mediaUrl, rangeStatus: 0, contentRange: '', error: error instanceof Error ? error.name : 'range-error' };
    }
  }, candidate);

  const playback = await page.evaluate(async ({ url, kind }) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    document.body.append(video);
    type HlsInstance = {
      attachMedia(video: HTMLVideoElement): void;
      loadSource(url: string): void;
      destroy?(): void;
    };
    type HlsConstructor = {
      isSupported?(): boolean;
      new (config?: object): HlsInstance;
    };
    let hls: HlsInstance | null = null;
    const waitEvent = (name: string, ms: number) => new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error(`${name}-timeout`)), ms);
      video.addEventListener(name, () => { clearTimeout(timer); resolve(); }, { once: true });
      video.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`media-${video.error?.code || 'error'}`)); }, { once: true });
    });
    try {
      if (kind === 'hls' && (window as unknown as { Hls?: HlsConstructor }).Hls?.isSupported?.()) {
        const Hls = (window as unknown as { Hls: HlsConstructor }).Hls;
        hls = new Hls({ enableWorker: false, lowLatencyMode: false });
        hls.attachMedia(video);
        hls.loadSource(url);
      } else {
        video.src = url;
      }
      await waitEvent('loadedmetadata', 20_000);
      await video.play();
      await new Promise((resolve) => setTimeout(resolve, 1800));
      const started = video.currentTime > 0;
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const seekTarget = duration > 2 ? Math.min(duration / 2, duration - 1) : video.currentTime + 2;
      if (seekTarget > video.currentTime) {
        const seeked = waitEvent('seeked', 10_000);
        video.currentTime = seekTarget;
        await seeked;
      }
      const seek = video.currentTime > 0 && Math.abs(video.currentTime - seekTarget) < 2.5;
      hls?.destroy?.();
      video.remove();
      return { playback: started, seek, error: '' };
    } catch (error) {
      hls?.destroy?.();
      video.remove();
      return { playback: false, seek: false, error: error instanceof Error ? error.message : 'playback-error' };
    }
  }, candidate);

  return { network, playback };
}

describe('auditoría live de entrega directa (Playwright Chromium)', () => {
  it.skipIf(!isLiveRun)('obtiene y verifica los cinco proveedores para Frieren T1E1', async () => {
    const webOrigin = process.env.DIRECT_TEST_WEB_ORIGIN || 'https://orunei.sbs';
    const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const hlsBundle = path.resolve(process.cwd(), 'node_modules/hls.js/dist/hls.min.js');
    const rows: Array<Record<string, string>> = [];

    try {
      await page.goto(webOrigin, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      await page.addScriptTag({ path: hlsBundle });
      for (const provider of PROVIDERS) {
        const candidate = await resolveDirectProviderTestCandidate(provider, {
          anilistId: Number(process.env.DIRECT_TEST_ANILIST_ID || 154587),
          malId: Number(process.env.DIRECT_TEST_MAL_ID || 52991),
          title: process.env.DIRECT_TEST_TITLE || "Frieren: Beyond Journey's End",
          titleRomaji: process.env.DIRECT_TEST_ROMAJI || 'Sousou no Frieren',
          episodeNumber: Number(process.env.DIRECT_TEST_EPISODE || 1),
          preferredAudio: 'sub',
          preferredServer: 'fast',
        });
        if (!candidate) {
          rows.push({ provider, URL: 'no resuelta', CORS: '—', Range: '—', reproducción: '—', seek: '—', decisión: 'proxy' });
          continue;
        }
        const result = await probeBrowser(page, candidate);
        const cors = result.network.cors;
        const range = result.network.rangeStatus === 206 && /^bytes 0-\d+\//i.test(result.network.contentRange) && (result.network.rangeBytes || 0) <= 4096;
        const playback = result.playback.playback;
        const seek = result.playback.seek;
        const rangeDetail = range
          ? 'PASS'
          : result.network.rangeStatus !== 206
            ? `FAIL status ${result.network.rangeStatus || result.network.error}`
            : !result.network.contentRange
              ? 'FAIL Content-Range no expuesto'
              : 'FAIL Content-Range/tamaño inválido';
        rows.push({
          provider,
          URL: 'resuelta',
          CORS: cors ? 'PASS' : `FAIL ${result.network.error || 'sin ACAO accesible'}`,
          Range: rangeDetail,
          reproducción: playback ? 'PASS' : `FAIL ${result.playback.error}`,
          seek: seek ? 'PASS' : 'FAIL',
          decisión: cors && range && playback && seek ? 'directa candidata' : 'proxy',
        });
      }
    } finally {
      await browser.close();
    }

    console.table(rows);
    expect(rows).toHaveLength(PROVIDERS.length);
  }, 300_000);
});
