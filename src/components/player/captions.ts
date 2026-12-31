/** Pure helpers for the custom caption renderer (testable without a DOM). */

export type Cue = { start: number; end: number; text: string };

/** Cues visible at `time` when captions are delayed by `delay` seconds (positive = later). */
export function activeCues(cues: Cue[], time: number, delay: number): Cue[] {
  const t = time - delay;
  return cues.filter((c) => c.start <= t && t < c.end);
}

export function cueText(raw: string): string {
  // Strip WebVTT voice/class tags (<v Name>, <c.yellow>, <i>) — rendered as plain text.
  return raw.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
}

function parseVttTimestamp(token: string): number {
  const clean = token.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 2) {
    const [m, s] = parts;
    return Number(m) * 60 + Number(s);
  }
  if (parts.length === 3) {
    const [h, m, s] = parts;
    return Number(h) * 3600 + Number(m) * 60 + Number(s);
  }
  return NaN;
}

/**
 * Parsea WebVTT en JS directamente: evita que iOS Safari / PWA deje `track.cues` vacío
 * cuando `<track>` está en `mode="hidden"` o bajo URL cross-origin.
 */
export function parseVttCues(vtt: string): Cue[] {
  if (!vtt) return [];
  const blocks = vtt.replace(/\uFEFF/g, "").replace(/\r\n?/g, "\n").split(/\n{2,}/);
  const cues: Cue[] = [];
  for (const rawBlock of blocks) {
    const lines = rawBlock.split("\n").map((l) => l.trimEnd());
    if (!lines.length) continue;
    const head = lines[0].trim();
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)\b/i.test(head)) continue;
    const arrowIdx = lines.findIndex((l) => l.includes("-->"));
    if (arrowIdx < 0) continue;
    const [startRaw, rest] = lines[arrowIdx].split("-->");
    const endRaw = rest?.trim().split(/\s+/)[0] ?? "";
    const start = parseVttTimestamp(startRaw);
    const end = parseVttTimestamp(endRaw);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const text = cueText(lines.slice(arrowIdx + 1).join("\n").trim());
    if (text) cues.push({ start, end, text });
  }
  return cues;
}

export const CAPTION_SIZES = { s: "clamp(0.85rem, 1.6vw, 1.1rem)", m: "clamp(1rem, 2.1vw, 1.5rem)", l: "clamp(1.2rem, 2.8vw, 2rem)", xl: "clamp(1.5rem, 3.6vw, 2.6rem)" } as const;
export const CAPTION_COLORS = { white: "#ffffff", yellow: "#ffe45c", cyan: "#7ff6ff" } as const;
