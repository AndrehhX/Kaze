import { NextResponse } from "next/server";
import { getSupabaseServer } from "@/lib/supabase/server";

export const config = {
  api: { bodyParser: { sizeLimit: "10mb" } },
};

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file") as File;
    if (!file) return NextResponse.json({ error: "No file" }, { status: 400 });

    const sb = await getSupabaseServer();
    if (!sb) return NextResponse.json({ error: "Supabase no disponible" }, { status: 500 });

    // Extensión basada en el tipo MIME
    const ext = file.type.startsWith("text/vtt") ? "vtt" : "vtt";
    const fileName = `${crypto.randomUUID()}.${ext}`;

    // Subimos a Supabase Storage bucket "subtitles"
    const { data, error } = await sb.storage
      .from("subtitles")
      .upload(fileName, file, {
        contentType: file.type,
        cacheControl: "3600",
      });

    if (error) throw error;

    // Devolvemos la URL pública
    const { data: urlData } = sb.storage.from("subtitles").getPublicUrl(fileName);

    return NextResponse.json({
      success: true,
      url: urlData.publicUrl,
      fileName,
    });
  } catch (err) {
    console.error("subtitle upload error:", err);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}