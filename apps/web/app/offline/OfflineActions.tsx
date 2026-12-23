"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { PAGES_CACHE } from "@/lib/pwa/runtimeCaching";

const POS_PATH = "/dashboard/pos";
// Donde abre la app instalada (manifest start_url) o la portada: sin internet, mejor Vender.
const OPEN_POS_FROM = new Set(["/dashboard", "/"]);

/**
 * Esta página la muestra el service worker en lugar de la que se pidió (la dirección
 * sigue siendo la pedida). Si Vender está guardado en el equipo, se ofrece; y si se abrió
 * la app en Inicio, se va directo a Vender.
 */
export function OfflineActions() {
  const [posReady, setPosReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (typeof caches === "undefined") return;
      const saved = await caches
        .open(PAGES_CACHE)
        .then((cache) => cache.match(new URL(POS_PATH, window.location.origin).href, { ignoreVary: true }))
        .catch(() => undefined);
      if (cancelled || !saved) return;
      if (OPEN_POS_FROM.has(window.location.pathname)) {
        window.location.replace(POS_PATH);
        return;
      }
      setPosReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!posReady) return null;
  return (
    // Enlace normal (no el de Next): Vender se abre desde lo guardado en el equipo.
    <Button asChild className="mt-6">
      <a href={POS_PATH}>Ir a Vender</a>
    </Button>
  );
}
