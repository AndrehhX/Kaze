"use client";

import { useQuery } from "@tanstack/react-query";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/env";
import { useAuth } from "@/stores/auth";
import type { Equipped, SupporterPublic, TierLevel } from "@/lib/support/tiers";

export type MySupport = {
  supporter: { tier: number; expires_at: string | null; founder: boolean; show_on_wall: boolean; equipped: Equipped } | null;
  activeTier: 0 | TierLevel;
  vote: string | null;
};

/** Estado público de apoyo de una cuenta (insignia y cosméticos). null si no apoya. */
export function useSupporter(userId: string | null | undefined) {
  return useQuery({
    queryKey: ["supporter", userId],
    enabled: isSupabaseConfigured && Boolean(userId),
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await getSupabaseBrowser()!.from("supporters").select("tier, expires_at, founder, equipped").eq("user_id", userId!).maybeSingle();
      return (data as SupporterPublic | null) ?? null;
    },
  });
}

/** Estado privado de apoyo de la cuenta actual (sin caché CDN ni de navegador). */
export function useMySupport() {
  const status = useAuth((s) => s.status);
  const userId = useAuth((s) => s.user?.id ?? s.profile?.id ?? null);
  return useQuery({
    queryKey: ["support-me", userId],
    enabled: status === "signed-in",
    staleTime: 0,
    queryFn: async (): Promise<MySupport> => {
      const r = await fetch(`/api/support/me?_=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as MySupport;
    },
  });
}
