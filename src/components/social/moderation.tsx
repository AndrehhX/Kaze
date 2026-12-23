"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, EyeOff, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { friendlyDbError } from "@/lib/social";
import { useAuth } from "@/stores/auth";
import { AuthGate } from "./gate";
import { EmptyState, ErrorPanel, Skeleton } from "@/components/ui/primitives";
import { cn, relativeTime } from "@/lib/utils";
import { useNow } from "@/lib/hooks";

type Report = {
  id: string;
  target_type: "review" | "discussion" | "comment" | "profile" | "watch_party_message" | "playback";
  target_id: string;
  reason: string;
  details: string;
  staff_reply: string | null;
  status: "open" | "reviewing" | "actioned" | "dismissed";
  created_at: string;
  reporter: { username: string } | null;
};

const TABLE: Partial<Record<Report["target_type"], string>> = { review: "reviews", discussion: "discussions", comment: "comments" };

export function useIsModerator() {
  const me = useAuth((s) => s.user?.id);
  return useQuery({
    queryKey: ["is-moderator", me],
    enabled: Boolean(me),
    staleTime: 10 * 60_000,
    queryFn: async () => {
      // RLS: a user can only see their own moderators row.
      const { data } = await getSupabaseBrowser()!.from("moderators").select("user_id").eq("user_id", me!).maybeSingle();
      return Boolean(data);
    },
  });
}

export function ModerationConsole() {
  return (
    <AuthGate feature="la moderación">
      <Gate />
    </AuthGate>
  );
}

function Gate() {
  const mod = useIsModerator();
  if (mod.isLoading) return <Skeleton className="mt-8 h-48" />;
  if (!mod.data)
    return <EmptyState className="mt-8" icon={<ShieldCheck className="size-6" />} jp="守" title="Solo para moderadores" body="El acceso de moderador lo concede un administrador (una fila en la tabla moderators)." />;
  return <Queue />;
}

function Target({ r }: { r: Report }) {
  const table = TABLE[r.target_type];
  const { data, isLoading } = useQuery({
    queryKey: ["mod-target", r.target_type, r.target_id],
    enabled: Boolean(table),
    queryFn: async () => {
      const cols = r.target_type === "review" ? "title, body, status, media_id" : r.target_type === "discussion" ? "title, body, status" : "body, status, target_type, target_id";
      const { data } = await getSupabaseBrowser()!.from(table!).select(cols).eq("id", r.target_id).maybeSingle();
      return data as { title?: string; body: string; status: string; media_id?: number; target_type?: string; target_id?: string } | null;
    },
  });
  if (r.target_type === "profile") return <p className="text-sm text-muted">Profile id {r.target_id}</p>;
  if (r.target_type === "watch_party_message") return <p className="text-sm text-muted">Watch-party message {r.target_id} (messages are visible to room members only)</p>;
  if (r.target_type === "playback") return <p className="text-sm text-muted">Reproducción {r.target_id.replace(":", " · EP ")}</p>;
  if (isLoading) return <Skeleton className="h-12" />;
  if (!data) return <p className="text-sm text-muted">El contenido ya no existe.</p>;
  const href = r.target_type === "discussion" ? `/community/discussions/${r.target_id}` : r.target_type === "review" ? `/community/reviews#${r.target_id}` : data.target_type === "discussion" ? `/community/discussions/${data.target_id}` : `/community/reviews#${data.target_id}`;
  return (
    <div className="rounded-[min(var(--k-radius-card),12px)] bg-[var(--k-btn-ghost)] p-3 text-sm">
      {data.title && <p className="font-semibold">{data.title}</p>}
      <p className="clamp-3 whitespace-pre-line break-words text-fg/85">{data.body}</p>
      <p className="mt-2 text-xs text-muted">
        Estado: <span className={cn(data.status !== "published" && "font-semibold text-danger")}>{data.status}</span> ·{" "}
        <Link href={href} className="underline">
          abrir en contexto
        </Link>
      </p>
    </div>
  );
}

function Queue() {
  const qc = useQueryClient();
  const now = useNow();
  const [filter, setFilter] = useState<"open" | "closed">("open");
  const reports = useQuery({
    queryKey: ["reports", filter],
    queryFn: async () => {
      const q = getSupabaseBrowser()!
        .from("reports")
        .select("id, target_type, target_id, reason, details, staff_reply, status, created_at, reporter:profiles!reports_reporter_id_fkey(username)")
        .order("created_at", { ascending: filter === "open" })
        .limit(100);
      const { data, error } = await (filter === "open" ? q.in("status", ["open", "reviewing"]) : q.in("status", ["actioned", "dismissed"]));
      if (error) throw error;
      return data as unknown as Report[];
    },
  });

  const act = useMutation({
    mutationFn: async ({ r, action }: { r: Report; action: "hide" | "restore" | "dismiss" }) => {
      const db = getSupabaseBrowser()!;
      const table = TABLE[r.target_type];
      if (action !== "dismiss" && table) {
        const { error } = await db.from(table).update({ status: action === "hide" ? "hidden" : "published" }).eq("id", r.target_id);
        if (error) throw error;
      }
      const { error } = await db.from("reports").update({ status: action === "dismiss" ? "dismissed" : "actioned" }).eq("id", r.id);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      toast.success(v.action === "hide" ? "Contenido oculto y reporte cerrado" : v.action === "restore" ? "Contenido restaurado" : "Reporte descartado");
      qc.invalidateQueries({ queryKey: ["reports"] });
      qc.invalidateQueries({ queryKey: ["mod-target"] });
      qc.invalidateQueries({ queryKey: ["reviews"] });
      qc.invalidateQueries({ queryKey: ["discussions"] });
    },
    onError: (e) => toast.error(friendlyDbError(e)),
  });

  const reply = useMutation({
    mutationFn: async ({ r, text }: { r: Report; text: string }) => {
      const { error } = await getSupabaseBrowser()!
        .from("reports")
        .update({ staff_reply: text, replied_at: new Date().toISOString() })
        .eq("id", r.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Respuesta enviada");
      qc.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (e) => toast.error(friendlyDbError(e)),
  });

  return (
    <div className="mt-8 max-w-4xl">
      <div className="mb-4 flex gap-1.5" role="group" aria-label="Estado del reporte">
        <button className="k-chip" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>Abiertos</button>
        <button className="k-chip" aria-pressed={filter === "closed"} onClick={() => setFilter("closed")}>Resueltos</button>
      </div>
      {reports.isLoading && <Skeleton className="h-48" />}
      {reports.error && <ErrorPanel message={(reports.error as Error).message} />}
      {reports.data?.length === 0 && <EmptyState jp="静" title={filter === "open" ? "No hay reportes abiertos" : "Aún no hay nada resuelto"} body="La cola está vacía." />}
      <ul className="space-y-4">
        {reports.data?.map((r) => (
          <li key={r.id} className="k-card p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="k-chip !min-h-6 capitalize">{r.target_type.replace(/_/g, " ")}</span>
              <span className="k-chip !min-h-6 border-danger/50 capitalize text-danger">{r.reason}</span>
              <span className="text-muted">
                by @{r.reporter?.username ?? "unknown"} · {now ? relativeTime(new Date(r.created_at).getTime(), now) : ""}
              </span>
              <span className="ml-auto font-semibold capitalize">{r.status}</span>
            </div>
            <Target r={r} />
            {r.details && <p className="mt-2 text-sm text-muted">“{r.details}”</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              {TABLE[r.target_type] && (
                <>
                  <button className="k-btn k-btn-sm bg-danger text-white" disabled={act.isPending} onClick={() => act.mutate({ r, action: "hide" })}>
                    <EyeOff className="size-4" aria-hidden /> Hide content
                  </button>
                  {filter === "closed" && (
                    <button className="k-btn k-btn-outline k-btn-sm" disabled={act.isPending} onClick={() => act.mutate({ r, action: "restore" })}>
                      <Check className="size-4" aria-hidden /> Restore
                    </button>
                  )}
                </>
              )}
              {filter === "open" && (
                <button className="k-btn k-btn-ghost k-btn-sm" disabled={act.isPending} onClick={() => act.mutate({ r, action: "dismiss" })}>
                  <X className="size-4" aria-hidden /> Dismiss
                </button>
              )}
            </div>
            {filter === "open" ? (
              <ReplyBox initial={r.staff_reply ?? ""} pending={reply.isPending} onSend={(text) => reply.mutate({ r, text })} />
            ) : (
              r.staff_reply && <p className="mt-3 text-sm text-muted">Respuesta: “{r.staff_reply}”</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReplyBox({ initial, pending, onSend }: { initial: string; pending: boolean; onSend: (text: string) => void }) {
  const [text, setText] = useState(initial);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <input
        className="k-input min-w-0 flex-1 text-sm"
        maxLength={1000}
        placeholder="Respuesta para el usuario (la verá en Mis reportes)..."
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="k-btn k-btn-primary k-btn-sm" disabled={pending || !text.trim()} onClick={() => onSend(text.trim())}>
        Responder
      </button>
    </div>
  );
}
