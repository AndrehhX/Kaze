/* eslint-disable @typescript-eslint/no-require-imports -- This service is CommonJS (see deploy/resolver/package.json). */
const http = require('http');
const { URL } = require('url');
const Redis = require('ioredis');
const { resolvePlayableStream } = require('./resolver-bundle.js');
const segmentProxy = require('./segment-proxy.js');

const PORT = process.env.PORT || 3001;
const redis = new Redis({
  host: '127.0.0.1',
  port: 6379,
  maxRetriesPerRequest: 2,
  retryStrategy(times) {
    return Math.min(times * 50, 2000);
  }
});

redis.on('connect', () => console.log('[Redis] Connected to 127.0.0.1:6379'));
redis.on('error', (err) => console.error('[Redis Error]', err.message));

// Stampede protection: prevent multiple concurrent scrapers for the same episode
const inFlight = new Map();

const TTL_HIT_SECONDS = 43200; // 12 hours
const TTL_MISS_SECONDS = 600;  // 10 minutes

async function handleStreamResolution(opts) {
  const anilistId = Number(opts.anilistId) || 0;
  const episodeNumber = Number(opts.episodeNumber) || 1;
  const preferredAudio = opts.preferredAudio || opts.audio || 'sub';
  const preferredServer = opts.preferredServer || opts.server || 'fast';
  const codecPreference = opts.codecPreference || opts.codec || 'av1';
  const title = opts.title || '';
  const titleRomaji = opts.titleRomaji || opts.romaji || '';
  const malId = opts.malId ? Number(opts.malId) : null;
  const format = opts.format || '';

  const cacheKey = `stream:${anilistId}:${episodeNumber}:${preferredAudio}:${preferredServer}:${codecPreference}:${format}`;

  // 1. Check Redis RAM Cache
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      return {
        source: 'cache',
        cacheKey,
        data: JSON.parse(cached)
      };
    }
  } catch (err) {
    console.error('[Redis Get Error]', err.message);
  }

  // 2. In-flight request deduplication
  let task = inFlight.get(cacheKey);
  if (!task) {
    task = (async () => {
      try {
        const resolved = await resolvePlayableStream({
          anilistId,
          episodeNumber,
          title,
          titleRomaji,
          malId,
          format,
          preferredAudio,
          preferredServer,
          codecPreference
        });

        if (resolved && resolved.asset && resolved.asset.src) {
          await redis.setex(cacheKey, TTL_HIT_SECONDS, JSON.stringify(resolved)).catch(() => {});
        } else {
          // Negative cache for a short period
          await redis.setex(cacheKey, TTL_MISS_SECONDS, JSON.stringify({ notFound: true })).catch(() => {});
        }
        return resolved;
      } finally {
        inFlight.delete(cacheKey);
      }
    })();
    inFlight.set(cacheKey, task);
  }

  const result = await task;
  return {
    source: 'resolver',
    cacheKey,
    data: result
  };
}

const server = http.createServer(async (req, res) => {
  const startTime = Date.now();

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;
  // Proxy de segmentos de video repartidos por el Worker (ver segment-proxy.js).
  if (pathname === '/api/stream/seg') return segmentProxy.handleSegment(req, res, reqUrl);

  // 1. Healthcheck
  if (pathname === '/health' || pathname === '/') {
    try {
      const pong = await redis.ping();
      const info = await redis.info('memory');
      const memoryMatch = info.match(/used_memory_human:(.+)/);
      const usedMemory = memoryMatch ? memoryMatch[1].trim() : 'unknown';

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        service: 'kaze-cache-resolver',
        version: '2.0.0',
        redis: pong,
        redisMemory: usedMemory,
        nodeMemory: process.memoryUsage(),
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
      }, null, 2));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', error: e.message }));
    }
    return;
  }

  // 2. Stream Resolution Endpoint: /api/stream/resolve
  if (pathname === '/api/stream/resolve') {
    let opts = {};

    if (req.method === 'GET') {
      opts = {
        anilistId: reqUrl.searchParams.get('anilistId'),
        episodeNumber: reqUrl.searchParams.get('episodeNumber') || reqUrl.searchParams.get('episode'),
        title: reqUrl.searchParams.get('title'),
        titleRomaji: reqUrl.searchParams.get('titleRomaji') || reqUrl.searchParams.get('romaji'),
        malId: reqUrl.searchParams.get('malId'),
        format: reqUrl.searchParams.get('format'),
        preferredAudio: reqUrl.searchParams.get('audio') || reqUrl.searchParams.get('preferredAudio'),
        preferredServer: reqUrl.searchParams.get('server') || reqUrl.searchParams.get('preferredServer'),
        codecPreference: reqUrl.searchParams.get('codec') || reqUrl.searchParams.get('codecPreference')
      };
      await executeResolution(opts, res, startTime);
    } else if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        try {
          opts = body ? JSON.parse(body) : {};
        } catch {
          opts = {};
        }
        await executeResolution(opts, res, startTime);
      });
    } else {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
    }
    return;
  }

  // 3. Raw Cache GET: /api/cache/get?key=...
  if (pathname === '/api/cache/get' && req.method === 'GET') {
    const key = reqUrl.searchParams.get('key');
    if (!key) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing key parameter' }));
      return;
    }
    try {
      const data = await redis.get(key);
      if (data) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-Cache': 'HIT',
          'X-Response-Time-Ms': Date.now() - startTime
        });
        res.end(data);
      } else {
        res.writeHead(404, {
          'Content-Type': 'application/json',
          'X-Cache': 'MISS',
          'X-Response-Time-Ms': Date.now() - startTime
        });
        res.end(JSON.stringify({ found: false }));
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // 4. Raw Cache SET: /api/cache/set
  if (pathname === '/api/cache/set' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body);
        const { key, data, ttlSeconds = 43200 } = payload;
        if (!key || !data) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing key or data' }));
          return;
        }
        const serialized = typeof data === 'string' ? data : JSON.stringify(data);
        await redis.setex(key, ttlSeconds, serialized);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, key, ttlSeconds }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // 404 Fallback
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

async function executeResolution(opts, res, startTime) {
  if (!opts.title && !opts.anilistId) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing title or anilistId parameter' }));
    return;
  }

  try {
    const outcome = await handleStreamResolution(opts);
    const elapsed = Date.now() - startTime;
    const isHit = outcome.source === 'cache';

    if (outcome.data && outcome.data.asset && outcome.data.asset.src) {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'X-Cache': isHit ? 'HIT' : 'MISS',
        'X-Cache-Key': outcome.cacheKey,
        'X-Response-Time-Ms': String(elapsed)
      });
      res.end(JSON.stringify(outcome.data));
    } else {
      res.writeHead(404, {
        'Content-Type': 'application/json',
        'X-Cache': isHit ? 'HIT-MISS' : 'MISS',
        'X-Response-Time-Ms': String(elapsed)
      });
      res.end(JSON.stringify({
        found: false,
        error: 'Stream not found for requested episode and audio',
        params: opts
      }));
    }
  } catch (err) {
    const elapsed = Date.now() - startTime;
    res.writeHead(500, {
      'Content-Type': 'application/json',
      'X-Response-Time-Ms': String(elapsed)
    });
    res.end(JSON.stringify({ error: err.message }));
  }
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Kaze Resolver v2] Running on http://127.0.0.1:${PORT}`);
});
