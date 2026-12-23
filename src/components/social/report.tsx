"use client";

import { Flag } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Dialog } from "@/components/ui/dialog";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { useAuth } from "@/stores/auth";
import { friendlyDbError } from "@/lib/social";

const REASONS = [
  ["spam", "Spam o publicidad"],
  ["harassment", "Acoso o intimidación"],
  ["spoilers", "Spoilers sin marcar"],
  ["hate", "Discurso de odio"],
  ["sexual", "Contenido sexual"],
  ["other", "Otro motivo"],
] as const;

/** Motivos del reporte de reproducción; el detalle va en `details`. */
export const PLAYBACK_REASONS = [
  ["other", "Problema de reproducción"],
] as const;

export type ReportTargetType =
  | "review"
  | "discussion"
  | "comment"
  | "profile"
  | "watch_party_message"
  | "playback";

type ReasonOption = readonly [string, string];

export function ReportButton({
  targetType,
  targetId,
  label = "Reportar",
  reasons = REASONS,
  title = "Reportar contenido",
  description = "Los reportes son privados. Abusar de ellos puede limitar tu cuenta.",
  context,
  floating = false,
}: {
  targetType: ReportTargetType;
  targetId: string;
  label?: string;
  reasons?: readonly ReasonOption[];
  title?: string;
  description?: string;
  /** Datos técnicos que se adjuntan al detalle (anime, episodio, servidor…). */
  context?: Record<string, string | number | boolean | null | undefined>;
  floating?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(reasons[0][0]);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const me = useAuth((s) => s.user?.id);
  if (!me) return null;
  const submit = async () => {
    const db = getSupabaseBrowser();
    if (!db) return;
    setBusy(true);
    const contextText = context
      ? Object.entries(context)
          .filter(([, value]) => value !== null && value !== undefined && value !== "")
          .map(([key, value]) => `${key}: ${value}`)
          .join("\n")
      : "";
    const payload = [details.trim(), contextText ? `--- contexto ---\n${contextText}` : ""]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 1000);
    const { error } = await db.from("reports").insert({ reporter_id: me, target_type: targetType, target_id: targetId, reason, details: payload });
    setBusy(false);
    if (error && !/duplicate/i.test(error.message)) toast.error(friendlyDbError(error));
    else {
      toast.success("Reporte enviado", { description: "Gracias. Los moderadores lo revisarán." });
      setOpen(false);
    }
  };
  return (
    <>
      {floating ? (
        <button
          type="button"
          aria-label={label}
          title={label}
          onClick={() => setOpen(true)}
          className="grid size-8 place-items-center rounded-full border border-line bg-surface/80 text-muted shadow-sm backdrop-blur transition-colors hover:border-accent hover:text-fg"
        >
          <Flag className="size-3.5" aria-hidden />
        </button>
      ) : (
        <button className="k-btn k-btn-ghost k-btn-sm !min-h-8 text-xs text-muted" onClick={() => setOpen(true)}>
          <Flag className="size-3.5" aria-hidden /> {label}
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen} title={title} description={description}>
        <form
          className="space-y-3 px-5 pb-5 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset className="space-y-1.5">
            <legend className="sr-only">Motivo</legend>
            {reasons.map(([v, l], index) => (
              <label key={`${v}-${index}`} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-[var(--k-radius-btn)] px-3 hover:bg-[var(--k-btn-ghost)]">
                <input type="radio" name="reason" value={v} checked={reason === v} onChange={() => setReason(v)} className="accent-[var(--k-primary)]" />
                <span className="text-sm">{l}</span>
              </label>
            ))}
          </fieldset>
          <textarea className="k-input text-sm" maxLength={1000} placeholder="Cuéntanos qué pasa (anime, episodio y qué ves)…" value={details} onChange={(e) => setDetails(e.target.value)} />
          {context && (
            <p className="text-[0.6875rem] text-muted/70">
              Se adjuntan datos técnicos (anime, episodio, servidor, audio, navegador) para poder reproducirlo.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="k-btn k-btn-ghost k-btn-sm" onClick={() => setOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="k-btn k-btn-primary k-btn-sm" disabled={busy}>
              {busy ? "Enviando…" : "Enviar reporte"}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}