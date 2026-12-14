import type { ResolvedStream } from "./providers/stream/types";
import type { ServerOption } from "./types";

function qualityScore(quality?: string | null): number {
  const match = /(\d{3,4})\s*p/i.exec(quality ?? "");
  return match ? Number(match[1]) : 0;
}

function qualityLabel(stream: ResolvedStream): string | null {
  const score = qualityScore(`${stream.quality ?? ""} ${stream.serverName ?? ""}`);
  if (score >= 1080) return "1080p";
  if (score >= 720) return "720p";
  if (score > 0) return `${score}p`;
  return null;
}

/** Solo devuelve fuentes existentes con resolución informada por el proveedor. */
export function buildServerOptions(
  serverA: "fast" | "clean",
  a: ResolvedStream | null,
  serverB: "fast" | "clean",
  b: ResolvedStream | null,
  activeServer?: "fast" | "clean",
): ServerOption[] {
  const options: ServerOption[] = [];
  for (const [id, stream] of [[serverA, a], [serverB, b]] as const) {
    if (!stream?.asset?.src || options.some((option) => option.id === id)) continue;
    const name = qualityLabel(stream);
    // No inferimos resolución por el contenedor: un MP4 también puede ser 480p.
    if (!name) continue;
    const isHls = stream.asset.kind === "hls";
    options.push({
      id,
      name,
      badge: isHls ? "HLS" : "MP4 Directo",
      description: isHls ? "Streaming por segmentos" : "Directo desde el CDN, sin proxy",
    });
  }
  options.sort((x, y) => {
    const resolutionOrder = qualityScore(y.name) - qualityScore(x.name);
    if (resolutionOrder) return resolutionOrder;
    const activeOrder = Number(y.id === activeServer) - Number(x.id === activeServer);
    if (activeOrder) return activeOrder;
    const formatRank = (option: ServerOption) => option.badge === "MP4 Directo" ? 0 : 1;
    return formatRank(x) - formatRank(y);
  });

  // El selector representa calidades, no fuentes duplicadas: a igual resolución
  // conserva la fuente activa; por defecto prefiere MP4 directo.
  return options.filter((option, index, all) => all.findIndex((candidate) => candidate.name === option.name) === index);
}
