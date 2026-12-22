import type { NextRequest } from "next/server";
import { mapMalIds } from "@/lib/mal/map";
import { errorResponse, json, limitOrNull } from "@/lib/api-response";

/**
 * Traduce IDs de MyAnimeList a fichas de AniList. Lo usa el import de XML de MAL
 * desde la biblioteca (no necesita tener MAL conectado).
 */
export async function GET(req: NextRequest) {
  const limited = limitOrNull(req, "mal-map", 20);
  if (limited) return limited;
  const ids = (req.nextUrl.searchParams.get("ids") ?? "")
    .split(",")
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 50);
  if (!ids.length) return json({ media: [] });
  try {
    const media = await mapMalIds([...new Set(ids)]);
    return json({ media: [...media.values()] }, { cache: "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400" });
  } catch (err) {
    return errorResponse(err);
  }
}
