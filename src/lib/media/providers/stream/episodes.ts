import { parseSeasonInfo } from './title';

/**
 * A split cour is numbered from 1 by AniList, while many provider catalogs keep
 * a continuous episode list. Use the local number only when the provider has a
 * distinct page for the requested part.
 */
export function sourceEpisodeForSlug(
  episode: number,
  offset: number,
  title: string,
  romajiTitle: string,
  format: string | null | undefined,
  slug: string,
): number | null {
  const target = parseSeasonInfo(title, romajiTitle, format);
  if (target.part <= 1 || offset <= 0) return episode;

  const partMatch = slug.match(/(?:^|[-_])(?:part|cour)-?(\d+)(?:$|[-_])/i);
  if (partMatch) return Number(partMatch[1]) === target.part ? episode : null;
  return episode + offset;
}
