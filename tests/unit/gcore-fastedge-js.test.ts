import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildUpstreamHeaders,
  handleRequest,
  isAllowedMediaUrl,
  signHost,
  verifySignature,
} from '../../deploy/gcore-fastedge/js/src/proxy-core.mjs';

const SOURCE = 'https://test-streams.mux.dev/x36xhzz/segment.ts';
const EDGE = 'https://demo.fastedge.gcore.cloud/api/stream/seg';
const SECRET = 'vitest-secret';
const NOW = 1_800_000_000;

afterEach(() => vi.restoreAllMocks());

async function signedRequest(target = SOURCE, exp = String(NOW + 60), headers: HeadersInit = {}) {
  const signature = await signHost(SECRET, new URL(target).host, exp);
  const url = new URL(EDGE);
  url.searchParams.set('url', target);
  url.searchParams.set('exp', exp);
  url.searchParams.set('sig', signature);
  return new Request(url, { method: 'GET', headers });
}

describe('FastEdge JavaScript proxy core', () => {
  it('verifica el HMAC host|exp compatible con el Worker y rechaza firmas o expiraciones inválidas', async () => {
    const exp = String(NOW + 60);
    const valid = await signHost(SECRET, new URL(SOURCE).host, exp);
    expect(await verifySignature(SECRET, SOURCE, exp, valid, NOW)).toBe(true);
    expect(await verifySignature('incorrecta', SOURCE, exp, valid, NOW)).toBe(false);
    expect(await verifySignature(SECRET, SOURCE, String(NOW), valid, NOW)).toBe(false);
    expect(await verifySignature(SECRET, SOURCE, String(NOW + 6 * 60 * 60 + 1), valid, NOW)).toBe(false);
    expect(await verifySignature(SECRET, SOURCE, exp, `${valid}x`, NOW)).toBe(false);
  });

  it('solo admite HTTPS en allowlist y bloquea privados y Azure, incluido origen personalizado', () => {
    expect(isAllowedMediaUrl(SOURCE)).toBe(true);
    expect(isAllowedMediaUrl('http://test-streams.mux.dev/segment.ts')).toBe(false);
    expect(isAllowedMediaUrl('https://not-allowlisted.example/segment.ts')).toBe(false);
    expect(isAllowedMediaUrl('https://service.azurewebsites.net/segment.ts')).toBe(false);
    expect(isAllowedMediaUrl('https://media.example/segment.ts', { AZURE_MEDIA_ORIGIN: 'https://media.example' })).toBe(false);
    expect(isAllowedMediaUrl('http://127.0.0.1/secret')).toBe(false);
  });

  it('responde health sin clave ni llamadas upstream', async () => {
    const fetchImpl = vi.fn();
    const response = await handleRequest(new Request('https://fastedge.test/health'), { fetchImpl });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('pasa Range, User-Agent, Referer y Origin y conserva respuesta 206 y cabeceras CORS', async () => {
    const request = await signedRequest(SOURCE, String(NOW + 60), {
      Range: 'bytes=0-4095',
      'User-Agent': 'Test Browser',
    });
    const fetchImpl = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
      status: 206,
      headers: {
        'Content-Type': 'video/mp2t',
        'Content-Length': '3',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-2/3',
      },
    }));
    const response = await handleRequest(request, {
      secret: SECRET,
      env: { UPSTREAM_REFERER: 'https://player.example/', UPSTREAM_ORIGIN: 'https://player.example' },
      fetchImpl,
      nowSeconds: NOW,
    });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 0-2/3');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const sentHeaders = new Headers(init.headers);
    expect(url).toBe(SOURCE);
    expect(init.redirect).toBe('manual');
    expect(sentHeaders.get('range')).toBe('bytes=0-4095');
    expect(sentHeaders.get('user-agent')).toBe('Test Browser');
    expect(sentHeaders.get('referer')).toBe('https://player.example/');
    expect(sentHeaders.get('origin')).toBe('https://player.example');
  });

  it('bloquea una redirección a Azure antes de hacer la segunda petición', async () => {
    const request = await signedRequest();
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, {
      status: 302,
      headers: { Location: 'https://api.azurewebsites.net/segment.ts' },
    }));
    const response = await handleRequest(request, { secret: SECRET, fetchImpl, nowSeconds: NOW });
    expect(response.status).toBe(403);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('sigue como máximo tres redirecciones permitidas', async () => {
    const request = await signedRequest();
    const fetchImpl = vi.fn().mockImplementation((url: string) => new Response(null, {
      status: 302,
      headers: { Location: `${new URL(url).origin}/next.ts` },
    }));
    const response = await handleRequest(request, { secret: SECRET, fetchImpl, nowSeconds: NOW });
    expect(response.status).toBe(502);
    expect(fetchImpl).toHaveBeenCalledTimes(4); // origen + 3 saltos
  });

  it('rechaza firmas inválidas antes de llamar al origen', async () => {
    const request = new Request(`${EDGE}?url=${encodeURIComponent(SOURCE)}&exp=${NOW + 60}&sig=invalid`);
    const fetchImpl = vi.fn();
    const response = await handleRequest(request, { secret: SECRET, fetchImpl, nowSeconds: NOW });
    expect(response.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('construye Range y headers configurables sin enviar Referer si no se configura', () => {
    const request = new Request('https://fastedge.test/seg', { headers: { Range: 'bytes=0-4095', 'User-Agent': 'Browser UA' } });
    const params = new URLSearchParams();
    const headers = buildUpstreamHeaders(request, params, {});
    expect(headers.get('range')).toBe('bytes=0-4095');
    expect(headers.get('user-agent')).toBe('Browser UA');
    expect(headers.has('referer')).toBe(false);
    expect(headers.has('origin')).toBe(false);
  });
});
