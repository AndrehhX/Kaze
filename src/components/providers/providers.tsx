"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import { useSettings } from "@/stores/settings";
import { useLibrary } from "@/stores/library";
import { useProgress } from "@/stores/progress";
import { useLocal } from "@/stores/local";
import { useMangaLibrary } from "@/stores/manga";
import { AuthProvider } from "./auth-provider";
import { THEMES, THEME_STORAGE_KEY, isHolidaySeason } from "@/lib/themes";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60_000,
            gcTime: 60 * 60_000,
            refetchOnWindowFocus: false,
            retry: (count, err) => {
              const status = (err as { status?: number }).status;
              if (status === 400 || status === 401 || status === 403 || status === 404 || status === 429 || status === 503) {
                return false;
              }
              return count < 1;
            },
          },
        },
      }),
  );

  useEffect(() => {
    // Persisted stores skip SSR hydration to avoid markup mismatches; load them once mounted.
    void useSettings.persist.rehydrate();
    void useLibrary.persist.rehydrate();
    void useProgress.persist.rehydrate();
    void useLocal.persist.rehydrate();
    void useMangaLibrary.persist.rehydrate();
  }, []);

  useEffect(() => {
    // Diciembre: si nunca eligió tema, arranca en el navideño (sin fijarlo en localStorage,
    // así en enero vuelve solo al tema por defecto).
    if (!isHolidaySeason() || localStorage.getItem(THEME_STORAGE_KEY)) return;
    const d = document.documentElement;
    d.dataset.theme = "navidad";
    d.style.colorScheme = "dark";
    useSettings.setState({ theme: "navidad" });
  }, []);

  const motion = useSettings((s) => s.motion);
  const theme = useSettings((s) => s.theme);

  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion={motion === "reduce" ? "always" : motion === "full" ? "never" : "user"}>
        <AuthProvider>{children}</AuthProvider>
        <Toaster
          theme={THEMES[theme].scheme}
          position="bottom-center"
          offset={88}
          toastOptions={{
            className: "k-panel !text-fg !font-sans",
            style: { borderRadius: "var(--k-radius-panel)", background: "var(--k-glass)", color: "var(--k-text)", border: "var(--k-card-border)" },
          }}
        />
      </MotionConfig>
    </QueryClientProvider>
  );
}
