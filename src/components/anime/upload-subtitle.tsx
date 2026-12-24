"use client";

import { useState } from "react";
import { toast } from "sonner";
import { getSupabaseBrowser } from "@/lib/supabase/client";

/** Sube un archivo de subtítulos (SRT/VTT) a Supabase Storage y devuelve la URL. */
export async function uploadSubtitleFile(file: File): Promise<string | null> {
  const sb = getSupabaseBrowser();
  if (!sb) return null;

  const ext = file.type.startsWith("text/vtt") ? "vtt" : "vtt";
  const fileName = `${crypto.randomUUID()}.${ext}`;

  const { data, error } = await sb.storage
    .from("subtitles")
    .upload(fileName, file, {
      contentType: file.type,
    });

  if (error) throw error;

  const { data: urlData } = sb.storage.from("subtitles").getPublicUrl(fileName);
  return urlData.publicUrl;
}

/** Componente para subir un subtítulo personalizado y obtener su URL. */
export function UseUploadSubtitle() {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent, file: File) => {
    e.preventDefault();
    setBusy(true);
    try {
      const publicUrl = await uploadSubtitleFile(file);
      setUrl(publicUrl);
      toast.success("Subtítulo subido", {
        description: "Ya está disponible en el reproductor.",
      });
    } catch (err) {
      toast.error("No se pudo subir el subtítulo", {
        description: (err as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  return { busy, url, handleSubmit };
}