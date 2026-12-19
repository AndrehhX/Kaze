import "server-only";
import { getMediaDetail } from "../anilist/service";
import type { MediaDetail } from "../anilist/types";
import { parseEpisodeNumber, parseEpisodeTitle } from "../episodes";
import { getKitsuSeasonEpisodes } from "./kitsu";
import { parseSeasonInfo } from "./providers/stream-resolver";
import type { CatalogEpisode, CatalogSeries, Entitlement, MediaProvider } from "./types";

async function getPriorPartEpisodeCount(media: MediaDetail, visited = new Set<number>()): Promise<number> {
  if (visited.has(media.id)) return 0;
  visited.add(media.id);

  const title = media.title.english || media.title.romaji || "";
  const romaji = media.title.romaji || "";
  const target = parseSeasonInfo(title, romaji, media.format);
  if (target.part <= 1) return 0;

  const previous = (media.relations?.edges ?? []).find((edge) => {
    if (edge.relationType !== "PREQUEL" || edge.node?.type !== "ANIME") return false;
    const previousInfo = parseSeasonInfo(
      edge.node.title?.english || edge.node.title?.userPreferred || "",
      edge.node.title?.romaji || "",
      edge.node.format,
    );
    return previousInfo.season === target.season && previousInfo.part === target.part - 1;
  })?.node;
  if (!previous || !previous.episodes) return 0;

  const earlierParts = target.part > 2
    ? await getMediaDetail(previous.id).then((detail) => detail ? getPriorPartEpisodeCount(detail, visited) : 0).catch(() => 0)
    : 0;
  return earlierParts + previous.episodes;
}

export class AnimeStreamingProvider implements MediaProvider {
  readonly id = "anime-streaming";

  async listSeries(): Promise<CatalogSeries[]> {
    return [];
  }

  async getSeries(seriesId: string): Promise<CatalogSeries | null> {
    const id = Number.parseInt(seriesId, 10);
    if (!Number.isInteger(id) || id <= 0) return null;

    // Dejar que errores transitorios (p. ej. 429 de AniList) se propaguen: si devolviéramos
    // null aquí, getCachedAnimeSeries ("use cache", cacheLife("days")) envenenaría el anime 24 h.
    const media = await getMediaDetail(id);
    if (!media || media.isAdult) return null;

    const totalEps = media.episodes || (media.nextAiringEpisode ? media.nextAiringEpisode.episode - 1 : 12) || 12;
    const title = media.title.english || media.title.romaji || "Anime";
    const titleRomaji = media.title.romaji || "";

    // Check if this anime is a sequel / Season 2+ or standalone movie/OVA (often shares TV streamingEpisodes)
    const sInfo = parseSeasonInfo(title, titleRomaji, media.format);
    const sourceEpisodeOffset = sInfo.part > 1
      ? await getPriorPartEpisodeCount(media)
      : 0;
    const hasPrequel = media.relations?.edges?.some((e) => e.relationType === "PREQUEL" && e.node?.type === "ANIME");
    const isSequel = sInfo.season > 1 || Boolean(hasPrequel);
    const mayHaveLeakedEpisodes = isSequel || sInfo.isMovieOrOva;

    const streamMap = new Map<number, { title: string | null; thumbnail: string | null }>();

    if (isSequel) {
      // Kitsu es enriquecimiento opcional de títulos/miniaturas: nunca debe tumbar el reproductor.
      try {
        const kitsuMap = await getKitsuSeasonEpisodes(title, titleRomaji);
        if (kitsuMap && kitsuMap.size > 0) {
          for (const [n, info] of kitsuMap.entries()) {
            streamMap.set(n, { title: info.title, thumbnail: info.thumbnail });
          }
        }
      } catch {
        // continuar con los datos base de AniList
      }
    }

      const firstTitle = (media.streamingEpisodes?.[0]?.title || "").toLowerCase();
      const isMovieWithTvList = sInfo.isMovieOrOva && totalEps === 1 && (media.streamingEpisodes?.length ?? 0) > 1;
      const isContaminated = mayHaveLeakedEpisodes && (
        isMovieWithTvList ||
        firstTitle.includes("tragedy") ||
        firstTitle.includes("ryomen sukuna") ||
        firstTitle.includes("end and beginning") ||
        firstTitle.includes("cruelty") ||
        firstTitle.includes("to you, 2,000 years") ||
        firstTitle.includes("operation strix") ||
        firstTitle.includes("i will make you invite") ||
        firstTitle.includes("battle without a quirk") ||
        firstTitle.includes("the result of the battle") ||
        (parseEpisodeNumber(media.streamingEpisodes?.[0]?.title) ?? 1) > 50
      );

      // Only use AniList streamingEpisodes if it's Season 1 or NOT contaminated
      if (!isContaminated && streamMap.size === 0) {
        for (const s of media.streamingEpisodes ?? []) {
          const num = parseEpisodeNumber(s.title, s.url);
          if (num != null) {
            streamMap.set(num, {
              title: parseEpisodeTitle(s.title) || `Episodio ${num}`,
              thumbnail: s.thumbnail || null,
            });
          }
        }
      }
      const fallbackThumb = media.bannerImage || media.coverImage.extraLarge || media.coverImage.large || null;

      const episodes: CatalogEpisode[] = Array.from({ length: totalEps }, (_, i) => {
        const num = i + 1;
        const streamed = streamMap.get(num);
        return {
          id: String(num),
          number: num,
          title: streamed?.title || `Episodio ${num}`,
          synopsis: `Episodio ${num} de ${title}`,
          thumbnail: streamed?.thumbnail || fallbackThumb,
          asset: {
            id: `stream-${media.id}-${num}`,
            kind: "hls",
            src: "",
            subtitles: [],
            markers: [],
            duration: (media.duration || 24) * 60,
          },
        };
      });

      const sequelEdges = (media.relations?.edges ?? []).filter(
        (e) => e.relationType === "SEQUEL" && e.node?.type === "ANIME"
      );
      const tvSequels = sequelEdges.filter((e) => e.node.format === "TV");
      const forwardSequels = tvSequels
        .map((edge) => ({
          edge,
          season: parseSeasonInfo(
            edge.node.title?.english || edge.node.title?.userPreferred || "",
            edge.node.title?.romaji || "",
            edge.node.format,
          ).season,
        }))
        .filter((candidate) => candidate.season > sInfo.season)
        .sort((a, b) => a.season - b.season);
      // AniList may return multiple SEQUEL relations (e.g. side productions). Only
      // link a numbered TV season that follows this one, or a sole TV sequel.
      // If the relation is ambiguous, hide the shortcut instead of opening another anime.
      const sequelEdge = forwardSequels[0]?.edge ?? (tvSequels.length === 1 ? tvSequels[0] : null);
      const nextSeason = sequelEdge?.node
        ? {
            id: String(sequelEdge.node.id),
            title:
              sequelEdge.node.title?.english ||
              sequelEdge.node.title?.romaji ||
              sequelEdge.node.title?.userPreferred ||
              "Siguiente Temporada",
            cover:
              sequelEdge.node.coverImage?.large ||
              sequelEdge.node.coverImage?.extraLarge ||
              null,
          }
        : null;

      return {
        id: String(media.id),
        title,
        titleRomaji: media.title.romaji || "",
        titleJp: media.title.native || "",
        description: media.description || "",
        banner: media.bannerImage || null,
        cover: media.coverImage.extraLarge || media.coverImage.large || null,
        color: media.coverImage.color || "#a597ff",
        provider: this.id,
        license: {
          name: "Streaming Comunitario",
          url: "",
          attribution: "Fuentes comunitarias de transmisión",
        },
        anilistId: media.id,
        malId: media.idMal || null,
        format: media.format || null,
        episodes,
        sourceEpisodeOffset,
        demo: false,
        nextSeason,
      };
  }

  async findByAniListId(anilistId: number): Promise<CatalogSeries | null> {
    return this.getSeries(String(anilistId));
  }

  async checkEntitlement(_input: { seriesId: string; episodeId: string; userId: string | null }): Promise<Entitlement> {
    return { allowed: true, reason: "licensed" };
  }
}

export const animeStreamingProvider = new AnimeStreamingProvider();
