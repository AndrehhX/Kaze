"use client";

import { useState } from "react";
import { toast } from "sonner";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { useAuth } from "@/stores/auth";
import { UseCustomSubtitleUploader } from "./request-anime";

/** Diálogo para subir un subtítulo personalizado (SRT/VTT). */
export function SubtitleUploadDialog() {
  const me = useAuth((s) => s.user?.id);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  if (!me) return null;

  const submit = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const sb = getSupabaseBrowser();
      if (!sb) throw new Error("Supabase no disponible");

      const ext = file.type.startsWith("text/vtt") ? "vtt" : "vtt";
      const fileName = `${crypto.randomUUID()}.${ext}`;

      const { data, error } = await sb.storage.from("subtitles").upload(fileName, file, {
        contentType: file.type,
      });
      if (error) throw error;

      const { data: urlData } = sb.storage.from("subtitles").getPublicUrl(fileName);

      // Guardar la URL en el perfil del usuario
      const { error: upErr } = await sb
        .from("profiles")
        .update({ custom_subtitle_url: urlData.publicUrl })
        .eq("id", me);

      if (upErr) throw upErr;

      setUrl(urlData.publicUrl);
      toast.success("Subtítulo subido", {
        description: "Aparecerá en el reproductor como 'Personalizado'.",
      });
    } catch (err) {
      console.error("subtitle upload error:", err);
      toast.error("No se pudo subir el subtítulo", {
        description: (err as Error).message,
      });
    } finally {
      setBusy(false);
      setFile(null);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Sube un archivo de subtítulos SRT o VTT para verlos en el reproductor.
      </p>

      <input
        type="file"
        accept=".srt,.vtt"
        className="k-input w-full mb-3"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        disabled={busy}
        aria-label="Seleccionar archivo de subtítulos"
      />

      {busy && <p className="text-xs text-muted">Subiendo…</p>}

      {url && (
        <div className="mt-3 p-3 bg-surface/50 rounded border border-line/50">
          <h4 className="font-semibold mb-2">URL guardada</h4>
          <p className="text-muted/60 mb-2 small">
            El subtítulo se ha guardado en tu perfil y estará disponible la próxima vez que reproduzcas un episodio.
          </p>
          <a href={url} className="text-primary hover:underline" target="_blank" rel="noopener">
            Ver URL del subtítulo
          </a>
          <button
            className="k-btn k-btn-ghost k-btn-sm mt-2"
            onClick={() => navigator.clipboard && navigator.clipboard.writeText(url)}
          >
            Copiar URL
          </button>
        </div>
      )}

      <input
        type="file"
        accept=".srt,.vtt"
        className="k-input w-full mb-3"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        disabled={busy}
        aria-label="Seleccionar archivo de subtítulos"
      />
      <button
        onClick={() => setFile((f) => (f ? null : null))}
        className="k-btn k-btn-primary w-full mt-2"
        disabled={busy}
      >
        {busy ? "Enviando…" : "Subir subtítulo"}
      </button>
    </div>
  );
}