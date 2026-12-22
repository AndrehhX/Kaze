"use client";

import { useEffect } from "react";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      process.env.NODE_ENV !== "production"
    )
      return;

    let cancelled = false;

    // Cuando el service worker nuevo toma el control, una recarga deja la app al día
    // (una sola vez por pestaña: la marca evita bucles).
    const onController = () => {
      if (sessionStorage.getItem("kaze-sw-reloaded")) return;
      sessionStorage.setItem("kaze-sw-reloaded", "1");
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onController);

    const setup = async () => {
      // Un service worker de una versión anterior puede servir la app vieja desde su
      // caché para siempre (pasa tras cada despliegue). Se desregistra y el nuevo,
      // al activarse, borra todas las cachés antiguas.
      const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
      if (cancelled) return;
      await Promise.all(
        regs
          .filter((r) => !((r.active || r.waiting || r.installing)?.scriptURL ?? "").includes("v=4"))
          .map((r) => r.unregister().catch(() => {})),
      );
      if (cancelled) return;
      try {
        // updateViaCache "none": sw.js nunca se sirve de la caché HTTP (Cloudflare
        // lo cachea horas y, si no, el navegador seguía con el service worker viejo).
        const reg = await navigator.serviceWorker.register("/sw.js?v=4", { updateViaCache: "none" });
        // Comprueba si hay versión nueva aunque el navegador limite a 24 h la revisión.
        reg.update().catch(() => {});
        console.log("[KAZE PWA] Service Worker registrado con alcance:", reg.scope);
      } catch (err) {
        console.warn("[KAZE PWA] Error al registrar Service Worker:", err);
      }
    };

    if (document.readyState === "complete") void setup();
    else window.addEventListener("load", setup, { once: true });

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("controllerchange", onController);
      window.removeEventListener("load", setup);
    };
  }, []);

  return null;
}
