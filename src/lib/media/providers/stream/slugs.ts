import { VERIFIED_LATINO_DUB_MAP } from '../../dub-catalog';
import { cleanSearchTitle, parseSeasonInfo } from './title';

/**
 * Genera la lista ordenada de slugs que se probarán en cada proveedor.
 * Pura: solo depende de los títulos y del catálogo de doblaje.
 */
export function generateProviderSlugs(
  malId: string | number | null,
  animeTitle: string,
  romajiTitle = '',
  format?: string | null
): string[] {
  const malKey = malId ? String(malId) : '';
  const verified = malKey ? VERIFIED_LATINO_DUB_MAP[malKey]?.slug : null;

  const seasonInfo = parseSeasonInfo(animeTitle, romajiTitle, format);
  const hasRootAAlias = /√a|root\s*a\b/i.test(`${animeTitle} ${romajiTitle}`);
  const cleanRomaji = romajiTitle ? cleanSearchTitle(romajiTitle).replace(/\s+/g, '-') : '';
  const cleanTitle = cleanSearchTitle(animeTitle).replace(/\s+/g, '-');
  const stripTrailingSeason = (slug: string) => {
    let base = slug.replace(
      /(?:-\d+(?:st|nd|rd|th)-season|-season-\d+|-s\d+|-part-\d+|-cour-\d+|-(?:ii|iii|iv)|-[2-9])$/gi,
      ''
    );
    if (hasRootAAlias) {
      base = base.replace(/(?:-root-a|-a)$/i, '');
    }
    return base.trim();
  };
  const baseRomaji = stripTrailingSeason(cleanRomaji);
  const baseTitle = stripTrailingSeason(cleanTitle);

  const rawList: (string | null | undefined)[] = [verified ? `${verified}-tv` : null, verified];

  if (seasonInfo.season > 1) {
    const s = seasonInfo.season;
    const ord = s === 2 ? '2nd' : s === 3 ? '3rd' : `${s}th`;
    if (cleanRomaji && cleanRomaji !== baseRomaji) {
      rawList.push(cleanRomaji);
    }
    if (baseRomaji) {
      if (seasonInfo.part > 1) {
        rawList.push(`${baseRomaji}-${ord}-season-part-${seasonInfo.part}`);
        rawList.push(`${baseRomaji}-season-${s}-part-${seasonInfo.part}`);
      }
      rawList.push(`${baseRomaji}-${ord}-season`);
      rawList.push(`${baseRomaji}-season-${s}`);
      rawList.push(`${baseRomaji}-${s}`);
    }
    if (cleanTitle && cleanTitle !== baseTitle) {
      rawList.push(cleanTitle);
    }
    if (baseTitle) {
      if (seasonInfo.part > 1) {
        rawList.push(`${baseTitle}-season-${s}-part-${seasonInfo.part}`);
      }
      rawList.push(`${baseTitle}-season-${s}`);
      rawList.push(`${baseTitle}-${ord}-season`);
      rawList.push(`${baseTitle}-${s}`);
    }
  } else if (seasonInfo.isMovieOrOva) {
    if (cleanRomaji) {
      rawList.push(`${cleanRomaji}-movie`);
      rawList.push(cleanRomaji);
      rawList.push(baseRomaji);
    }
    if (cleanTitle) {
      rawList.push(`${cleanTitle}-movie`);
      rawList.push(cleanTitle);
      rawList.push(baseTitle);
    }
  } else {
    // Season 1
    if (cleanRomaji) {
      rawList.push(`${cleanRomaji}-tv`);
      rawList.push(cleanRomaji);
      rawList.push(baseRomaji);
    }
    if (cleanTitle) {
      rawList.push(`${cleanTitle}-tv`);
      rawList.push(cleanTitle);
      rawList.push(baseTitle);
    }
  }

  const result: string[] = [];
  for (const item of rawList) {
    if (!item) continue;
    result.push(item);
    if (item.includes('re-zero')) {
      result.push(item.replace(/re-zero/g, 'rezero'));
    }
    if (/-re(?=$|-)/.test(item)) {
      result.push(item.replace(/-re(?=$|-)/g, 're'));
    }
  }

  return Array.from(new Set(result));
}
