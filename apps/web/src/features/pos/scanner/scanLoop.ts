import type { FrameDecoder } from "./decoder";
import { centerCrop, redChannelContrast } from "./preprocess";

/** Entre intentos: suficiente para leer al instante sin ocupar el equipo. */
export const SCAN_INTERVAL_MS = 150;
/** El recorte procesado: el centro del video, como mucho 960 px de lado. */
const CROP_FRACTION = 0.8;
const CROP_MAX_SIDE = 960;

type Canvas = Pick<HTMLCanvasElement, "width" | "height" | "getContext">;

/**
 * Lee cuadros del video hasta encontrar un código. Cada intento recorta el centro, lo
 * decodifica y espera `SCAN_INTERVAL_MS` antes del siguiente: nunca hay dos a la vez, así que
 * en un equipo lento solo lee más despacio, sin trabar la pantalla.
 *
 * Un intento de cada dos usa el canal rojo con más contraste (como un lector de luz roja):
 * ayuda con códigos azules, claros o con poca luz.
 */
export function startScanLoop({
  video,
  decoder,
  onCode,
  createCanvas = () => document.createElement("canvas"),
}: {
  video: HTMLVideoElement;
  decoder: FrameDecoder;
  onCode: (code: string) => void;
  createCanvas?: () => Canvas;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  const canvas = createCanvas();
  const context = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | null;

  async function tick() {
    if (stopped) return;
    try {
      if (context && video.readyState >= 2 && video.videoWidth > 0) {
        const crop = centerCrop(video.videoWidth, video.videoHeight, CROP_FRACTION, CROP_MAX_SIDE);
        canvas.width = crop.dw;
        canvas.height = crop.dh;
        context.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.dw, crop.dh);
        if (attempt % 2 === 1) {
          const image = context.getImageData(0, 0, crop.dw, crop.dh);
          redChannelContrast(image);
          context.putImageData(image, 0, 0);
        }
        attempt += 1;
        const code = (await decoder.decode(canvas as HTMLCanvasElement))?.trim();
        if (code && !stopped) {
          stopped = true;
          onCode(code);
          return;
        }
      }
    } catch {
      // Un cuadro que falla no corta el lector.
    }
    if (!stopped) timer = setTimeout(tick, SCAN_INTERVAL_MS);
  }

  timer = setTimeout(tick, 0);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
