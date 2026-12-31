import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ScannerCameraControls } from "../scanner/camera";
import { PosCameraScanner } from "./PosCameraScanner";

const openScannerCamera = vi.fn();
const startScanLoop = vi.fn();

vi.mock("../scanner/camera", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../scanner/camera")>()),
  openScannerCamera: (...args: unknown[]) => openScannerCamera(...args),
}));
vi.mock("../scanner/decoder", () => ({ createFrameDecoder: async () => ({ kind: "zxing", decode: async () => null }) }));
vi.mock("../scanner/scanLoop", () => ({ startScanLoop: (...args: unknown[]) => startScanLoop(...args) }));

/** La cámara abre bien; `stop` es lo que la libera. */
function cameraOpens(extra: Partial<ScannerCameraControls> = {}) {
  const camera: ScannerCameraControls = {
    zoom: null,
    hasTorch: false,
    setZoom: vi.fn(async () => {}),
    setTorch: vi.fn(async () => {}),
    stop: vi.fn(),
    ...extra,
  };
  openScannerCamera.mockResolvedValue(camera);
  const stopLoop = vi.fn();
  startScanLoop.mockReturnValue(stopLoop);
  return { camera, stopLoop };
}

/** Lo que el lector "lee" (lo que entregaría startScanLoop). */
function read(code: string) {
  const { onCode } = startScanLoop.mock.calls.at(-1)![0] as { onCode: (code: string) => void };
  act(() => onCode(code));
}

let visibility: DocumentVisibilityState = "visible";
function setPageVisibility(state: DocumentVisibilityState) {
  visibility = state;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

describe("PosCameraScanner", () => {
  beforeAll(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  });

  afterEach(() => {
    openScannerCamera.mockReset();
    startScanLoop.mockReset();
    window.localStorage.clear();
    visibility = "visible";
    vi.useRealTimers();
  });

  it("reports the detected code and stops the camera", async () => {
    const { camera } = cameraOpens();
    const onDetected = vi.fn();
    render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={onDetected} />);
    await waitFor(() => expect(startScanLoop).toHaveBeenCalledTimes(1));

    read("QR-1");

    expect(onDetected).toHaveBeenCalledWith("QR-1");
    expect(camera.stop).toHaveBeenCalled();
  });

  it("explains when camera permission is denied", async () => {
    openScannerCamera.mockRejectedValue(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }));

    render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);

    expect(await screen.findByText("Permite la cámara en tu navegador o escribe el código.")).toBeInTheDocument();
  });

  it("does not start the camera while closed", () => {
    render(<PosCameraScanner open={false} onOpenChange={vi.fn()} onDetected={vi.fn()} />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(openScannerCamera).not.toHaveBeenCalled();
  });

  it("releases the camera and stops reading when the window closes", async () => {
    const { camera, stopLoop } = cameraOpens();
    const { rerender } = render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await waitFor(() => expect(startScanLoop).toHaveBeenCalledTimes(1));

    rerender(<PosCameraScanner open={false} onOpenChange={vi.fn()} onDetected={vi.fn()} />);

    expect(camera.stop).toHaveBeenCalledTimes(1);
    expect(stopLoop).toHaveBeenCalledTimes(1);
  });

  it("releases the camera when leaving the screen", async () => {
    const { camera } = cameraOpens();
    const { unmount } = render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await waitFor(() => expect(startScanLoop).toHaveBeenCalledTimes(1));

    unmount();

    expect(camera.stop).toHaveBeenCalledTimes(1);
  });

  it("turns the camera off while the app is in the background and back on when it returns", async () => {
    const { camera } = cameraOpens();
    render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await waitFor(() => expect(startScanLoop).toHaveBeenCalledTimes(1));

    setPageVisibility("hidden");
    expect(camera.stop).toHaveBeenCalledTimes(1);

    setPageVisibility("visible");
    await waitFor(() => expect(startScanLoop).toHaveBeenCalledTimes(2));

    setPageVisibility("hidden");
    expect(camera.stop).toHaveBeenCalledTimes(2);
  });

  it("never opens the camera while the app is in the background", async () => {
    cameraOpens();
    visibility = "hidden";

    render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await act(async () => {});

    expect(openScannerCamera).not.toHaveBeenCalled();
  });

  it("releases the camera even if the window closes while it is still opening", async () => {
    // Por ejemplo, mientras el navegador todavía pregunta por el permiso.
    const stop = vi.fn();
    let finishOpening: (camera: ScannerCameraControls) => void = () => {};
    openScannerCamera.mockImplementation(() => new Promise((resolve) => (finishOpening = resolve)));
    const { rerender } = render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await waitFor(() => expect(openScannerCamera).toHaveBeenCalledTimes(1));

    rerender(<PosCameraScanner open={false} onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await act(async () => finishOpening({ zoom: null, hasTorch: false, setZoom: vi.fn(), setTorch: vi.fn(), stop }));

    expect(stop).toHaveBeenCalledTimes(1);
    expect(startScanLoop).not.toHaveBeenCalled();
  });

  it("offers 2×/3× zoom when the camera allows it and remembers the choice", async () => {
    const { camera } = cameraOpens({ zoom: { min: 1, max: 8 } });
    const { rerender } = render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);

    fireEvent.click(await screen.findByRole("radio", { name: "2×" }));

    expect(camera.setZoom).toHaveBeenCalledWith(2);
    expect(screen.getByRole("radio", { name: "2×" })).toHaveAttribute("aria-checked", "true");

    // La próxima vez abre con 2×.
    rerender(<PosCameraScanner open={false} onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    const again = cameraOpens({ zoom: { min: 1, max: 8 } });
    rerender(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await waitFor(() => expect(again.camera.setZoom).toHaveBeenCalledWith(2));
  });

  it("hides zoom and flashlight when the camera does not allow them", async () => {
    cameraOpens();
    render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await waitFor(() => expect(startScanLoop).toHaveBeenCalledTimes(1));

    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Linterna" })).not.toBeInTheDocument();
  });

  it("turns the flashlight on and off", async () => {
    const { camera } = cameraOpens({ hasTorch: true });
    render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);

    const torch = await screen.findByRole("switch", { name: "Linterna" });
    fireEvent.click(torch);
    expect(camera.setTorch).toHaveBeenLastCalledWith(true);
    fireEvent.click(torch);
    expect(camera.setTorch).toHaveBeenLastCalledWith(false);
  });

  it("after 5 s without reading, explains how to help it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    cameraOpens({ hasTorch: true, zoom: { min: 1, max: 4 } });
    render(<PosCameraScanner open onOpenChange={vi.fn()} onDetected={vi.fn()} />);
    await waitFor(() => expect(startScanLoop).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await act(async () => vi.advanceTimersByTime(5000));

    expect(screen.getByRole("status")).toHaveTextContent("toca «2×»; con poca luz, prende la linterna");
  });
});
