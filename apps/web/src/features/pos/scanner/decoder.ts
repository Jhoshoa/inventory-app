/**
 * Decodifica un canvas con el mejor lector que tenga el navegador:
 *
 * 1. **`BarcodeDetector`** (nativo: Chrome y Edge en Android, ChromeOS, macOS). Es el lector
 *    del sistema, más rápido y más tolerante a códigos chicos, curvos o con poco contraste.
 * 2. **ZXing** (JavaScript) donde no exista (Safari, Firefox, Chrome en Windows/Linux), con
 *    `TRY_HARDER`: busca con más empeño en cada cuadro.
 *
 * Los dos leen los mismos formatos que el lector del celular.
 */

type DetectedBarcode = { rawValue: string };
type NativeDetector = { detect(source: CanvasImageSource): Promise<DetectedBarcode[]> };
type NativeDetectorClass = {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
};

const NATIVE_FORMATS = ["qr_code", "ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39"];

export type FrameDecoder = { kind: "native" | "zxing"; decode(canvas: HTMLCanvasElement): Promise<string | null> };

export async function createFrameDecoder(): Promise<FrameDecoder> {
  const native = await nativeDecoder();
  return native ?? (await zxingDecoder());
}

async function nativeDecoder(): Promise<FrameDecoder | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    const formats = NATIVE_FORMATS.filter((format) => supported.includes(format));
    // Sin QR o sin EAN no sirve para nuestras etiquetas ni para los productos: mejor ZXing.
    if (!formats.includes("qr_code") || !formats.includes("ean_13")) return null;
    const detector = new Detector({ formats });
    return {
      kind: "native",
      async decode(canvas) {
        const found = await detector.detect(canvas);
        return found.find((code) => code.rawValue.trim())?.rawValue ?? null;
      },
    };
  } catch {
    return null;
  }
}

async function zxingDecoder(): Promise<FrameDecoder> {
  // Se carga solo al abrir la cámara: el decodificador no pesa en Vender hasta que se usa.
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
    import("@zxing/browser"),
    import("@zxing/library"),
  ]);
  const hints = new Map<unknown, unknown>([
    [
      DecodeHintType.POSSIBLE_FORMATS,
      [
        BarcodeFormat.QR_CODE,
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
      ],
    ],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  const reader = new BrowserMultiFormatReader(hints as Map<never, never>);
  return {
    kind: "zxing",
    async decode(canvas) {
      try {
        return reader.decodeFromCanvas(canvas).getText();
      } catch {
        return null; // Nada en este cuadro (NotFoundException): se intenta con el siguiente.
      }
    },
  };
}
