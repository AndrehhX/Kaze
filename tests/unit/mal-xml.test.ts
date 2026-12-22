import { describe, expect, it } from "vitest";
import { parseMalXml } from "@/lib/library/mal-xml";

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<myanimelist>
  <myinfo><user_id>1</user_id><user_name>kaze</user_name></myinfo>
  <anime>
    <series_animedb_id>21</series_animedb_id>
    <series_title><![CDATA[One Piece]]></series_title>
    <series_episodes>1000</series_episodes>
    <my_watched_episodes>120</my_watched_episodes>
    <my_start_date>2000-01-01</my_start_date>
    <my_finish_date>0000-00-00</my_finish_date>
    <my_score>8</my_score>
    <my_status>1</my_status>
    <my_comments><![CDATA[Va bien]]></my_comments>
    <my_times_watched>0</my_times_watched>
    <my_last_updated>1700000000</my_last_updated>
  </anime>
  <anime>
    <series_animedb_id>5114</series_animedb_id>
    <series_title><![CDATA[Fullmetal Alchemist: Brotherhood]]></series_title>
    <my_watched_episodes>64</my_watched_episodes>
    <my_score>10</my_score>
    <my_status>2</my_status>
    <my_times_watched>2</my_times_watched>
    <my_last_updated>1700000100</my_last_updated>
  </anime>
  <anime>
    <series_animedb_id>999</series_animedb_id>
    <my_status>0</my_status>
  </anime>
</myanimelist>`;

describe("import de XML de MyAnimeList", () => {
  it("lee estados, progreso, nota, fechas y comentarios", () => {
    const entries = parseMalXml(xml);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      malId: 21,
      title: "One Piece",
      status: "CURRENT",
      progress: 120,
      score: 80, // MAL 8 → KAZE 0–100
      notes: "Va bien",
      startedAt: "2000-01-01",
      completedAt: null, // 0000-00-00 es "sin fecha"
      updatedAt: 1700000000 * 1000,
    });
    expect(entries[1]).toMatchObject({ malId: 5114, status: "COMPLETED", progress: 64, score: 100, repeat: 2 });
  });

  it("ignora entradas con estado desconocido y XML sin animes", () => {
    expect(parseMalXml(xml).map((e) => e.malId)).not.toContain(999);
    expect(parseMalXml("<myanimelist><myinfo /></myanimelist>")).toEqual([]);
  });

  it("rechaza XML mal formado", () => {
    expect(() => parseMalXml("<myanimelist><anime></myanimelist>")).toThrow();
  });
});
