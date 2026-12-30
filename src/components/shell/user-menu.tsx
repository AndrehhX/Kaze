"use client";

import * as DM from "@radix-ui/react-dropdown-menu";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Link2, LogIn, LogOut, Paintbrush, Settings, UserRound } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/stores/auth";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { useGuestProfile } from "@/lib/profile/guest";
import { cn } from "@/lib/utils";

const item = "flex min-h-10 items-center gap-2.5 rounded-[min(var(--k-radius-btn),10px)] px-3 text-sm outline-none cursor-pointer data-[highlighted]:bg-[var(--k-btn-ghost)]";

const FREE_FRAMES = new Set(["cosmic-fire", "cyber-neon", "sakura", "golden-aura", "abyssal-vortex"]);

export function Avatar({
  src,
  name,
  size = 32,
  frame,
  className,
}: {
  src: string | null | undefined;
  name: string;
  size?: number;
  frame?: string | null;
  className?: string;
}) {
  const activeFrame =
    frame && (FREE_FRAMES.has(frame) || /^kz-[a-z]+$/.test(frame)) ? `k-avatar-ring k-frame-${frame}` : "";
  const ringWidth = size <= 36 ? 2 : size <= 72 ? 3 : 4;
  const isVideo = Boolean(src && /\.(mp4|webm|mov)(\?|#|$)/i.test(src));

  return (
    <span
      className={cn("relative inline-grid place-items-center rounded-full shrink-0", activeFrame, className)}
      style={activeFrame ? ({ ["--k-ring-w" as string]: `${ringWidth}px` } as React.CSSProperties) : undefined}
    >
      <span
        className={cn(
          "relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-surface-high",
          activeFrame ? "ring-1 ring-bg/80" : "ring-1 ring-white/10",
        )}
        style={{ width: size, height: size }}
      >
        {src ? (
          isVideo ? (
            <video src={src} autoPlay loop muted playsInline className="size-full object-cover object-center" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt=""
              width={size}
              height={size}
              className="size-full object-cover object-center"
              referrerPolicy="no-referrer"
            />
          )
        ) : (
          <span
            className="grid size-full place-items-center bg-gradient-to-br from-primary to-accent font-bold text-white"
            style={{ fontSize: Math.max(11, Math.round(size * 0.42)) }}
            aria-hidden
          >
            {(name || "U").slice(0, 1).toUpperCase()}
          </span>
        )}
      </span>
    </span>
  );
}

export async function signOut() {
  const db = getSupabaseBrowser();
  if (!db) return;
  const { error } = await db.auth.signOut();
  if (error) toast.error("Error al cerrar sesión", { description: error.message });
  else toast("Sesión cerrada");
}

export function UserMenu() {
  const { status, profile, user } = useAuth();
  const [guestProfile] = useGuestProfile();
  const router = useRouter();

  if (status === "loading") return <span className="k-skeleton size-8 !rounded-full" aria-hidden />;

  if (status !== "signed-in") {
    const guestName = guestProfile.display_name || "Invitado";
    return (
      <div className="flex items-center gap-2">
        <DM.Root modal={false}>
          <DM.Trigger asChild>
            <button
              type="button"
              className="rounded-full transition-transform hover:scale-105 active:scale-95"
              aria-label={`Menú de ${guestName}`}
            >
              <Avatar src={guestProfile.avatar_url} name={guestName} size={32} frame={guestProfile.avatar_frame} />
            </button>
          </DM.Trigger>
          <DM.Portal>
            <DM.Content align="end" sideOffset={10} className="k-panel z-[90] min-w-60 !bg-surface p-1.5 shadow-xl">
              <div className="px-3 pb-2 pt-2">
                <p className="truncate text-sm font-semibold">{guestName}</p>
                <p className="truncate text-xs text-muted">Perfil en este dispositivo</p>
              </div>
              <DM.Separator className="my-1 h-px bg-line" />
              <DM.Item asChild className={item}>
                <Link href="/profile" prefetch={false} className="flex w-full items-center gap-2.5">
                  <UserRound className="size-4 text-primary" /> Tu universo (Perfil)
                </Link>
              </DM.Item>
              <DM.Item asChild className={item}>
                <Link href="/settings/profile" prefetch={false} className="flex w-full items-center gap-2.5">
                  <Paintbrush className="size-4 text-accent" /> Personalizar perfil
                </Link>
              </DM.Item>
              <DM.Item asChild className={item}>
                <Link href="/settings" prefetch={false} className="flex w-full items-center gap-2.5">
                  <Settings className="size-4" /> Configuración
                </Link>
              </DM.Item>
              <DM.Separator className="my-1 h-px bg-line" />
              <DM.Item asChild className={item}>
                <Link href="/login" prefetch={false} className="flex w-full items-center gap-2.5">
                  <LogIn className="size-4" /> Iniciar sesión
                </Link>
              </DM.Item>
            </DM.Content>
          </DM.Portal>
        </DM.Root>
        <Link href="/login" className="k-btn k-btn-primary k-btn-sm" aria-label="Iniciar sesión">
          <LogIn className="size-4" aria-hidden /> <span className="max-sm:hidden">Iniciar sesión</span>
        </Link>
      </div>
    );
  }

  const name = profile?.display_name || profile?.username || user?.email || "Usuario";
  const username = profile?.username || "user";

  return (
    <DM.Root modal={false}>
      <DM.Trigger asChild>
        <button
          type="button"
          className="rounded-full transition-transform hover:scale-105 active:scale-95"
          aria-label={`Menú de cuenta de ${name}`}
        >
          <Avatar src={profile?.avatar_url} name={name} size={32} frame={profile?.avatar_frame} />
        </button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={10} className="k-panel z-[90] min-w-60 !bg-surface p-1.5 shadow-xl">
          <div className="px-3 pb-2 pt-2">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-xs text-muted">@{username}</p>
          </div>
          <DM.Separator className="my-1 h-px bg-line" />
          <DM.Item asChild className={item}>
            <Link href={`/profile/${encodeURIComponent(username)}`} prefetch={false} className="flex w-full items-center gap-2.5">
              <UserRound className="size-4 text-primary" /> Tu universo (Perfil)
            </Link>
          </DM.Item>
          <DM.Item asChild className={item}>
            <Link href="/settings/profile" prefetch={false} className="flex w-full items-center gap-2.5">
              <Paintbrush className="size-4 text-accent" /> Personalizar perfil
            </Link>
          </DM.Item>
          <DM.Item asChild className={item}>
            <Link href="/settings" prefetch={false} className="flex w-full items-center gap-2.5">
              <Settings className="size-4" /> Configuración
            </Link>
          </DM.Item>
          <DM.Item asChild className={item}>
            <Link href="/settings/integrations" prefetch={false} className="flex w-full items-center gap-2.5">
              <Link2 className="size-4" /> Cuentas conectadas
            </Link>
          </DM.Item>
          <DM.Separator className="my-1 h-px bg-line" />
          <DM.Item className={item} onSelect={() => signOut().then(() => router.refresh())}>
            <LogOut className="size-4" /> Cerrar sesión
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}
