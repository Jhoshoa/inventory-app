/**
 * Abre la cámara para leer códigos y expone lo que el equipo permita ajustar.
 *
 * Todo vale solo para esta transmisión de video: al cerrar el lector se apaga y la cámara
 * del equipo queda como estaba (zoom, linterna y enfoque son de la sesión, no del sistema).
 */

/** Lo que algunos navegadores (Chrome en Android) agregan a MediaTrackCapabilities. */
type ExtraCapabilities = {
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
  focusMode?: string[];
};

export type ZoomRange = { min: number; max: number };

export type ScannerCameraControls = {
  /** null si el equipo no deja acercar desde el navegador. */
  zoom: ZoomRange | null;
  hasTorch: boolean;
  setZoom(value: number): Promise<void>;
  setTorch(on: boolean): Promise<void>;
  stop(): void;
};

/**
 * 1280×720 alcanza para códigos chicos sin cargar el equipo (sin pedir nada, muchos
 * navegadores dan 640×480). Si la cámara no llega, el navegador da la más cercana.
 */
export const SCANNER_VIDEO: MediaTrackConstraints = {
  facingMode: { ideal: "environment" },
  width: { ideal: 1280 },
  height: { ideal: 720 },
};

export async function openScannerCamera(video: HTMLVideoElement): Promise<ScannerCameraControls> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: SCANNER_VIDEO });
  const stop = () => {
    stream.getTracks().forEach((track) => track.stop());
    if (video.srcObject === stream) video.srcObject = null;
  };
  try {
    video.srcObject = stream;
    await video.play().catch(() => undefined); // autoPlay + muted ya la reproduce
  } catch (error) {
    stop();
    throw error;
  }

  const [track] = stream.getVideoTracks();
  const capabilities = ((track?.getCapabilities?.() ?? {}) as ExtraCapabilities) || {};
  const apply = async (constraint: Record<string, unknown>) => {
    try {
      await track?.applyConstraints({ advanced: [constraint as MediaTrackConstraintSet] });
    } catch {
      // El equipo dijo que podía y luego no: se sigue sin ese ajuste.
    }
  };
  // Enfoque continuo: sigue enfocando al acercar o alejar el código.
  if (capabilities.focusMode?.includes("continuous")) await apply({ focusMode: "continuous" });

  const zoom = capabilities.zoom && capabilities.zoom.max > capabilities.zoom.min ? { min: capabilities.zoom.min, max: capabilities.zoom.max } : null;
  return {
    zoom,
    hasTorch: capabilities.torch === true,
    setZoom: (value) => apply({ zoom: zoom ? Math.min(zoom.max, Math.max(zoom.min, value)) : value }),
    setTorch: (on) => apply({ torch: on }),
    stop,
  };
}

/** Normal, 2× y 3× (los que el equipo alcance). */
export function zoomOptions(range: ZoomRange | null): { id: string; label: string; value: number }[] {
  if (!range) return [];
  const options = [{ id: "normal", label: "Normal", value: range.min }];
  for (const factor of [2, 3]) {
    const value = range.min * factor;
    if (value <= range.max + 0.01) options.push({ id: `${factor}x`, label: `${factor}×`, value });
  }
  return options.length > 1 ? options : [];
}
