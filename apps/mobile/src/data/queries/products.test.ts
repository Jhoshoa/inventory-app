import { csvUploadPart } from "./products";

const mockBytes = jest.fn();
jest.mock("expo-file-system", () => ({
  File: jest.fn().mockImplementation(() => ({ bytes: () => mockBytes() })),
}));
jest.mock("@/data/api", () => ({ api: { request: jest.fn() } }));
jest.mock("@/data/sync/syncEngine", () => ({ syncNow: jest.fn() }));
jest.mock("./home", () => ({ useScopeKey: () => "scope" }));

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  jest.clearAllMocks();
});

describe("csvUploadPart: el CSV elegido, listo para POST /products/import", () => {
  it("va como text/csv con el nombre del archivo (el servidor rechaza otro tipo)", async () => {
    mockBytes.mockResolvedValue(new Uint8Array([110, 97, 109, 101]));
    const part = await csvUploadPart("file:///cache/productos.csv", "productos.csv");
    expect(part.name).toBe("productos.csv");
    expect(part.type).toBe("text/csv");
    expect(Array.from(await part.bytes())).toEqual([110, 97, 109, 101]);
  });

  it("si el archivo no se deja leer como File (Expo Go: sin permiso READ), lo lee con fetch", async () => {
    mockBytes.mockRejectedValue(new Error("Missing 'READ' permission for accessing the file."));
    // "Café" en Latin-1 (como lo guarda Excel): se mandan los bytes tal cual, sin pasar a texto.
    const latin1 = new Uint8Array([67, 97, 102, 0xe9]);
    global.fetch = jest.fn().mockResolvedValue({ arrayBuffer: async () => latin1.buffer }) as never;
    const part = await csvUploadPart("file:///picker/productos.csv", "productos.csv");
    expect(global.fetch).toHaveBeenCalledWith("file:///picker/productos.csv");
    expect(Array.from(await part.bytes())).toEqual([67, 97, 102, 0xe9]);
  });
});
