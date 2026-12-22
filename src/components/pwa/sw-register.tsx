"use client";

import { useEffect } from "react";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      process.env.NODE_ENV === "production"
    ) {
      window.addEventListener("load", () => {
        navigator.serviceWorker
          // updateViaCache "none": sw.js nunca se sirve de la caché HTTP (Cloudflare
          // lo cachea horas y, si no, el navegador seguía con el service worker viejo).
          .register("/sw.js?v=4", { updateViaCache: "none" })
          .then((reg) => {
            // Comprueba si hay versión nueva aunque el navegador limite a 24 h la revisión.
            reg.update().catch(() => {});
            console.log("[KAZE PWA] Service Worker registrado con alcance:", reg.scope);
          })
          .catch((err) => {
            console.warn("[KAZE PWA] Error al registrar Service Worker:", err);
          });
      });
    }
  }, []);

  return null;
}
