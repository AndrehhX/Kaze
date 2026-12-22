import { connection, NextResponse, type NextRequest } from "next/server";
import { isAuthorizedCdnUrl, normalizeSubtitleToVtt } from "@/lib/media/stream-policy";

/**
 * Descarga un subtítulo de un CDN permitido y lo devuelve como WebVTT.
 * El <track> del reproductor apunta aquí porque los .srt/.ass no se pueden
 * cargar tal cual en el navegador.
 */
export async function GET(req: NextRequest) {
  await connection();
  const target = req.nextUrl.searchParams.get("url") ?? "";
  if (!isAuthorizedCdnUrl(target)) {
    return new NextResponse("Destino no autorizado", { status: 403 });
  }
  try {
    const res = await fetch(target, {
      headers: { Accept: "text/plain,text/vtt,*/*" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return new NextResponse("Subtítulo no disponible", { status: 502 });
    const raw = await res.text();
    const vtt = normalizeSubtitleToVtt(raw, target);
    return new NextResponse(vtt, {
      headers: {
        "Content-Type": "text/vtt; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return new NextResponse("Subtítulo no disponible", { status: 504 });
  }
}
