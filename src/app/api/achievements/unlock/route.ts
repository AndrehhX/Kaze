import { z } from "zod";
import { json, limitOrNull } from "@/lib/api-response";
import { siteUrl } from "@/lib/env";
import { getSupabaseAdmin, getRequestUser } from "@/lib/supabase/server";
import { sendPushToUsers } from "@/lib/push/send";

/**
 * Registra y avisa de logros recién desbloqueados.
 * El cliente calcula los logros con datos reales y primero guarda user_achievements;
 * aquí se comprueba que estén guardados, se crea la notificación (una sola vez por logro)
 * y se manda el aviso push con la chibi de KAZE.
 */

const CHIBI = "/logros/chibi-feliz.png";

const bodySchema = z.object({
  ids: z.array(z.string().regex(/^[a-z0-9-]{2,40}$/)).min(1).max(20),
});

export async function POST(req: Request) {
  const limited = limitOrNull(req, "achievements-unlock", 30, 60_000);
  if (limited) return limited;

  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json({ error: "Petición no válida" }, { status: 400 });

  const { supabase, user } = await getRequestUser();
  if (!user || !supabase) return json({ error: "Sin sesión" }, { status: 401 });

  const db = getSupabaseAdmin() ?? supabase;
  if (!db) return json({ error: "Base de datos no disponible" }, { status: 503 });

  const ids = [...new Set(body.data.ids)];

  // Solo logros definidos y realmente guardados para este usuario.
  const [{ data: definitions }, { data: earnedRows }] = await Promise.all([
    db.from("achievements").select("id, name, description, icon").in("id", ids),
    db.from("user_achievements").select("achievement_id").eq("user_id", user.id).in("achievement_id", ids),
  ]);
  const earned = new Set((earnedRows ?? []).map((r) => (r as { achievement_id: string }).achievement_id));
  const unlocked = ((definitions ?? []) as { id: string; name: string; description: string; icon: string }[]).filter((a) => earned.has(a.id));
  if (!unlocked.length) return json({ ok: true, notified: [], pushed: 0 });

  // Evitar avisos duplicados si el cliente reintenta.
  const unlockedIds = unlocked.map((a) => a.id);
  const { data: existing } = await db
    .from("notifications")
    .select("payload->>id")
    .eq("user_id", user.id)
    .eq("kind", "achievement")
    .in("payload->>id", unlockedIds);
  const seen = new Set((existing ?? []).map((r) => (r as { id?: string }).id).filter((x): x is string => Boolean(x)));
  const fresh = unlocked.filter((a) => !seen.has(a.id));
  if (!fresh.length) return json({ ok: true, notified: [], pushed: 0 });

  const { data: profile } = await db.from("profiles").select("username").eq("id", user.id).maybeSingle();
  const username = (profile as { username?: string } | null)?.username ?? "";
  const href = username ? `/profile/${username}` : "/profile";

  const rows = fresh.map((a) => ({
    user_id: user.id,
    kind: "achievement",
    payload: {
      id: a.id,
      name: a.name,
      description: a.description,
      icon: a.icon,
      image: CHIBI,
      username,
    },
  }));

  const { error: insErr } = await db.from("notifications").insert(rows);
  if (insErr) {
    console.error("[kaze] achievement notification insert failed", insErr.message);
    return json({ error: "No se pudo guardar la notificación" }, { status: 500 });
  }

  let base = "";
  try {
    base = new URL(siteUrl).origin;
  } catch {
    base = "";
  }
  const chibiUrl = `${base}${CHIBI}`;
  const first = fresh[0];
  const message =
    fresh.length === 1
      ? { title: "¡Logro desbloqueado!", body: `${first.name}: ${first.description}` }
      : {
          title: `¡${fresh.length} logros desbloqueados!`,
          body: fresh.map((a) => a.name).slice(0, 4).join(" · "),
        };

  const pushed = await sendPushToUsers(
    new Map([
      [
        user.id,
        {
          ...message,
          url: href,
          icon: chibiUrl,
          image: chibiUrl,
          tag: fresh.length === 1 ? `logro-${first.id}` : "logros",
        },
      ],
    ]),
  ).catch((e: Error) => {
    console.warn("[kaze] achievement push failed", e.message);
    return 0;
  });

  return json({ ok: true, notified: fresh.map((a) => a.id), pushed });
}
