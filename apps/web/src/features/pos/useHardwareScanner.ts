"use client";

import { createScannerBurst } from "@inventory/core/pos/scanCode";
import { useEffect, useRef } from "react";

/**
 * Lector de códigos USB o Bluetooth ("de teclado") con el cursor **fuera** de un campo: si la
 * persona tocó un botón, la lista o la venta, lo que el lector teclea no iría a ningún lado.
 * Este hook lo reconoce por el ritmo (un código entero en milisegundos y Enter, imposible a
 * mano) y entrega el código.
 *
 * No toca nada más:
 * - Con el cursor en un campo, el campo recibe lo tecleado como siempre (el buscador ya
 *   maneja su Enter; en otro campo la persona está escribiendo a propósito).
 * - Con una ventana abierta (cobro, cámara, confirmaciones) no hace nada.
 * - Solo frena el Enter final de una lectura, para que no "toque" el botón con el foco.
 */
export function useHardwareScanner(onScan: (code: string) => void, enabled = true) {
  const onScanRef = useRef(onScan);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    if (!enabled) return;
    const burst = createScannerBurst();

    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
        burst.reset();
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing = target?.closest?.("input, textarea, select, [contenteditable='true']");
      if (typing || document.querySelector("[role='dialog']")) {
        burst.reset();
        return;
      }
      const code = burst.feed(event.key, event.timeStamp || performance.now());
      if (code) {
        event.preventDefault();
        event.stopPropagation();
        onScanRef.current(code);
      }
    }

    // En captura: el Enter de una lectura se frena antes de que llegue al botón con el foco.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled]);
}
