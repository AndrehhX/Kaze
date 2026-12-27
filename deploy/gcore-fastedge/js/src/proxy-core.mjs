export const MAX_REDIRECTS = 3;
export const MAX_SIGNATURE_TTL_SECONDS = 6 * 60 * 60;

export const ALLOWLIST = [
  'keeply.top', 'ultracloud.cc', 'megaplay.buzz', 'miruro.tv', 'miruro.to', 'bunnycdn.com',
  'rabbitstream.net', 'mcloud.to', 'vizcloud.online', 'rapid-cloud.co', 'animeav1.com', 'vidcache.net',
  'streamtape.com', 'voe.sx', 'tioanime.com', 'vgfplay.com', 'mixdrop.bz', 'mixdroop.bz',
  'derricknationtop.com', 'latanime.org', 'monoschinos2.com', 'monoschinos2.net', 'monoschinos.st',
  'filemoon.in', 'luluvdo.com', 'doodstream.com', 'streamhide.to', 'broforgotsave.online',
  'nexabloom.top', 'shiora.top', 'wintergrove.space', 'uwucdn.top', 'kwik.cx', 'roburnt10.store',
  'echovideo', 'zilla-networks.com', 'uns.bio', 'animeflv.net', 'playmudos.com', 'ducvomes.com',
  'jkdesa.com', 'jkanime.net', 'ok.ru', 'okcdn.ru', 'odnoklassniki.ru', 'mp4upload.com',
  'yourupload.com', 'streamwish.to', 'streamwish.com', 'filemoon.sx', 'filemoon.to', 'mega.nz',
  'wyzie.io', 'sub.wyzie.io', 'subdl.com', 'api.subdl.com', 'dl.subdl.com', 'anixo.buzz',
  'megavid.buzz', 'megavid.se', 'cp.megavid.buzz', 'cdn.megavid.buzz', 'analytics.anixo.buzz', '123movieshd.se',
  'strem.io', 'subs5.strem.io', 'opensubtitles-v3.strem.io', 'v3-cinemeta.strem.io',
  'commondatastorage.googleapis.com', 'test-streams.mux.dev', 'aniflow.cc',
];

const AZURE_SUFFIXES = [
  'azurewebsites.net', 'azureedge.net', 'azurefd.net', 'azurestaticapps.net',
  'azurecontainerapps.io', 'azure-api.net', 'blob.core.windows.net', 'cloudapp.azure.com', 'trafficmanager.net',
];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range, Origin, Accept',
  'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
};

function matchesDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function isPrivateHost(host) {
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '[::1]' ||
    host === '0.0.0.0' || host.startsWith('127.') || host.startsWith('10.') || host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) || host.startsWith('169.254.') ||
    host.endsWith('.local') || host.endsWith('.internal');
}

export function isAzureUrl(value, env = {}) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    if (AZURE_SUFFIXES.some((suffix) => matchesDomain(host, suffix))) return true;
    if (env.AZURE_MEDIA_ORIGIN) {
      const configuredHost = new URL(env.AZURE_MEDIA_ORIGIN).hostname.toLowerCase();
      if (matchesDomain(host, configuredHost)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function isAllowedMediaUrl(value, env = {}) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password && !isPrivateHost(host) &&
      !isAzureUrl(url.href, env) && ALLOWLIST.some((domain) => matchesDomain(host, domain));
  } catch {
    return false;
  }
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function signHost(secret, host, exp) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${host}|${exp}`));
  return base64Url(new Uint8Array(signed)).slice(0, 32);
}

export async function verifySignature(secret, url, exp, sig, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret || !sig || !/^\d{9,11}$/.test(exp || '')) return false;
  const expires = Number(exp);
  if (!Number.isSafeInteger(expires) || expires <= nowSeconds || expires > nowSeconds + MAX_SIGNATURE_TTL_SECONDS) return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  const expected = await signHost(secret, parsed.host, exp);
  if (expected.length !== sig.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i += 1) difference |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return difference === 0;
}

function response(body, status, headers = {}) {
  const mergedHeaders = new Headers(CORS_HEADERS);
  new Headers(headers).forEach((value, key) => mergedHeaders.set(key, value));
  return new Response(body, { status, headers: mergedHeaders });
}

function jsonError(message, status) {
  return response(JSON.stringify({ error: message }), status, { 'Content-Type': 'application/json' });
}

function timeoutSignal(timeoutMs) {
  const parsed = Number(timeoutMs);
  const bounded = Number.isInteger(parsed) ? Math.min(950, Math.max(50, parsed)) : 900;
  return AbortSignal.timeout(bounded);
}

export function buildUpstreamHeaders(request, params, env = {}) {
  const headers = new Headers();
  headers.set('User-Agent', env.UPSTREAM_USER_AGENT || request.headers.get('user-agent') || 'Mozilla/5.0');
  const referer = params.get('referer') || env.UPSTREAM_REFERER;
  const origin = params.get('origin') || env.UPSTREAM_ORIGIN;
  const range = request.headers.get('range');
  if (referer) headers.set('Referer', referer);
  if (origin) headers.set('Origin', origin);
  if (range) headers.set('Range', range);
  return headers;
}

export async function handleRequest(request, {
  secret = '',
  env = {},
  fetchImpl = fetch,
  nowSeconds = Math.floor(Date.now() / 1000),
} = {}) {
  const incomingUrl = new URL(request.url);
  if (request.method === 'OPTIONS') return response(null, 204);
  if (incomingUrl.pathname === '/health') return response('ok', 200, { 'Content-Type': 'text/plain' });
  if (request.method !== 'GET' && request.method !== 'HEAD') return jsonError('method not allowed', 405);

  const params = incomingUrl.searchParams;
  const targetText = params.get('url');
  const exp = params.get('exp') || '';
  const sig = params.get('sig') || '';
  if (!targetText || !isAllowedMediaUrl(targetText, env)) return jsonError('origin not allowed', 403);
  if (!(await verifySignature(secret, targetText, exp, sig, nowSeconds))) return jsonError('invalid or expired signature', 403);

  const headers = buildUpstreamHeaders(request, params, env);
  let target = new URL(targetText);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let upstream;
    try {
      upstream = await fetchImpl(target.href, {
        method: request.method,
        headers,
        redirect: 'manual',
        signal: timeoutSignal(env.UPSTREAM_TIMEOUT_MS),
      });
    } catch (error) {
      const status = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 504 : 502;
      return jsonError(status === 504 ? 'upstream timeout' : 'upstream request failed', status);
    }

    if (![301, 302, 303, 307, 308].includes(upstream.status)) {
      const responseHeaders = new Headers();
      for (const name of ['content-type', 'content-length', 'accept-ranges', 'content-range']) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
      }
      return response(request.method === 'HEAD' ? null : upstream.body, upstream.status, responseHeaders);
    }

    if (hop === MAX_REDIRECTS) return jsonError('too many redirects', 502);
    const location = upstream.headers.get('location');
    if (!location) return jsonError('redirect without location', 502);
    const next = new URL(location, target);
    if (!isAllowedMediaUrl(next.href, env)) return jsonError('redirect destination not allowed', 403);
    if (upstream.body) await upstream.body.cancel().catch(() => {});
    target = next;
  }
  return jsonError('upstream unavailable', 502);
}
