/**
 * Low-level AniList GraphQL transport.
 * - De-duplicates identical in-flight requests.
 * - Enforces a shared cooldown + outbound budget so 429s never trigger retry storms.
 * - Uses bounded memory + Redis cache with stale-while-error fallback for public reads.
 * - Never logs Authorization headers.
 */

import { createHash } from "node:crypto";
import { getRedis } from "@/lib/redis";

export const ANILIST_ENDPOINT = "https://graphql.anilist.co";

export class AniListError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "AniListError";
  }
}

type MemoryEntry = { data: unknown; freshUntil: number; staleUntil: number };
type RedisEntry = { data: unknown; freshUntil: number };

const inflight = new Map<string, Promise<unknown>>();
// Cache en memoria acotada (LRU) para respuestas públicas a 0ms.
// La persistencia entre reinicios y búsquedas la lleva Redis + Data Cache de Next.
const memoryCache = new Map<string, MemoryEntry>();
const MEMORY_CACHE_MAX = 120;

const REDIS_CACHE_PREFIX = "kaze:anilist:v1:";
const REDIS_COOLDOWN_KEY = "kaze:anilist:cooldown";
const OUTBOUND_WINDOW_MS = 60_000;
// AniList limita actualmente en torno a ~30 req/min por IP; reservamos un colchón
// para búsquedas interactivas frente al tráfico de fichas en segundo plano.
const OUTBOUND_BACKGROUND_MAX_PER_MIN = 20;
const OUTBOUND_INTERACTIVE_MAX_PER_MIN = 26;
const MIN_COOLDOWN_SEC = 20;
const MAX_COOLDOWN_SEC = 120;

let cooldownUntil = 0;
let outboundTimestamps: number[] = [];

type FetchOptions = {
  token?: string;
  /** Max automatic retries on 5xx / transient network failures. */
  retries?: number;
  signal?: AbortSignal;
  /**
   * Guardar la respuesta en la Data Cache persistente de Next/Vercel (default: true).
   * Las consultas de alta cardinalidad (autocompletado, búsquedas libres, emisión en vivo)
   * pasan `false` para no llenar `.next/cache/fetch-cache` ni gastar ISR Writes, pero siguen
   * cacheadas en memoria + Redis.
   */
  persist?: boolean;
  /** Tiempo de frescura en memoria/Redis (segundos). */
  cacheTtlSeconds?: number;
  /** Tiempo máximo para devolver copia stale si AniList devuelve 429/5xx (segundos). */
  staleTtlSeconds?: number;
  /** "interactive" reserva cuota adicional para búsquedas de usuario frente a fichas en segundo plano. */
  priority?: "interactive" | "background";
};

/** Revalidación de la Data Cache para consultas públicas: 1 día (antes 1 hora = 24× más ISR Writes). */
const PUBLIC_REVALIDATE_SECONDS = 86400;
const UNPERSISTED_FRESH_SECONDS = 6 * 3600;
const DEFAULT_STALE_SECONDS = 7 * 86400;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Espera creciente con jitter (500 ms, 1 s, 2 s… + hasta 250 ms) para no reintentar en manada. */
function backoffMs(attempt: number): number {
  return Math.min(8_000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

function hashKey(body: string): string {
  return REDIS_CACHE_PREFIX + createHash("sha256").update(body).digest("hex").slice(0, 32);
}

function setMemory(key: string, data: unknown, freshMs: number, staleMs: number) {
  const now = Date.now();
  memoryCache.delete(key);
  memoryCache.set(key, { data, freshUntil: now + freshMs, staleUntil: now + staleMs });
  if (memoryCache.size > MEMORY_CACHE_MAX) {
    for (const [k, v] of memoryCache) if (v.staleUntil <= now) memoryCache.delete(k);
    while (memoryCache.size > MEMORY_CACHE_MAX) {
      const oldest = memoryCache.keys().next().value;
      if (oldest === undefined) break;
      memoryCache.delete(oldest);
    }
  }
}

async function readRedisCache(redisKey: string): Promise<RedisEntry | null> {
  const r = await getRedis();
  if (!r) return null;
  try {
    const raw = await r.get(redisKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RedisEntry;
    return parsed && "data" in parsed ? parsed : null;
  } catch {
    return null;
  }
}

async function writeRedisCache(redisKey: string, data: unknown, freshSeconds: number, staleSeconds: number) {
  const r = await getRedis();
  if (!r) return;
  try {
    const payload: RedisEntry = { data, freshUntil: Date.now() + freshSeconds * 1000 };
    await r.set(redisKey, JSON.stringify(payload), { EX: Math.max(freshSeconds, staleSeconds) });
  } catch {
    // Redis es opcional: nunca romper la petición por un fallo de caché.
  }
}

async function activeCooldownSeconds(): Promise<number> {
  const now = Date.now();
  if (cooldownUntil > now) return Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
  const r = await getRedis();
  if (!r) return 0;
  try {
    const raw = await r.get(REDIS_COOLDOWN_KEY);
    if (!raw) return 0;
    const until = Number(raw);
    if (Number.isFinite(until) && until > now) {
      cooldownUntil = Math.max(cooldownUntil, until);
      return Math.max(1, Math.ceil((until - now) / 1000));
    }
  } catch {
    // ignorar errores de lectura de cooldown
  }
  return 0;
}

async function activateCooldown(retryAfterHeader: number) {
  const waitSec = Math.min(
    MAX_COOLDOWN_SEC,
    Math.max(Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 ? Math.ceil(retryAfterHeader) : MIN_COOLDOWN_SEC, MIN_COOLDOWN_SEC),
  );
  const until = Date.now() + waitSec * 1000;
  cooldownUntil = Math.max(cooldownUntil, until);
  const r = await getRedis();
  if (r) {
    try {
      await r.set(REDIS_COOLDOWN_KEY, String(cooldownUntil), { EX: waitSec });
    } catch {
      // ignorar
    }
  }
  return waitSec;
}

function consumeOutboundBudget(priority: "interactive" | "background" = "background"): number {
  const now = Date.now();
  const cutoff = now - OUTBOUND_WINDOW_MS;
  outboundTimestamps = outboundTimestamps.filter((t) => t > cutoff);
  const limit = priority === "interactive" ? OUTBOUND_INTERACTIVE_MAX_PER_MIN : OUTBOUND_BACKGROUND_MAX_PER_MIN;
  if (outboundTimestamps.length >= limit) {
    const oldest = outboundTimestamps[0] ?? now;
    return Math.max(1, Math.ceil((oldest + OUTBOUND_WINDOW_MS - now) / 1000));
  }
  outboundTimestamps.push(now);
  return 0;
}

export function isAniListInCooldown(): boolean {
  const now = Date.now();
  if (now < cooldownUntil) return true;
  const cutoff = now - OUTBOUND_WINDOW_MS;
  return outboundTimestamps.filter((t) => t > cutoff).length >= OUTBOUND_BACKGROUND_MAX_PER_MIN;
}

/** Solo para pruebas unitarias. */
export function _resetAniListClientForTests() {
  inflight.clear();
  memoryCache.clear();
  cooldownUntil = 0;
  outboundTimestamps = [];
}

export async function anilistRequest<T>(query: string, variables: Record<string, unknown> = {}, opts: FetchOptions = {}): Promise<T> {
  const body = JSON.stringify({ query, variables });
  // Never share in-flight requests or public cache between authenticated users.
  const key = opts.token ? null : body;
  const freshSeconds = opts.cacheTtlSeconds ?? (opts.persist === false ? UNPERSISTED_FRESH_SECONDS : PUBLIC_REVALIDATE_SECONDS);
  const staleSeconds = opts.staleTtlSeconds ?? (opts.cacheTtlSeconds ? Math.max(opts.cacheTtlSeconds * 6, 3600) : DEFAULT_STALE_SECONDS);

  let staleFallback: T | undefined;
  let hasStale = false;

  if (key) {
    const hit = memoryCache.get(key);
    if (hit) {
      const now = Date.now();
      if (now < hit.freshUntil) return hit.data as T;
      if (now < hit.staleUntil) {
        staleFallback = hit.data as T;
        hasStale = true;
      }
    }
    if (inflight.has(key)) return inflight.get(key) as Promise<T>;
  }

  const run = (async () => {
    const redisKey = key ? hashKey(key) : null;
    if (redisKey) {
      const cached = await readRedisCache(redisKey);
      if (cached) {
        const now = Date.now();
        if (now < cached.freshUntil) {
          setMemory(key!, cached.data, cached.freshUntil - now, staleSeconds * 1000);
          return cached.data as T;
        }
        if (!hasStale) {
          staleFallback = cached.data as T;
          hasStale = true;
        }
      }
    }

    const isAuthenticated = Boolean(opts.token);

    if (!isAuthenticated) {
      const cooldownSec = await activeCooldownSeconds();
      if (cooldownSec > 0) {
        if (hasStale) return staleFallback as T;
        throw new AniListError("AniList rate limit reached. Please try again in a minute.", 429, cooldownSec);
      }
    }

    const retries = opts.retries ?? 1;
    for (let attempt = 0; ; attempt++) {
      if (!isAuthenticated) {
        const budgetWait = consumeOutboundBudget(opts.priority);
        if (budgetWait > 0) {
          if (hasStale) return staleFallback as T;
          throw new AniListError("AniList rate limit reached. Please try again in a minute.", 429, budgetWait);
        }
      }

      let res: Response;
      const timeoutSignal = AbortSignal.timeout(8000);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;
      try {
        const fetchHeaders: Record<string, string> = {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        };

        const fetchInit: RequestInit & { next?: { revalidate: number } } = {
          method: "POST",
          headers: fetchHeaders,
          body,
          signal,
        };

        if (opts.token || opts.persist === false) {
          fetchInit.cache = "no-store";
        } else {
          // Data Cache persistente de Next.js (sobrevive a deploys e instancias): 1 día.
          fetchInit.next = { revalidate: PUBLIC_REVALIDATE_SECONDS };
        }

        res = await fetch(ANILIST_ENDPOINT, fetchInit);
      } catch (err) {
        if (attempt < retries && !opts.signal?.aborted) {
          await sleep(backoffMs(attempt));
          continue;
        }
        if (hasStale) return staleFallback as T;
        throw new AniListError(`AniList is unreachable (${(err as Error).message})`, 0);
      }

      if (res.status === 429) {
        const headerWait = Number(res.headers.get("retry-after") ?? "0");
        const waitSec = isAuthenticated
          ? (Number.isFinite(headerWait) && headerWait > 0 ? Math.ceil(headerWait) : MIN_COOLDOWN_SEC)
          : await activateCooldown(headerWait);
        if (hasStale) return staleFallback as T;
        throw new AniListError(
          "AniList rate limit reached. Please try again in a minute.",
          429,
          waitSec,
        );
      }

      if (res.status >= 500) {
        if (attempt < retries) {
          await sleep(backoffMs(attempt));
          continue;
        }
        if (hasStale) return staleFallback as T;
        throw new AniListError(`AniList returned ${res.status}`, res.status);
      }

      const json = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string; status?: number }[] } | null;
      if (!json) throw new AniListError("AniList returned an unreadable response", res.status);
      if (json.errors?.length) {
        const first = json.errors[0];
        // AniList returns 404 inside errors for unknown ids.
        throw new AniListError(first.message, first.status ?? res.status);
      }
      if (!res.ok || !json.data) throw new AniListError(`AniList request failed (${res.status})`, res.status);
      if (key) {
        setMemory(key, json.data, freshSeconds * 1000, staleSeconds * 1000);
        if (redisKey) {
          void writeRedisCache(redisKey, json.data, freshSeconds, staleSeconds);
        }
      }
      return json.data;
    }
  })();

  if (key) {
    inflight.set(key, run);
    run.finally(() => inflight.delete(key)).catch(() => {});
  }
  return run;
}
