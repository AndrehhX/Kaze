"use client";

import { useQuery } from "@tanstack/react-query";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { useAuth } from "@/stores/auth";
import { useNow } from "@/lib/hooks";
import { relativeTime } from "@/lib/utils";
import { Skeleton } from "@/components/ui/primitives";

type MyReport = {
  id: string;
  target_type: string;
  target_id: string;
  details: string;
  status: string;
  staff_reply: string | null;
  created_at: string;
};

const STATUS: Record<string, string> = {
  open: "Abierto",
  reviewing: "En revisión",
  actioned: "Resuelto",
  dismissed: "Descartado",
};

/** Reportes propios y la respuesta del staff (RLS: cada uno solo ve los suyos). */
export function MyReports() {
  const me = useAuth((s) => s.user?.id);
  const now = useNow();
  const { data, isLoading } = useQuery({
    queryKey: ["my-reports", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowser()!
        .from("reports")
        .select("id, target_type, target_id, details, status, staff_reply, created_at")
        .eq("reporter_id", me!)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return data as MyReport[];
    },
  });
  if (!me) return null;
  return (
    <section className="mt-8">
      <h2 className="k-label text-muted">Mis reportes</h2>
      {isLoading && <Skeleton className="mt-3 h-24" />}
      {data?.length === 0 && <p className="mt-2 text-sm text-muted">Aún no has enviado reportes.</p>}
      <ul className="mt-3 space-y-3">
        {data?.map((r) => (
          <li key={r.id} className="k-card p-4 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="k-chip !min-h-6 capitalize">{r.target_type.replace(/_/g, " ")}</span>
              <span>{STATUS[r.status] ?? r.status}</span>
              <span className="ml-auto">{now ? relativeTime(new Date(r.created_at).getTime(), now) : ""}</span>
            </div>
            {r.details && <p className="mt-2 whitespace-pre-line text-muted">{r.details.slice(0, 500)}</p>}
            {r.staff_reply && (
              <div className="mt-3 rounded-lg border border-primary/30 bg-primary/10 p-3">
                <p className="text-xs font-bold uppercase tracking-wide text-primary">Respuesta del staff</p>
                <p className="mt-1 whitespace-pre-line">{r.staff_reply}</p>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
