import { cacheLife, cacheTag } from "next/cache";

export type AniZipEpisodeMeta = {
  number: number;
  title: string | null;
  image: string | null;
  overview: string | null;
  length: number | null;
};

export type AniZipEnrichment = {
  clearlogo: string | null;
  episodes: Record<number, AniZipEpisodeMeta>;
};

type AniZipRawImage = {
  coverType?: string;
  url?: string;
};

type AniZipRawEpisode = {
  episode?: string | number;
  episodeNumber?: number;
  title?: Record<string, string | undefined>;
  image?: string;
  overview?: string;
  summary?: string;
  length?: number;
  runtime?: number;
};

type AniZipRawResponse = {
  images?: AniZipRawImage[];
  episodes?: Record<string, AniZipRawEpisode>;
};

function cleanOverview(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\r?\n?\s*Source:\s*[^\n]+$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > 220 ? `${cleaned.slice(0, 217).trimEnd()}…` : cleaned;
}

function isTransparentLogoUrl(url?: string | null): url is string {
  return Boolean(url && /^https:\/\//i.test(url) && /\.(?:png|webp)(?:$|\?)/i.test(url));
}

function isSafeHttpsUrl(url?: string | null): url is string {
  return Boolean(url && /^https:\/\//i.test(url));
}

/**
 * Obtiene logo oficial transparente (Clearlogo) y metadatos por episodio (título en
 * español/inglés, miniatura real y sinopsis breve) desde api.ani.zip, cacheado por días.
 * Nunca lanza error: ante fallo o timeout devuelve null para degradar con elegancia.
 */
export async function getAniZipEnrichment(anilistId: number): Promise<AniZipEnrichment | null> {
  "use cache";
  cacheLife("days");
  cacheTag(`anizip:${anilistId}`);

  if (!Number.isInteger(anilistId) || anilistId <= 0) return null;

  try {
    const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as AniZipRawResponse;

    const logoEntry = (data.images ?? []).find(
      (img) => img.coverType?.toLowerCase() === "clearlogo" && isTransparentLogoUrl(img.url),
    );
    const clearlogo = logoEntry?.url ?? null;

    const episodes: Record<number, AniZipEpisodeMeta> = {};
    for (const [key, ep] of Object.entries(data.episodes ?? {})) {
      if (!/^\d+$/.test(key)) continue;
      const num = Number.parseInt(key, 10);
      if (!Number.isInteger(num) || num <= 0) continue;
      const titleMap = ep?.title ?? {};
      const title =
        (titleMap.es || titleMap["es-ES"] || titleMap["es-419"] || titleMap.en || titleMap["x-jat"] || "")
          .replace(/`/g, "'")
          .trim() || null;
      const image = isSafeHttpsUrl(ep?.image) ? ep.image : null;
      const overview = cleanOverview(ep?.overview || ep?.summary);
      const length = Number(ep?.length ?? ep?.runtime) || null;
      if (!title && !image && !overview) continue;
      episodes[num] = { number: num, title, image, overview, length };
    }

    if (!clearlogo && !Object.keys(episodes).length) return null;
    return { clearlogo, episodes };
  } catch {
    return null;
  }
}

/** Obtiene logos transparentes (Clearlogo) para un pequeño lote de títulos del Hero. */
export async function getAniZipLogos(anilistIds: number[]): Promise<Record<number, string>> {
  "use cache";
  cacheLife("days");
  cacheTag("anizip:hero-logos");

  const unique = [...new Set(anilistIds.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 8);
  const results = await Promise.allSettled(
    unique.map(async (id) => {
      const enriched = await getAniZipEnrichment(id);
      return enriched?.clearlogo ? ([id, enriched.clearlogo] as const) : null;
    }),
  );

  const logos: Record<number, string> = {};
  for (const r of results) {
    if (r.status === "fulfilled" && r.value) {
      logos[r.value[0]] = r.value[1];
    }
  }
  return logos;
}
