import "server-only";
import { createClient } from "redis";

export type RedisClient = ReturnType<typeof createClient>;

let client: RedisClient | null = null;
let connecting: Promise<RedisClient | null> | null = null;

/**
 * Cliente Redis compartido para servicios de la VPS (push, caché/cooldown de AniList).
 * En desarrollo local sin Redis o en pruebas unitarias devuelve `null` de forma segura.
 */
export async function getRedis(): Promise<RedisClient | null> {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return null;
  if (client?.isReady) return client;
  if (connecting) return connecting;
  connecting = (async () => {
    try {
      const c = createClient({
        url: process.env.REDIS_URL || "redis://127.0.0.1:6379",
        socket: { connectTimeout: 1500, reconnectStrategy: (n) => (n > 5 ? false : 500) },
      });
      c.on("error", () => {});
      await c.connect();
      client = c;
      return c;
    } catch {
      return null;
    } finally {
      connecting = null;
    }
  })();
  return connecting;
}
