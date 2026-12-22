/** Nombres y códigos de idioma compartidos por el servidor de subtítulos y la UI. */
export const SUBTITLE_LANG_NAMES: Record<string, string> = {
  es: "Español",
  en: "English",
  pt: "Português",
  fr: "Français",
  de: "Deutsch",
  it: "Italiano",
  ja: "日本語",
};

/** Código de 2 letras (ISO 639-1) a partir de lo que devuelve el manifiesto o el usuario. */
export function normalizeSubtitleLang(value: string | null | undefined): string {
  return String(value ?? "")
    .toLowerCase()
    .split(/[-_]/)[0]
    .trim();
}

export function subtitleLangLabel(value: string): string {
  return SUBTITLE_LANG_NAMES[value] ?? value.toUpperCase();
}

/** ISO 639-2 (el que usa OpenSubtitles) para cada código de 2 letras. */
export const SUBTITLE_LANG_ISO3: Record<string, string> = {
  es: "spa",
  en: "eng",
  pt: "por",
  fr: "fre",
  de: "ger",
  it: "ita",
  ja: "jpn",
};
