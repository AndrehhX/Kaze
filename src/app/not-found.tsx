import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Página no encontrada",
  description: "La página solicitada no existe en KAZE (Orunei).",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main id="main" className="grid min-h-dvh place-items-center px-6 text-center">
      <div>
        <p className="k-jp text-8xl text-primary-ink" lang="ja" aria-hidden>
          無
        </p>
        <h1 className="font-display text-title mt-4">Página no encontrada</h1>
        <p className="mt-3 text-muted">Este rincón del universo no existe (todavía).</p>
        <Link href="/" className="k-btn k-btn-primary mt-6">
          Volver a KAZE
        </Link>
      </div>
    </main>
  );
}
