"use client";

import Link from "next/link";
import * as DM from "@radix-ui/react-dropdown-menu";
import { motion, useMotionValueEvent, useScroll } from "motion/react";
import { Coffee, MoreHorizontal, Search, Smartphone } from "lucide-react";
import { useState } from "react";
import { Logo } from "./logo";
import { APK_DOWNLOAD_URL, DISCORD_INVITE_URL, PRIMARY_NAV, isActive } from "./nav-config";
import { ThemeSwitcher } from "./theme-switcher";
import { UserMenu } from "./user-menu";
import { NotificationBell } from "./notifications";
import { usePalette } from "./command-palette";
import { useSettings } from "@/stores/settings";
import { cn } from "@/lib/utils";
import { useCurrentPath } from "@/stores/route";
import { useKazeMotion } from "@/lib/motion";
import { DiscordIcon } from "./discord-announcement-modal";
import { PineCorner } from "./xmas-decor";

export function SiteHeader() {
  const path = useCurrentPath();
  const setOpen = usePalette((s) => s.setOpen);
  const theme = useSettings((s) => s.theme);
  const { reduced } = useKazeMotion();
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > 24));

  const main = PRIMARY_NAV.slice(0, 5);
  const more = PRIMARY_NAV.slice(5);

  return (
    <header className={cn(
      "sticky top-0 z-50 transition-colors duration-300",
      scrolled ? "k-nav" : "border-b border-transparent bg-gradient-to-b from-bg/85 via-bg/40 to-transparent",
      path === "/discover" && "max-lg:border-line max-lg:bg-surface max-lg:bg-none max-lg:backdrop-filter-none",
    )}>
      {theme === "navidad" && !scrolled && path === "/" && (
        <>
          <PineCorner className="absolute -left-3 -top-3 z-[2] hidden w-20 opacity-95 md:block lg:w-24" />
          <PineCorner className="absolute -right-3 -top-3 z-[2] hidden w-20 -scale-x-100 opacity-95 md:block lg:w-24" />
          <svg className="k-xmas-garland" viewBox="0 0 1200 36" preserveAspectRatio="none" aria-hidden>
            <path d="M0 4 C 100 28, 200 28, 300 4 S 500 28, 600 4 S 800 28, 900 4 S 1100 28, 1200 4" fill="none" stroke="rgb(20 61 41)" strokeWidth="9" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            <path d="M0 4 C 100 28, 200 28, 300 4 S 500 28, 600 4 S 800 28, 900 4 S 1100 28, 1200 4" fill="none" stroke="rgb(41 110 72 / 0.9)" strokeWidth="5" strokeLinecap="round" transform="translate(0 2)" vectorEffect="non-scaling-stroke" />
            <path d="M0 4 C 100 28, 200 28, 300 4 S 500 28, 600 4 S 800 28, 900 4 S 1100 28, 1200 4" fill="none" stroke="#f2c14e" strokeWidth="7" strokeLinecap="round" strokeDasharray="0.1 28" vectorEffect="non-scaling-stroke" />
            <path d="M0 4 C 100 28, 200 28, 300 4 S 500 28, 600 4 S 800 28, 900 4 S 1100 28, 1200 4" fill="none" stroke="#e85d75" strokeWidth="7" strokeLinecap="round" strokeDasharray="0.1 28" strokeDashoffset="14" vectorEffect="non-scaling-stroke" />
            <path d="M0 4 C 100 28, 200 28, 300 4 S 500 28, 600 4 S 800 28, 900 4 S 1100 28, 1200 4" fill="none" stroke="#fff4e2" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="0.1 28" vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="k-xmas-bauble left-1" style={{ width: 20, height: 20, top: "calc(100% - 6px)" }} />
          <span className="k-xmas-bauble left-9" style={{ width: 12, height: 12, top: "calc(100% - 2px)", animationDelay: "-1.8s" }} />
          <span className="k-xmas-bauble right-1" style={{ width: 20, height: 20, top: "calc(100% - 6px)", animationDelay: "-3.1s" }} />
          <span className="k-xmas-bauble right-9" style={{ width: 12, height: 12, top: "calc(100% - 2px)", animationDelay: "-0.9s" }} />
        </>
      )}
      <div className="container-k flex h-[var(--k-nav-h)] items-center gap-2 xl:gap-3">
        <Logo className="mr-1 shrink-0 xl:mr-2" />
        <nav aria-label="Principal" className="hidden min-w-0 flex-1 items-center gap-0.5 overflow-hidden lg:flex">
          {main.map((item) => {
            const active = isActive(item, path);
            return (
              <Link key={item.href} href={item.href} className="k-nav-item shrink-0 lg:px-2.5 2xl:px-3.5" data-active={active} aria-current={active ? "page" : undefined}>
                {item.label}
                {active && theme !== "cyber" && theme !== "sakura" && (
                  <motion.span
                    layoutId="nav-indicator"
                    transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }}
                    className={cn(
                      "absolute left-3 right-3",
                      theme === "zen" ? "-bottom-[13px] h-[3px] bg-primary" : "bottom-0.5 h-[2px] rounded-full bg-gradient-to-r from-primary to-accent shadow-[0_0_12px_var(--k-primary)]",
                    )}
                    aria-hidden
                  />
                )}
              </Link>
            );
          })}
          <DM.Root modal={false}>
            <DM.Trigger className="k-nav-item shrink-0 lg:px-2.5 2xl:px-3.5" data-active={more.some((m) => isActive(m, path))} aria-label="Más secciones">
              <MoreHorizontal className="size-4" aria-hidden /> Más
            </DM.Trigger>
            <DM.Portal>
              <DM.Content sideOffset={8} className="k-panel z-[90] min-w-52 !bg-surface p-1.5">
                {more.map((m) => (
                  <DM.Item key={m.href} asChild>
                    <Link href={m.href} prefetch={false} className="flex min-h-10 items-center gap-2.5 rounded-[min(var(--k-radius-btn),10px)] px-3 text-sm outline-none data-[highlighted]:bg-[var(--k-btn-ghost)]">
                      <m.icon className="size-4" aria-hidden /> <span className="flex-1">{m.label}</span>
                      <span className="k-jp text-xs text-muted">{m.jp}</span>
                    </Link>
                  </DM.Item>
                ))}
              </DM.Content>
            </DM.Portal>
          </DM.Root>
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 max-[23rem]:gap-1">
          {path !== "/discover" && (
            <>
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="k-btn k-btn-ghost k-btn-sm hidden w-44 justify-start !px-3 text-muted xl:inline-flex 2xl:w-64"
                aria-keyshortcuts="Control+K /"
              >
                <Search className="size-4 shrink-0" aria-hidden />
                <span className="flex-1 text-left font-normal normal-case tracking-normal">Buscar anime…</span>
                <kbd aria-hidden className="hidden rounded border border-line px-1.5 font-mono text-[0.625rem] 2xl:inline-block">Ctrl K</kbd>
              </button>
              <button type="button" onClick={() => setOpen(true)} className="k-btn k-btn-ghost k-btn-icon k-btn-sm hidden lg:inline-flex xl:hidden" aria-label="Buscar">
                <Search className="size-[18px]" aria-hidden />
              </button>
            </>
          )}
          <a
            href={APK_DOWNLOAD_URL}
            rel="noopener noreferrer"
            download="kaze.apk"
            className="k-btn k-btn-ghost k-btn-sm hidden items-center gap-1.5 !px-2.5 text-xs text-muted hover:text-fg 2xl:inline-flex"
            title="Descargar app para Android (APK)"
          >
            <Smartphone className="size-4 text-primary" aria-hidden />
            <span>App</span>
          </a>
          <a
            href={APK_DOWNLOAD_URL}
            rel="noopener noreferrer"
            download="kaze.apk"
            // En pantallas < lg la barra inferior ya muestra la navegación rápida; evitar saturar el header en 620–735 px.
            className="k-btn k-btn-ghost k-btn-icon k-btn-sm hidden lg:inline-flex 2xl:hidden"
            aria-label="Descargar App Android"
            title="Descargar Kaze APK"
          >
            <Smartphone className="size-[18px] text-primary" aria-hidden />
          </a>
          <Link href="/apoyar"
            className="k-btn k-btn-ghost k-btn-sm hidden items-center gap-1.5 !px-2.5 text-xs text-muted hover:text-fg 2xl:inline-flex border border-line/50 hover:border-line"
            title="Apoya KAZE"
          >
            <Coffee className="size-3.5 text-[#FF5E5B]" aria-hidden />
            <span>Apoyar</span>
          </Link>
          <Link href="/apoyar"
            className="k-btn k-btn-ghost k-btn-icon k-btn-sm hidden lg:inline-flex 2xl:hidden"
            aria-label="Apoya KAZE"
            title="Apoya KAZE"
          >
            <Coffee className="size-[18px] text-[#FF5E5B]" aria-hidden />
          </Link>
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="k-btn k-btn-ghost k-btn-sm hidden items-center gap-1.5 !px-2.5 text-xs text-[#5865F2] hover:text-[#5865F2] 2xl:inline-flex border border-[#5865F2]/30 hover:border-[#5865F2] bg-[#5865F2]/5 hover:bg-[#5865F2]/10 transition-colors"
            title="Únete a nuestro Discord oficial (Pan con mantequilla × Orunei)"
          >
            <DiscordIcon className="size-3.5 fill-[#5865F2]" aria-hidden />
            <span className="font-medium text-fg">Discord</span>
          </a>
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            // En móvil Discord ya está en el menú inferior (mobile-nav).
            className="k-btn k-btn-ghost k-btn-icon k-btn-sm hidden lg:inline-flex 2xl:hidden text-[#5865F2] border border-[#5865F2]/25"
            aria-label="Discord Oficial"
            title="Discord Oficial"
          >
            <DiscordIcon className="size-[18px] fill-[#5865F2]" aria-hidden />
          </a>
          <NotificationBell />
          <ThemeSwitcher />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
