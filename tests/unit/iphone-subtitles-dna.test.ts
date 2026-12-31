import { describe, expect, it } from "vitest";
import { activeCues, parseVttCues } from "@/components/player/captions";
import { computeDna, formatLabel } from "@/lib/dna";
import { rankSeeds } from "@/lib/recommend";
import type { LibraryEntry } from "@/lib/library/types";

function entry(id: number, overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    mediaId: id,
    status: "COMPLETED",
    progress: 12,
    score: 80,
    notes: "",
    favorite: false,
    startedAt: null,
    completedAt: null,
    repeat: 0,
    createdAt: 1000,
    updatedAt: 1000 + id,
    media: {
      title: `Anime ${id}`,
      titleNative: null,
      cover: null,
      banner: null,
      color: null,
      episodes: 12,
      format: "TV",
      year: 2024,
      genres: ["Action"],
      averageScore: 80,
      studio: "MAPPA",
      duration: 24,
    },
    ...overrides,
  };
}

describe("Subtítulos VTT en JS (iPhone Safari/PWA) y mejoras ADN/recomendados", () => {
  it("parseVttCues extrae tiempos HH:MM:SS.mmm y MM:SS.mmm, limpia etiquetas e ignora NOTE/STYLE", () => {
    const vtt = `WEBVTT

NOTE comentario ignorado

STYLE
::cue { color: white; }

1
00:01.200 --> 00:03.500 align:middle position:50%
<i>Hola</i> mundo

00:01:05,000 --> 00:01:08,500
Segunda <c.yellow>línea</c>
y salto &amp; prueba
`;
    const cues = parseVttCues(vtt);
    expect(cues).toEqual([
      { start: 1.2, end: 3.5, text: "Hola mundo" },
      { start: 65, end: 68.5, text: "Segunda línea\ny salto & prueba" },
    ]);
    expect(activeCues(cues, 2, 0).map((c) => c.text)).toEqual(["Hola mundo"]);
    expect(activeCues(cues, 66, 0).map((c) => c.text)).toEqual(["Segunda línea\ny salto & prueba"]);
  });

  it("ADN usa días de semana en español y formatLabel traduce formatos", () => {
    const dna = computeDna([entry(1, { updatedAt: new Date("2026-01-05T12:00:00Z").getTime() })]);
    expect(dna.weekdays.map((w) => w.day)).toEqual(["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]);
    expect(formatLabel("MOVIE")).toBe("Película");
    expect(formatLabel("TV")).toBe("Serie TV");
    expect(formatLabel("SPECIAL")).toBe("Especial");
  });

  it("rankSeeds prioriza favoritos incluso si aún no tienen nota", () => {
    const favNoScore = entry(10, { favorite: true, score: null });
    const scored = entry(11, { favorite: false, score: 85 });
    expect(rankSeeds([scored, favNoScore])[0].mediaId).toBe(10);
  });
});
