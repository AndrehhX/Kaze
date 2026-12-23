"use client";

import { useState } from "react";
import { toast } from "sonner";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { useAuth } from "@/stores/auth";
import { friendlyDbError } from "@/lib/social";

/** Pide un anime que no está en el catálogo; queda en la cola que ve el staff. */
export function RequestAnime() {
  const me = useAuth((s) => s.user?.id);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!me) return null;

  const submit = async () => {
    const clean = title.trim();
    if (!clean) return;
    const db = getSupabaseBrowser();
    if (!db) return;
    setBusy(true);
    const { error } = await db.from("anime_requests").insert({ user_id: me, title: clean.slice(0, 200), note: note.trim().slice(0, 1000) });
    setBusy(false);
    if (error) return toast.error(friendlyDbError(error));
    toast.success("Pedido enviado", { description: "Lo revisaremos para añadirlo al catálogo." });
    setTitle("");
    setNote("");
  };

  return (
    <section className="mt-8">
      <h2 className="k-label text-muted">Pedir un anime</h2>
      <p className="mt-1 text-sm text-muted">¿No está el anime que buscas? Dínoslo y lo revisamos.</p>
      <form
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input className="k-input text-sm" maxLength={200} placeholder="Título del anime" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="k-input text-sm" maxLength={1000} placeholder="Nota (temporada, dónde lo viste, idioma…) — opcional" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="submit" className="k-btn k-btn-primary k-btn-sm" disabled={busy || !title.trim()}>
          {busy ? "Enviando…" : "Pedir anime"}
        </button>
      </form>
    </section>
  );
}
