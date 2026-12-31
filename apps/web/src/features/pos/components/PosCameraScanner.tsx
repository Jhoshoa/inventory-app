"use client";

import { Flashlight, FlashlightOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/Dialog";
import { usePageVisible } from "@/lib/hooks/usePageVisible";
import { openScannerCamera, zoomOptions, type ScannerCameraControls } from "../scanner/camera";
import { createFrameDecoder } from "../scanner/decoder";
import { startScanLoop } from "../scanner/scanLoop";

type ScannerStatus = "starting" | "scanning" | "error";

/** Sin leer nada en este tiempo se muestra cómo ayudar al lector. */
const TIP_AFTER_MS = 5000;
/** El último acercamiento elegido (en esta app, no en la cámara del equipo). */
const ZOOM_KEY = "inv.scanner_zoom";

function savedZoom(): string | null {
  try {
    return window.localStorage.getItem(ZOOM_KEY);
  } catch {
    return null;
  }
}

/**
 * Lee un código con la cámara. Pide 1280×720 con enfoque continuo, decodifica con el lector
 * nativo del navegador si existe (si no, ZXing), solo el centro de la imagen y alternando con
 * el canal rojo (códigos azules o claros). Si el equipo lo permite, ofrece acercar (para
 * códigos chicos) y linterna. Al cerrar, la cámara se libera y queda como estaba.
 */
export function PosCameraScanner({
  open,
  onOpenChange,
  onDetected,
  onTypeCode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDetected: (code: string) => void;
  /** "Escribir el código" (tablero P04): cierra y deja escribirlo a mano. */
  onTypeCode?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDetectedRef = useRef(onDetected);
  const cameraRef = useRef<ScannerCameraControls | null>(null);
  const [status, setStatus] = useState<ScannerStatus>("starting");
  const [error, setError] = useState<string | null>(null);
  const [zooms, setZooms] = useState<{ id: string; label: string; value: number }[]>([]);
  const [zoom, setZoom] = useState("normal");
  const [hasTorch, setHasTorch] = useState(false);
  const [torch, setTorch] = useState(false);
  const [showTip, setShowTip] = useState(false);
  // Con la app en segundo plano la cámara se apaga (se libera, no solo se pausa) y
  // vuelve a encenderse al regresar, si la ventana sigue abierta.
  const pageVisible = usePageVisible();
  const active = open && pageVisible;

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  // Como un `using` de C#: la limpieza de abajo libera la cámara siempre que el efecto
  // termina (al cerrar la ventana, al salir de la pantalla o al ocultarse la página).
  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let camera: ScannerCameraControls | null = null;
    let stopLoop: (() => void) | null = null;
    const tipTimer = window.setTimeout(() => {
      if (!cancelled) setShowTip(true);
    }, TIP_AFTER_MS);
    setStatus("starting");
    setError(null);
    setShowTip(false);
    setTorch(false);

    async function start() {
      try {
        const video = videoRef.current;
        // usePageVisible empieza en true (por el servidor): no abrir si ya está oculta.
        if (!video || document.visibilityState === "hidden") return;
        const [opened, decoder] = await Promise.all([openScannerCamera(video), createFrameDecoder()]);
        if (cancelled) {
          opened.stop();
          return;
        }
        camera = opened;
        cameraRef.current = opened;
        const options = zoomOptions(opened.zoom);
        const remembered = options.find((option) => option.id === savedZoom());
        setZooms(options);
        setZoom(remembered?.id ?? "normal");
        setHasTorch(opened.hasTorch);
        if (remembered && remembered.id !== "normal") void opened.setZoom(remembered.value);
        stopLoop = startScanLoop({
          video,
          decoder,
          onCode: (code) => {
            if (cancelled) return;
            opened.stop();
            onDetectedRef.current(code);
          },
        });
        setStatus("scanning");
      } catch (startError) {
        if (cancelled) return;
        setStatus("error");
        setError(cameraErrorMessage(startError));
      }
    }

    void start();

    return () => {
      // Si la cámara todavía está abriendo, `cancelled` hace que start() la cierre apenas abra.
      cancelled = true;
      window.clearTimeout(tipTimer);
      stopLoop?.();
      camera?.stop();
      cameraRef.current = null;
    };
  }, [active]);

  function chooseZoom(option: { id: string; value: number }) {
    setZoom(option.id);
    void cameraRef.current?.setZoom(option.value);
    try {
      window.localStorage.setItem(ZOOM_KEY, option.id);
    } catch {
      // Sin almacenamiento: no se recuerda, nada más.
    }
  }

  function toggleTorch() {
    const next = !torch;
    setTorch(next);
    void cameraRef.current?.setTorch(next);
  }

  const scanning = status === "scanning";
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="md" position="sheet">
      <DialogTitle close>Escanear código</DialogTitle>
      <DialogDescription>Apunta al código QR o de barras. Al leerlo se cierra solo.</DialogDescription>
      <DialogBody>
        <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-black">
          <video
            ref={videoRef}
            className="h-full w-full object-cover"
            autoPlay
            muted
            playsInline
            aria-label="Vista de la cámara"
          />
          {scanning ? (
            <div
              className="pointer-events-none absolute inset-[10%] rounded-lg border-2 border-white/80"
              aria-hidden
            />
          ) : null}
          {status === "starting" ? (
            <p className="absolute inset-0 flex items-center justify-center text-sm font-medium text-white">
              Iniciando cámara…
            </p>
          ) : null}
          {scanning && (zooms.length > 0 || hasTorch) ? (
            <div className="absolute inset-x-0 bottom-3 flex items-center justify-center gap-2">
              {zooms.length > 0 ? (
                <div role="radiogroup" aria-label="Acercar la imagen" className="flex rounded-full bg-black/70 p-1">
                  {zooms.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={zoom === option.id}
                      onClick={() => chooseZoom(option)}
                      className={`min-h-9 rounded-full px-3 text-sm font-bold ${zoom === option.id ? "bg-white text-slate-900" : "text-white"}`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {hasTorch ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={torch}
                  aria-label="Linterna"
                  onClick={toggleTorch}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-full ${torch ? "bg-white text-slate-900" : "bg-black/70 text-white"}`}
                >
                  {torch ? <Flashlight className="h-5 w-5" aria-hidden /> : <FlashlightOff className="h-5 w-5" aria-hidden />}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {scanning && showTip ? (
          <p className="mt-3 text-sm text-text-muted" role="status">
            ¿No lo lee? Aleja un poco el equipo{zooms.length > 0 ? " y toca «2×»" : ""}
            {hasTorch ? "; con poca luz, prende la linterna" : ""}. En bolsas brillantes, inclínalo para evitar el reflejo.
          </p>
        ) : null}
        {error ? (
          <Alert variant="error" className="mt-4">
            {error}
          </Alert>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button
          variant="secondary"
          onClick={() => {
            onOpenChange(false);
            onTypeCode?.();
          }}
        >
          Escribir el código
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function cameraErrorMessage(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Permite la cámara en tu navegador o escribe el código.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No se encontró una cámara en este dispositivo. Escribe el código.";
  }
  if (name === "NotReadableError") {
    return "Otra aplicación está usando la cámara. Ciérrala o escribe el código.";
  }
  return "No se pudo iniciar la cámara. Escribe el código.";
}
