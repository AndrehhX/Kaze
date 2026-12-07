import { createHash, createHmac } from 'node:crypto';

const sourceUrl = process.env.SOURCE_SEGMENT_URL;
const fastEdgeBase = process.env.FASTEDGE_BASE_URL;
const signingKey = process.env.SEGMENT_SIGNING_KEY;
const referer = process.env.UPSTREAM_REFERER || '';
const origin = process.env.UPSTREAM_ORIGIN || '';
const userAgent = process.env.UPSTREAM_USER_AGENT || 'Mozilla/5.0';
const fastEdgeTimeoutMs = Number(process.env.FASTEDGE_TIMEOUT_MS || 950);
const sourceTimeoutMs = Number(process.env.SOURCE_TIMEOUT_MS || 15000);

if (!sourceUrl || !fastEdgeBase || !signingKey) {
  console.error('Configura SOURCE_SEGMENT_URL, FASTEDGE_BASE_URL y SEGMENT_SIGNING_KEY en el entorno.');
  process.exit(2);
}

const source = new URL(sourceUrl);
const exp = String(Math.floor(Date.now() / 1000) + 300);
const sig = createHmac('sha256', signingKey).update(`${source.host}|${exp}`).digest('base64url').slice(0, 32);
const edgeUrl = new URL(fastEdgeBase);
for (const [key, value] of Object.entries({ url: sourceUrl, exp, sig, referer, origin })) {
  if (value) edgeUrl.searchParams.set(key, value);
}

function headers(range) {
  const result = { 'User-Agent': userAgent };
  if (referer) result.Referer = referer;
  if (origin) result.Origin = origin;
  if (range) result.Range = range;
  return result;
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(label, url, requestHeaders, timeoutMs) {
  const started = performance.now();
  try {
    const response = await fetch(url, { headers: requestHeaders, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    const body = new Uint8Array(await response.arrayBuffer());
    return { label, status: response.status, contentRange: response.headers.get('content-range'), contentLength: body.length, hash: digest(body), elapsedMs: Math.round(performance.now() - started), timedOut: false };
  } catch (error) {
    const elapsedMs = Math.round(performance.now() - started);
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return { label, error: timedOut ? `timeout tras ${timeoutMs} ms` : 'fallo de red', elapsedMs, timedOut };
  }
}

const fullSource = await download('origen completo', sourceUrl, headers(), sourceTimeoutMs);
const fullEdge = await download('FastEdge completo', edgeUrl, headers(), fastEdgeTimeoutMs);
const rangeHeaders = headers('bytes=0-4095');
const rangeSource = await download('origen Range', sourceUrl, rangeHeaders, sourceTimeoutMs);
const rangeEdge = await download('FastEdge Range', edgeUrl, rangeHeaders, fastEdgeTimeoutMs);

function print(result) {
  const { label, ...safe } = result;
  console.log(`${label}: ${JSON.stringify(safe)}`);
}
[fullSource, fullEdge, rangeSource, rangeEdge].forEach(print);

const fullOk = fullSource.status === 200 && fullEdge.status === 200 && fullSource.contentLength === fullEdge.contentLength && fullSource.hash === fullEdge.hash;
const rangeOk = rangeSource.status === 206 && rangeEdge.status === 206 && rangeSource.contentRange === rangeEdge.contentRange && rangeSource.contentLength === rangeEdge.contentLength && rangeSource.hash === rangeEdge.hash;
console.log(`comparación completa: ${fullOk ? 'OK' : 'FALLO'}`);
console.log(`comparación Range 206: ${rangeOk ? 'OK' : 'FALLO'}`);
console.log(`presupuesto FastEdge: ${fastEdgeTimeoutMs} ms (medir también el límite/runtime en métricas de Gcore)`);
if (!fullOk || !rangeOk || fullEdge.timedOut || rangeEdge.timedOut) process.exitCode = 1;
