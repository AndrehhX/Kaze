import type { MediaAsset, ServerOption } from '../../types';

export interface StreamResolutionOptions {
  anilistId: number;
  malId?: number | null;
  title: string;
  titleRomaji?: string;
  format?: string | null;
  episodeNumber: number;
  /** Earlier episodes in the same season that the provider catalogs in one continuous list. */
  sourceEpisodeOffset?: number;
  preferredAudio?: 'latino' | 'castellano' | 'ingles' | 'sub';
  preferredServer?: 'fast' | 'clean';
  codecPreference?: 'av1' | 'h264';
  /** Asset IDs que ya fallaron en transporte y no deben repetirse en la cascada. */
  excludeAssetIds?: string[];
}

export interface ResolvedStream {
  asset: MediaAsset;
  serverName: string;
  audioLanguage: 'es-419' | 'es-ES' | 'ja' | 'en';
  quality: string;
  /** `quality` sale del manifiesto real, no es una estimación del proveedor. */
  qualityVerified?: boolean;
  serverType?: 'fast' | 'clean';
  availableServers?: ServerOption[];
}

export interface SeasonInfo {
  season: number;
  part: number;
  isMovieOrOva: boolean;
}
