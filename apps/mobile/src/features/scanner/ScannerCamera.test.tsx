import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { ScannerCamera } from "./ScannerCamera";
import { useScannerPrefs, zoomValue } from "./scannerPrefs";

const mockCamera: { props: Record<string, unknown> | null } = { props: null };
jest.mock("expo-camera", () => ({
  CameraView: (props: Record<string, unknown>) => {
    mockCamera.props = props;
    return null;
  },
}));

const scan = (data: string) => (mockCamera.props?.onBarcodeScanned as (event: { data: string }) => void)({ data });

describe("lector con cámara", () => {
  beforeEach(() => {
    mockCamera.props = null;
    useScannerPrefs.setState({ zoom: "normal", loaded: false });
  });

  it("acercar cambia el zoom de la cámara y se recuerda para la próxima", async () => {
    await render(<ScannerCamera onCode={jest.fn()} />);
    expect(mockCamera.props?.zoom).toBe(0);

    await fireEvent.press(screen.getByTestId("scanner-zoom-near"));

    expect(mockCamera.props?.zoom).toBe(zoomValue("near"));
    expect(zoomValue("near")).toBeGreaterThan(0);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith("inv.scanner_zoom", "near");
  });

  it("abre con el zoom guardado", async () => {
    await SecureStore.setItemAsync("inv.scanner_zoom", "nearer");
    await render(<ScannerCamera onCode={jest.fn()} />);
    await waitFor(() => expect(mockCamera.props?.zoom).toBe(zoomValue("nearer")));
  });

  it("la linterna empieza apagada y se prende con el botón", async () => {
    await render(<ScannerCamera onCode={jest.fn()} />);
    expect(mockCamera.props?.enableTorch).toBe(false);

    await fireEvent.press(screen.getByTestId("scanner-torch"));

    expect(mockCamera.props?.enableTorch).toBe(true);
  });

  it("pasa el código leído y lee los mismos formatos (incluido QR)", async () => {
    const onCode = jest.fn();
    await render(<ScannerCamera onCode={onCode} />);

    await act(async () => scan("7791234567890"));

    expect(onCode).toHaveBeenCalledWith("7791234567890");
    expect((mockCamera.props?.barcodeScannerSettings as { barcodeTypes: string[] }).barcodeTypes).toEqual(
      expect.arrayContaining(["ean13", "code128", "qr"]),
    );
  });

  it("si en 5 s no lee nada, sugiere cómo ayudarlo; al leer, el consejo se va", async () => {
    jest.useFakeTimers();
    try {
      await render(<ScannerCamera onCode={jest.fn()} />);
      expect(screen.queryByTestId("scanner-tip")).toBeNull();

      await act(async () => jest.advanceTimersByTime(5000));
      expect(screen.getByTestId("scanner-tip")).toBeTruthy();

      await act(async () => scan("7791"));
      expect(screen.queryByTestId("scanner-tip")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
