import "server-only";
import { NextResponse } from "next/server";
import { AniListError, isAniListInCooldown } from "@/lib/anilist/client";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export function json<T>(data: T, init?: { status?: number; cache?: string }) {
  const cache = init?.cache ?? "no-store";
  const isPrivate = /\b(no-store|private)\b/i.test(cache);
  return NextResponse.json(data, {
    status: init?.status ?? 200,
    headers: {
      "Cache-Control": cache,
      ...(isPrivate ? { "CDN-Cache-Control": "no-store", "Cloudflare-CDN-Cache-Control": "no-store" } : {}),
    },
  });
}

export function errorResponse(err: unknown) {
  if (err instanceof AniListError) {
    const status = err.status === 429 ? 503 : err.status === 404 ? 404 : 502;
    return NextResponse.json(
      { error: err.message, source: "anilist" },
      {
        status,
        headers: {
          "Cache-Control": "no-store",
          ...(err.retryAfter ? { "Retry-After": String(err.retryAfter) } : {}),
        },
      },
    );
  }
  // Next.js "use cache" envuelve errores lanzados dentro de funciones cacheadas como Error genérico
  // con `digest`, omitiendo el mensaje original en producción.
  if (
    err instanceof Error &&
    (err.message.includes("AniList rate limit") ||
      err.message.includes("AniList is unreachable") ||
      (err.message.includes("Server Components render") && isAniListInCooldown()))
  ) {
    return NextResponse.json(
      { error: "AniList rate limit reached. Please try again in a minute.", source: "anilist" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  console.error("[kaze] api error", err instanceof Error ? err.message : err);
  return NextResponse.json({ error: "Unexpected server error" }, { status: 500, headers: { "Cache-Control": "no-store" } });
}

/** Returns a 429 response when the caller exceeds the limit, otherwise null. */
export function limitOrNull(req: Request, scope: string, limit = 60, windowMs = 60_000) {
  const r = rateLimit(clientKey(req, scope), limit, windowMs);
  if (r.ok) return null;
  return NextResponse.json({ error: "Demasiadas peticiones. Ve un poco más despacio." }, { status: 429, headers: { "Retry-After": String(r.retryAfter) } });
}

export function parseId(raw: string): number | null {
  const id = Number.parseInt(raw, 10);
  return Number.isInteger(id) && id > 0 && String(id) === raw ? id : null;
}
