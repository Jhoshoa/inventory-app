import type { Metadata } from "next";
import { WifiOff } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { OfflineActions } from "./OfflineActions";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-app-background px-4 py-10 text-text-body">
      <section className="w-full max-w-md rounded-lg border border-app-border bg-app-surface p-6 text-center shadow-panel">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-app-surface-muted text-text-muted">
          <WifiOff className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-xl font-semibold text-text-strong">Sin conexión</h1>
        <p className="mt-2 text-sm text-text-muted">
          No se pudo cargar esta página porque no hay conexión a internet. Sin internet se
          puede vender desde Vender.
        </p>
        <p className="mt-2 text-sm text-text-muted">
          Las ventas ya hechas quedaron guardadas en este equipo y se envían solas cuando
          vuelva la conexión.
        </p>
        <OfflineActions />
        <p className="mt-6 text-xs text-text-muted">{BRAND.name}</p>
      </section>
    </main>
  );
}
