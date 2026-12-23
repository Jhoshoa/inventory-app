"use client";

import { useEffect } from "react";
import { forgetPreviousUser } from "@/lib/offline/deviceData";
import { warmOfflinePages } from "./offlinePages";

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/**
 * Deja Vender listo para abrir sin conexión (offlinePages.ts) cuando el navegador está
 * libre, y otra vez al volver internet. Antes borra lo de otra persona que haya entrado
 * en este equipo (deviceData.ts).
 */
export function OfflinePages({ userId, storeId }: { userId: string; storeId: string | null }) {
  useEffect(() => {
    if (!storeId) return;
    const idle = window as IdleWindow;
    let cancelled = false;
    let handle: number | null = null;

    const schedule = () => {
      const run = () => {
        if (!cancelled) void warmOfflinePages(userId).catch(() => undefined);
      };
      handle = idle.requestIdleCallback ? idle.requestIdleCallback(run, { timeout: 10_000 }) : window.setTimeout(run, 3000);
    };

    void forgetPreviousUser(userId, storeId)
      .catch(() => false)
      .then(() => {
        if (!cancelled) schedule();
      });
    // También al volver internet, y en la primera visita cuando el service worker recién
    // instalado toma el control de la página (antes no puede guardar nada).
    window.addEventListener("online", schedule);
    navigator.serviceWorker?.addEventListener("controllerchange", schedule);
    return () => {
      cancelled = true;
      window.removeEventListener("online", schedule);
      navigator.serviceWorker?.removeEventListener("controllerchange", schedule);
      if (handle !== null) {
        if (idle.cancelIdleCallback) idle.cancelIdleCallback(handle);
        window.clearTimeout(handle);
      }
    };
  }, [userId, storeId]);

  return null;
}
