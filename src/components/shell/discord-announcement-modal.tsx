"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { ArrowRight, Heart, ShieldCheck, X } from "lucide-react";
import { useKazeMotion } from "@/lib/motion";
import { DISCORD_INVITE_URL } from "./nav-config";

const ANNOUNCEMENTS_URL = "/api/announcements";
const SESSION_KEY = "kaze_announcement_shown";

type Announcement = {
  id: string;
  title: string;
  message: string;
  template: "modal" | "banner" | "card";
  placement: "home" | "global";
  url: string;
  buttonText: string;
  frequencyHours: number;
  maxViews: number;
};

const DEFAULT_ANNOUNCEMENT: Announcement = {
  id: "discord-community",
  title: "Únete a nuestro Discord",
  message: "¡Entra al servidor oficial de Pan con mantequilla × Orunei! Disfruta de Watch Parties en vivo, comenta los episodios semanales de anime, comparte memes y entérate antes que nadie de las novedades de la web y de la app KAZE Mobile.",
  template: "modal",
  placement: "home",
  url: DISCORD_INVITE_URL,
  buttonText: "Unirme al servidor de Discord",
  frequencyHours: 24 * 365,
  maxViews: 1,
};

function canShowAnnouncement(announcement: Announcement) {
  try {
    if (announcement.id === DEFAULT_ANNOUNCEMENT.id && localStorage.getItem("kaze_discord_community_modal_v1")) return false;
    const key = `kaze_announcement_${encodeURIComponent(announcement.id)}`;
    const views = JSON.parse(localStorage.getItem(key) || "[]") as number[];
    if (views.length >= announcement.maxViews) return false;
    const lastView = views.at(-1) || 0;
    return Date.now() - lastView >= announcement.frequencyHours * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

function recordAnnouncementView(announcement: Announcement) {
  try {
    const key = `kaze_announcement_${encodeURIComponent(announcement.id)}`;
    const views = JSON.parse(localStorage.getItem(key) || "[]") as number[];
    localStorage.setItem(key, JSON.stringify([...views, Date.now()].slice(-20)));
  } catch {
    // El aviso puede cerrarse aunque el navegador bloquee el almacenamiento local.
  }
}

export function DiscordIcon({ className }: { className?: string }) {
  return (
    <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" className={className} fill="currentColor">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

export function DiscordAnnouncementModal() {
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const { reduced } = useKazeMotion();

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function loadAnnouncement() {
      const placement = window.location.pathname === "/" ? "home" : "global";
      let candidates: Announcement[];
      try {
        const response = await fetch(`${ANNOUNCEMENTS_URL}?placement=${placement}`, { cache: "no-store", signal: AbortSignal.timeout(2500) });
        if (!response.ok) throw new Error("La consola de anuncios no está disponible.");
        const result = await response.json();
        candidates = Array.isArray(result.announcements) ? result.announcements : [];
      } catch {
        // Mantiene el aviso actual si la consola aún no está disponible.
        candidates = placement === "home" ? [DEFAULT_ANNOUNCEMENT] : [];
      }

      if (cancelled) return;
      const selected = candidates.find((item) => item && item.id && item.title && item.message && canShowAnnouncement(item));
      if (!selected) return;
      if (placement !== "home" && selected.placement !== "global") return;
      if (selected.url) {
        try {
          if (new URL(selected.url).protocol !== "https:") return;
        } catch {
          return;
        }
      }
      setAnnouncement(selected);
      try {
        if (sessionStorage.getItem(SESSION_KEY)) return;
      } catch {
        // Continúa sin guardar el límite por pestaña.
      }
      timer = setTimeout(() => {
        try { sessionStorage.setItem(SESSION_KEY, selected.id); } catch {}
        setIsOpen(true);
      }, 8000);
    }

    void loadAnnouncement();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const handleDismiss = () => {
    if (announcement) recordAnnouncementView(announcement);
    setIsOpen(false);
  };

  if (!announcement) return null;
  const isDiscord = announcement.id === DEFAULT_ANNOUNCEMENT.id;
  const motionProps = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.1 } }
    : { initial: { opacity: 0, y: 10, scale: 0.98 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 8, scale: 0.99 }, transition: { duration: 0.2 } };

  if (announcement.template === "banner") {
    return <AnimatePresence>{isOpen && <motion.aside {...motionProps} className="fixed inset-x-3 top-3 z-[125] mx-auto flex max-w-3xl items-center gap-3 rounded-xl border border-line bg-surface p-4 shadow-2xl sm:inset-x-6" aria-label="Anuncio de KAZE"><div className="min-w-0 flex-1"><h2 className="font-semibold text-fg">{announcement.title}</h2><p className="mt-1 text-sm text-muted">{announcement.message}</p></div>{announcement.url && <a href={announcement.url} target="_blank" rel="noopener noreferrer" onClick={handleDismiss} className="k-btn shrink-0 bg-accent text-white">{announcement.buttonText || "Ver más"}</a>}<button type="button" onClick={handleDismiss} className="k-btn k-btn-ghost k-btn-icon" aria-label="Cerrar aviso"><X className="size-4" /></button></motion.aside>}</AnimatePresence>;
  }

  if (announcement.template === "card") {
    return <AnimatePresence>{isOpen && <motion.aside {...motionProps} className="fixed inset-x-3 bottom-3 z-[125] ml-auto w-auto max-w-md rounded-xl border border-line bg-surface p-5 shadow-2xl sm:inset-x-auto sm:bottom-6 sm:right-6" aria-label="Anuncio de KAZE"><div className="flex items-start gap-3"><div className="min-w-0 flex-1"><h2 className="font-semibold text-fg">{announcement.title}</h2><p className="mt-2 text-sm leading-relaxed text-muted">{announcement.message}</p></div><button type="button" onClick={handleDismiss} className="k-btn k-btn-ghost k-btn-icon" aria-label="Cerrar aviso"><X className="size-4" /></button></div>{announcement.url && <a href={announcement.url} target="_blank" rel="noopener noreferrer" onClick={handleDismiss} className="k-btn mt-4 w-full justify-center bg-accent text-white">{announcement.buttonText || "Ver más"}<ArrowRight className="size-4" /></a>}</motion.aside>}</AnimatePresence>;
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[125] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="discord-announcement-title">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0.05 : 0.2 }} onClick={handleDismiss} className="fixed inset-0 bg-black/65 backdrop-blur-[4px]" aria-hidden="true" />
          <motion.div {...motionProps} className="k-panel relative w-full max-w-[480px] overflow-hidden !bg-surface !p-0 shadow-2xl border border-line/60">
            <div className={`relative h-40 w-full overflow-hidden ${isDiscord ? "bg-[url('/announcements/discord-banner.jpg')] bg-cover bg-center" : "bg-gradient-to-br from-accent/40 via-surface-elevated to-surface"}`}>
              <div className="absolute inset-0 bg-gradient-to-t from-surface via-surface/30 to-black/25" />
              {isDiscord && (
                <div className="absolute bottom-3 left-5 z-10 inline-flex items-center gap-2 rounded-full border border-[#5865F2]/40 bg-[#5865F2]/90 px-3 py-1 text-[11px] font-semibold text-white shadow-lg backdrop-blur-md">
                  <DiscordIcon className="size-3.5 fill-white" />
                  <span>Comunidad Oficial · Pan con mantequilla × Orunei</span>
                </div>
              )}
              <button type="button" onClick={handleDismiss} className="k-btn k-btn-ghost k-btn-icon k-btn-sm absolute right-3 top-3 z-10 !bg-surface/80 !backdrop-blur-md text-fg" aria-label="Cerrar anuncio">
                <X className="size-4" />
              </button>
            </div>
            <div className="p-5 sm:p-6">
              {!isDiscord && <span className="k-label font-semibold text-accent">Aviso de KAZE</span>}
              <h2 id="discord-announcement-title" className="font-display mt-1 text-2xl font-bold leading-tight text-fg tracking-tight">{announcement.title}</h2>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-muted">{announcement.message}</p>
              {isDiscord && (
                <>
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    <span className="k-chip border-[#5865F2]/25 bg-[#5865F2]/10 text-xs">🍿 Watch Parties en vivo</span>
                    <span className="k-chip text-xs">💬 Anime &amp; Manga</span>
                    <span className="k-chip text-xs">📱 Novedades Web y APK</span>
                    <span className="k-chip text-xs">🛡️ Reportes directos</span>
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line/70 bg-elevated/50 px-3.5 py-2.5 text-xs text-muted">
                    <span className="flex items-center gap-1.5">
                      <ShieldCheck className="size-3.5 shrink-0 text-primary-ink" aria-hidden />
                      100 % gratis, sin anuncios ni venta de datos.
                    </span>
                    <Link href="/apoyar" onClick={handleDismiss} className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary-ink hover:underline">
                      <Heart className="size-3" aria-hidden /> Apoyar
                    </Link>
                  </div>
                </>
              )}
              <div className="mt-5 flex flex-col gap-2">
                {announcement.url && <a href={announcement.url} target="_blank" rel="noopener noreferrer" onClick={handleDismiss} className="k-btn w-full justify-center py-2.5 text-sm bg-[#5865F2] hover:bg-[#4752C4] text-white font-medium shadow-[0_0_24px_rgba(88,101,242,0.4)] transition-all flex items-center gap-2 rounded-[var(--k-radius-btn)]">{isDiscord && <DiscordIcon className="size-4 fill-white" />}<span>{announcement.buttonText || "Ver más"}</span><ArrowRight className="size-4 ml-auto" /></a>}
                <button type="button" onClick={handleDismiss} className="k-btn k-btn-ghost w-full justify-center text-xs text-muted hover:text-fg">No volver a mostrar</button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
