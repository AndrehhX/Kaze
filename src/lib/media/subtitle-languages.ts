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

const PROVIDER_SUBTITLE_NAME_PATTERNS: Array<[RegExp, string]> = [
  [/spanish|espa[nñ]ol|castellano/, "es"],
  [/english|ingl[eé]s/, "en"],
  [/portuguese|portugu/, "pt"],
  [/french|fran[cç]/, "fr"],
  [/german|deutsch|alem/, "de"],
  [/italian|italiano/, "it"],
  [/russian|ruso/, "ru"],
  [/arabic|[aá]rabe/, "ar"],
  [/japanese|japon/, "ja"],
  [/korean|coreano/, "ko"],
  [/chinese|chino/, "zh"],
  [/hindi/, "hi"],
  [/turkish|turco/, "tr"],
  [/indonesian/, "id"],
  [/vietnamese/, "vi"],
  [/thai/, "th"],
  [/polish/, "pl"],
  [/dutch/, "nl"],
];

/** Normaliza etiquetas de subtítulos de proveedores externos a códigos de 2 letras. */
export function providerSubtitleLang(value: string): string {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return "und";
  const first = normalized.split(/[-_\s(]/)[0];
  if (/^[a-z]{2}$/.test(first)) return first;
  for (const [pattern, code] of PROVIDER_SUBTITLE_NAME_PATTERNS) {
    if (pattern.test(normalized)) return code;
  }
  return first.slice(0, 5) || "und";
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
