"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ExternalLink, Unlink } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/dialog";

type DiscordStatus = {
  configured: boolean;
  account: { external_username: string; external_avatar_url: string | null; connected_at: string } | null;
};

/** Vinculación de Discord por OAuth (misma tabla de cuentas conectadas que AniList). */
export function DiscordIntegration() {
  const sp = useSearchParams();
  const qc = useQueryClient();
  const [disconnect, setDisconnect] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["discord-status"],
    queryFn: () => fetch("/api/integrations/discord/status").then((r) => r.json() as Promise<DiscordStatus>),
  });

  useEffect(() => {
    const result = sp.get("discord");
    if (!result) return;
    const msg: Record<string, [string, "success" | "error"]> = {
      connected: ["Discord vinculado", "success"],
      state: ["La solicitud de conexión caducó o fue alterada. Inténtalo de nuevo.", "error"],
      session: ["Tu sesión cambió durante la conexión. Inténtalo de nuevo.", "error"],
      exchange: ["Discord no aceptó la autorización. Inténtalo de nuevo.", "error"],
      "in-use": ["Esa cuenta de Discord ya está vinculada a otra cuenta de KAZE.", "error"],
      save: ["No se pudo guardar la conexión.", "error"],
      unconfigured: ["Discord no está configurado en este entorno.", "error"],
    };
    const [text, kind] = msg[result] ?? ["Resultado desconocido", "error"];
    if (kind === "success") toast.success(text);
    else toast.error(text);
    window.history.replaceState(null, "", "/settings/integrations");
  }, [sp]);

  if (isLoading) {
    return (
      <section className="k-card mb-6 p-5 sm:p-6">
        <div className="k-skeleton h-24" />
      </section>
    );
  }

  const acct = data?.account;
  return (
    <section className="k-card mb-6 p-5 sm:p-6">
      <h2 className="font-display text-lg">Discord</h2>
      <p className="mt-1 text-sm text-muted">
        Vincula tu cuenta de Discord a KAZE. Es independiente de tu cuenta de KAZE y puedes desvincularla cuando quieras.
      </p>
      <div className="mt-5">
        {!data?.configured ? (
          <p className="text-sm text-muted">
            Discord OAuth no está configurado en este despliegue. Crea una aplicación en{" "}
            <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" className="underline">
              discord.com/developers/applications
            </a>{" "}
            y define <code className="font-mono text-xs">NEXT_PUBLIC_DISCORD_CLIENT_ID</code> y{" "}
            <code className="font-mono text-xs">DISCORD_CLIENT_SECRET</code>.
          </p>
        ) : acct ? (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              {acct.external_avatar_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={acct.external_avatar_url} alt="" className="size-12 rounded-full object-cover" />
              )}
              <div>
                <p className="font-semibold">Conectado como {acct.external_username}</p>
                <p className="text-xs text-muted">
                  Vinculado el {new Date(acct.connected_at).toLocaleDateString("es")}
                </p>
              </div>
            </div>
            <button className="k-btn k-btn-ghost k-btn-sm" onClick={() => setDisconnect(true)}>
              <Unlink className="size-4" aria-hidden /> Desvincular
            </button>
          </div>
        ) : (
          <a href="/api/integrations/discord/start" className="k-btn k-btn-primary">
            Vincular Discord <ExternalLink className="size-4" aria-hidden />
          </a>
        )}
        <p className="mt-4 text-xs text-muted">
          Mostrar «viendo X» en tu perfil de Discord necesita la Activity de KAZE dentro de Discord: Discord no permite que una web cambie tu presencia solo con OAuth.
        </p>
      </div>

      <ConfirmDialog
        open={disconnect}
        onOpenChange={setDisconnect}
        title="¿Desvincular Discord?"
        body="KAZE borra la cuenta de Discord guardada. No guardamos ningún token de Discord."
        confirmLabel="Desvincular"
        destructive
        onConfirm={async () => {
          const res = await fetch("/api/integrations/discord/disconnect", { method: "POST" });
          setDisconnect(false);
          if (!res.ok) return toast.error("No se pudo desvincular");
          toast("Discord desvinculado");
          qc.invalidateQueries({ queryKey: ["discord-status"] });
        }}
      />
    </section>
  );
}
