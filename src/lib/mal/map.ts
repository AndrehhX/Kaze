import "server-only";
import { anilistRequest } from "@/lib/anilist/client";
import { CARD_FIELDS } from "@/lib/anilist/queries";
import type { MediaCard } from "@/lib/anilist/types";

/**
 * Mapeo MyAnimeList → AniList por `idMal`.
 * AniList filtra por `idMal_in` en Page.media, así que un lote de 50 IDs
 * cuesta una sola petición (y respeta el presupuesto compartido del cliente).
 */
const MAP_QUERY = /* GraphQL */ `
  ${CARD_FIELDS}
  query MalMap($ids: [Int]) {
    Page(page: 1, perPage: 50) {
      media(idMal_in: $ids, type: ANIME) {
        ...Card
      }
    }
  }
`;

export async function mapMalIds(malIds: number[]): Promise<Map<number, MediaCard>> {
  const out = new Map<number, MediaCard>();
  const ids = [...new Set(malIds.filter((id) => Number.isInteger(id) && id > 0))];
  // 25 por lote (la página admite 50 resultados): si un idMal tuviera más de una
  // ficha en AniList, aún queda margen para no perder ninguna.
  for (let i = 0; i < ids.length; i += 25) {
    const chunk = ids.slice(i, i + 25);
    const d = await anilistRequest<{ Page: { media: MediaCard[] } }>(MAP_QUERY, { ids: chunk }, { persist: false, priority: "interactive" });
    for (const m of d.Page.media) if (m.idMal) out.set(m.idMal, m);
  }
  return out;
}
