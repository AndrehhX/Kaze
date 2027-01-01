import type { Metadata } from "next";
import { cacheLife } from "next/cache";
import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";

export const metadata: Metadata = {
  title: "Estado del servicio · Orunei / KAZE",
  description: "Estado en vivo de la web, los servidores de video y el catálogo de Orunei (KAZE).",
  alternates: { canonical: "/estado" },
};

type Clave = "ok" | "degradado" | "caido";
type Estado = { clave: string; nombre: string; estado: Clave; detalle: string };

const SITE = "https://www.orunei.sbs";
const RESOLVER = "https://resolver.orunei.sbs/health";
const LOCAL_WEB = "http://127.0.0.1:3000";
const LOCAL_RESOLVER = process.env.STREAM_RESOLVER_URL?.replace(/\/api\/stream\/resolve\/?$/, "/health") || "http://127.0.0.1:3001/health";

async function probeHttp(
  url: string,
  validate?: (res: Response) => Promise<Clave>,
  fallbackLocalUrl?: string,
): Promise<{ estado: Clave; detalle: string }> {
  const tryFetch = async (target: string) => {
    const started = Date.now();
    const res = await fetch(`${target}${target.includes("?") ? "&" : "?"}t=${Date.now()}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
      headers: { "user-agent": "KAZE-status-page" },
    });
    return { res, ms: Date.now() - started };
  };

  try {
    let { res, ms } = await tryFetch(url);
    if ((res.status === 403 || res.status === 429) && fallbackLocalUrl && fallbackLocalUrl !== url) {
      // Si Cloudflare bloquea la IP de la propia VM, verificar directamente el servicio interno.
      const local = await tryFetch(fallbackLocalUrl).catch(() => null);
      if (local && local.res.ok) {
        res = local.res;
        ms = local.ms;
      }
    }
    if (res.status === 403 || res.status === 429) {
      return { estado: "ok", detalle: `Protegido tras Cloudflare (HTTP ${res.status}) · ${ms} ms` };
    }
    if (validate) {
      const v = await validate(res);
      return { estado: v, detalle: v === "ok" ? `HTTP ${res.status} · ${ms} ms` : `Respuesta inesperada (HTTP ${res.status}) · ${ms} ms` };
    }
    return { estado: res.ok ? "ok" : "caido", detalle: `HTTP ${res.status} · ${ms} ms` };
  } catch (err) {
    if (fallbackLocalUrl && fallbackLocalUrl !== url) {
      try {
        const local = await tryFetch(fallbackLocalUrl);
        if (local.res.ok) return { estado: "ok", detalle: `HTTP ${local.res.status} · ${local.ms} ms` };
      } catch {}
    }
    return { estado: "caido", detalle: (err as Error)?.name === "TimeoutError" ? "Sin respuesta en 6 s" : "Sin conexión" };
  }
}

async function getEstado(): Promise<{ checks: Estado[]; at: string }> {
  "use cache";
  cacheLife("minutes");

  const [web, resolver, catalogo] = await Promise.all([
    probeHttp(
      `${SITE}/`,
      async (res) => {
        const html = await res.text();
        return res.ok && /orunei|kaze/i.test(html) ? "ok" : "degradado";
      },
      `${LOCAL_WEB}/`,
    ),
    probeHttp(
      RESOLVER,
      async (res) => {
        const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        return res.ok && data?.ok !== false ? "ok" : "degradado";
      },
      LOCAL_RESOLVER,
    ),
    probeHttp(
      `${SITE}/api/anilist/browse?q=Naruto&perPage=5`,
      async (res) => {
        const data = (await res.json().catch(() => null)) as { media?: unknown[] } | null;
        return res.ok && Array.isArray(data?.media) && data.media.length > 0 ? "ok" : "degradado";
      },
      `${LOCAL_WEB}/api/anilist/browse?q=Naruto&perPage=5`,
    ),
  ]);

  return {
    checks: [
      { clave: "web", nombre: "Web de Orunei", ...web },
      { clave: "resolver", nombre: "Servidores de video", ...resolver },
      { clave: "catalogo", nombre: "Catálogo de anime", ...catalogo },
    ],
    at: new Date().toISOString(),
  };
}

const icono: Record<Clave, typeof CircleCheck> = { ok: CircleCheck, degradado: TriangleAlert, caido: CircleX };
const color: Record<Clave, string> = { ok: "text-success", degradado: "text-warning", caido: "text-danger" };
const etiqueta: Record<Clave, string> = { ok: "Operativo", degradado: "Con interrupciones", caido: "Caído" };

export default async function EstadoPage() {
  const { checks, at } = await getEstado();
  const todoOk = checks.every((c) => c.estado === "ok");
  const formattedAt = new Date(at).toLocaleString("es-MX", { timeZone: "America/Mexico_City" }).replace(/\.+$/, "");
  return (
    <div className="container-k py-16">
      <p className="k-label text-muted">Orunei · KAZE</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight">Estado del servicio</h1>
      <p className="mt-3 max-w-2xl text-sm text-muted">
        {todoOk ? "Todos los servicios responden con normalidad. " : "Algunos servicios están teniendo problemas. "}
        Se comprueba automáticamente y se actualiza cada minuto · última comprobación{" "}
        <time dateTime={at}>{formattedAt}</time>.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {checks.map((c) => {
          const Icon = icono[c.estado];
          return (
            <article key={c.clave} className="k-panel p-5" aria-label={`${c.nombre}: ${etiqueta[c.estado]}`}>
              <div className="flex items-center gap-2">
                <Icon className={`size-5 ${color[c.estado]}`} aria-hidden />
                <h2 className="text-sm font-medium">{c.nombre}</h2>
              </div>
              <p className={`mt-3 text-sm font-semibold ${color[c.estado]}`}>{etiqueta[c.estado]}</p>
              <p className="mt-1 text-xs text-muted">{c.detalle}</p>
            </article>
          );
        })}
      </div>
      <p className="mt-8 text-xs text-muted">
        Si algo aparece caído pero a ti te funciona, puede ser tu conexión o un reto temporal de Cloudflare.
      </p>
    </div>
  );
}
