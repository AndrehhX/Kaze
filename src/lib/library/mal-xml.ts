import type { LibraryStatus } from "./types";

/** Entrada leída de la exportación XML de MyAnimeList (`<myanimelist><anime>…`). */
export type MalXmlEntry = {
  malId: number;
  title: string;
  status: LibraryStatus;
  progress: number;
  /** 0–100 (MAL puntúa 0–10). */
  score: number | null;
  notes: string;
  repeat: number;
  updatedAt: number; // ms
  startedAt: string | null;
  completedAt: string | null;
};

/** Códigos numéricos de estado del XML de MAL. */
const STATUS: Record<string, LibraryStatus> = {
  "1": "CURRENT",
  "2": "COMPLETED",
  "3": "PAUSED",
  "4": "DROPPED",
  "6": "PLANNING",
};

function text(node: Element, tag: string): string {
  return node.querySelector(tag)?.textContent?.trim() ?? "";
}

/** "2000-01-01" → ISO; MAL usa "0000-00-00" para las fechas vacías. */
function date(raw: string): string | null {
  if (!raw || raw.startsWith("0000")) return null;
  const [y, m, d] = raw.split("-").map((n) => Number.parseInt(n, 10));
  if (!y) return null;
  return `${y}-${String(m || 1).padStart(2, "0")}-${String(d || 1).padStart(2, "0")}`;
}

/**
 * Lee la exportación XML de MyAnimeList. Lanza un error si el XML no es válido;
 * las entradas sin id o con un estado desconocido se ignoran.
 */
export function parseMalXml(xml: string): MalXmlEntry[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("XML no válido");
  const out: MalXmlEntry[] = [];
  for (const node of Array.from(doc.querySelectorAll("anime"))) {
    const malId = Number.parseInt(text(node, "series_animedb_id"), 10);
    if (!Number.isInteger(malId) || malId <= 0) continue;
    let status = STATUS[text(node, "my_status")];
    if (!status) continue;
    if (status === "CURRENT" && text(node, "my_rewatching") === "1") status = "REPEATING";
    // my_score es el campo oficial; algunas herramientas exportan my_rated_score.
    const rawScore = Number.parseInt(text(node, "my_score") || text(node, "my_rated_score"), 10) || 0;
    const updated = Number.parseInt(text(node, "my_last_updated"), 10) || 0;
    out.push({
      malId,
      title: text(node, "series_title"),
      status,
      progress: Math.max(0, Number.parseInt(text(node, "my_watched_episodes"), 10) || 0),
      score: rawScore > 0 ? Math.min(100, rawScore * 10) : null,
      notes: text(node, "my_comments"),
      repeat: Math.max(0, Number.parseInt(text(node, "my_times_watched"), 10) || 0),
      updatedAt: updated > 0 ? updated * 1000 : Date.now(),
      startedAt: date(text(node, "my_start_date")),
      completedAt: date(text(node, "my_finish_date")),
    });
  }
  return out;
}
