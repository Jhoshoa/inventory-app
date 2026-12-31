import { afterEach, describe, expect, it, vi } from "vitest";
import { openScannerCamera, SCANNER_VIDEO, zoomOptions } from "./camera";
import { createFrameDecoder } from "./decoder";
import { centerCrop, redChannelContrast } from "./preprocess";
import { SCAN_INTERVAL_MS, startScanLoop } from "./scanLoop";

function image(values: number[][]) {
  // [r, g, b] por píxel.
  const data = new Uint8ClampedArray(values.flatMap(([r, g, b]) => [r, g, b, 255]));
  return { data, width: values.length, height: 1 };
}

describe("redChannelContrast", () => {
  it("un código azul sobre blanco queda negro sobre blanco (como con luz roja)", () => {
    // Barra azul medio (r=60) y fondo blanco (r=245): en gris el azul sale pálido.
    const frame = image([[60, 110, 220], [245, 245, 245], [60, 110, 220], [245, 245, 245]]);
    redChannelContrast(frame);
    expect([frame.data[0], frame.data[4]]).toEqual([0, 255]);
    expect(frame.data[1]).toBe(frame.data[0]); // gris: R = G = B
  });

  it("con poca luz estira el contraste", () => {
    const frame = image([[40, 0, 0], [90, 0, 0], [40, 0, 0], [90, 0, 0]]);
    redChannelContrast(frame);
    expect([frame.data[0], frame.data[4]]).toEqual([0, 255]);
  });

  it("una imagen pareja no se rompe (sin dividir por cero)", () => {
    const frame = image([[128, 128, 128], [128, 128, 128]]);
    redChannelContrast(frame);
    expect(Number.isFinite(frame.data[0])).toBe(true);
  });
});

describe("centerCrop", () => {
  it("toma el centro y lo reduce para no procesar de más", () => {
    const crop = centerCrop(1920, 1080, 0.8, 960);
    expect(crop.sw).toBeLessThanOrEqual(1920);
    expect(crop.sx).toBe(Math.round((1920 - crop.sw) / 2));
    expect(crop.sy).toBe(Math.round((1080 - crop.sh) / 2));
    expect(Math.max(crop.dw, crop.dh)).toBeLessThanOrEqual(960);
  });

  it("con poca resolución no agranda la imagen", () => {
    const crop = centerCrop(640, 480, 0.8, 960);
    expect([crop.dw, crop.dh]).toEqual([crop.sw, crop.sh]);
  });
});

describe("zoomOptions", () => {
  it("ofrece Normal, 2× y 3× si la cámara llega", () => {
    expect(zoomOptions({ min: 1, max: 8 }).map((option) => option.label)).toEqual(["Normal", "2×", "3×"]);
  });

  it("solo lo que la cámara alcanza", () => {
    expect(zoomOptions({ min: 1, max: 2.5 }).map((option) => option.label)).toEqual(["Normal", "2×"]);
  });

  it("sin zoom, o con uno que no llega a 2×, no muestra nada", () => {
    expect(zoomOptions(null)).toEqual([]);
    expect(zoomOptions({ min: 1, max: 1.5 })).toEqual([]);
  });
});

describe("openScannerCamera", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubCamera(capabilities: Record<string, unknown>) {
    const track = { stop: vi.fn(), getCapabilities: () => capabilities, applyConstraints: vi.fn(async () => {}) };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    const getUserMedia = vi.fn(async () => stream);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    const video = { srcObject: null as unknown, play: vi.fn(async () => {}) } as unknown as HTMLVideoElement;
    return { track, getUserMedia, video };
  }

  it("pide 1280×720 con la cámara de atrás y enfoque continuo", async () => {
    const { track, getUserMedia, video } = stubCamera({ focusMode: ["manual", "continuous"] });

    await openScannerCamera(video);

    expect(getUserMedia).toHaveBeenCalledWith({ audio: false, video: SCANNER_VIDEO });
    expect(SCANNER_VIDEO).toMatchObject({ width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: "environment" } });
    expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ focusMode: "continuous" }] });
  });

  it("zoom y linterna solo si la cámara los tiene, y dentro de su rango", async () => {
    const { track, video } = stubCamera({ zoom: { min: 1, max: 4 }, torch: true });

    const camera = await openScannerCamera(video);
    await camera.setZoom(10);
    await camera.setTorch(true);

    expect(camera.zoom).toEqual({ min: 1, max: 4 });
    expect(camera.hasTorch).toBe(true);
    expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ zoom: 4 }] });
    expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
  });

  it("al cerrar apaga la cámara (y la linterna con ella) y suelta el video", async () => {
    const { track, video } = stubCamera({});

    const camera = await openScannerCamera(video);
    camera.stop();

    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
  });
});

describe("createFrameDecoder", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("usa el lector nativo del navegador si lee QR y EAN", async () => {
    class BarcodeDetector {
      static getSupportedFormats = async () => ["qr_code", "ean_13", "code_128"];
      detect = async () => [{ rawValue: "7791234567890" }];
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetector);

    const decoder = await createFrameDecoder();

    expect(decoder.kind).toBe("native");
    expect(await decoder.decode({} as HTMLCanvasElement)).toBe("7791234567890");
  });

  it("si el nativo no lee QR, usa ZXing", async () => {
    class BarcodeDetector {
      static getSupportedFormats = async () => ["ean_13"];
    }
    vi.stubGlobal("BarcodeDetector", BarcodeDetector);

    expect((await createFrameDecoder()).kind).toBe("zxing");
  });

  it("sin lector nativo (Safari, Firefox) usa ZXing", async () => {
    expect((await createFrameDecoder()).kind).toBe("zxing");
  });
});

describe("startScanLoop", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(results: (string | null)[]) {
    vi.useFakeTimers();
    const context = {
      drawImage: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h })),
      putImageData: vi.fn(),
    };
    const canvas = { width: 0, height: 0, getContext: () => context };
    const video = { readyState: 4, videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    const decode = vi.fn(async () => results.shift() ?? null);
    const onCode = vi.fn();
    const stop = startScanLoop({ video, decoder: { kind: "zxing", decode }, onCode, createCanvas: () => canvas as never });
    return { context, decode, onCode, stop };
  }

  it("intenta cada 150 ms, alterna con el canal rojo y para al leer", async () => {
    const { context, decode, onCode } = setup([null, null, " 7791 "]);

    await vi.advanceTimersByTimeAsync(0);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(context.getImageData).not.toHaveBeenCalled(); // 1.º: imagen tal cual

    await vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS);
    expect(decode).toHaveBeenCalledTimes(2);
    expect(context.putImageData).toHaveBeenCalledTimes(1); // 2.º: canal rojo

    await vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS);
    expect(onCode).toHaveBeenCalledWith("7791");

    await vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS * 5);
    expect(decode).toHaveBeenCalledTimes(3); // ya no sigue
  });

  it("al detenerlo no intenta más", async () => {
    const { decode, stop } = setup([]);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS * 5);
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it("un cuadro que falla no corta el lector", async () => {
    const { decode, onCode } = setup([]);
    decode.mockRejectedValueOnce(new Error("frame")).mockResolvedValueOnce("QR-1");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS);
    expect(onCode).toHaveBeenCalledWith("QR-1");
  });
});
