import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useHardwareScanner } from "./useHardwareScanner";

function Screen({ onScan, dialog = false }: { onScan: (code: string) => void; dialog?: boolean }) {
  useHardwareScanner(onScan);
  return (
    <div>
      <button type="button">Cobrar</button>
      <input aria-label="Cliente" />
      {dialog ? <div role="dialog">Confirmar</div> : null}
    </div>
  );
}

/** Lo que hace un lector "de teclado": cada carácter y Enter, seguidos. */
function scan(target: Element, code: string) {
  for (const key of code) target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  target.dispatchEvent(enter);
  return enter;
}

describe("useHardwareScanner", () => {
  it("con el foco en un botón, entrega el código y el Enter no toca el botón", () => {
    const onScan = vi.fn();
    render(<Screen onScan={onScan} />);
    const button = screen.getByRole("button", { name: "Cobrar" });
    button.focus();

    const enter = scan(button, "7791234567890");

    expect(onScan).toHaveBeenCalledWith("7791234567890");
    expect(enter.defaultPrevented).toBe(true);
  });

  it("sin foco (en la página) también lo entrega", () => {
    const onScan = vi.fn();
    render(<Screen onScan={onScan} />);

    scan(document.body, "PAN-01");

    expect(onScan).toHaveBeenCalledWith("PAN-01");
  });

  it("con el cursor en un campo no se mete: el campo lo recibe como siempre", () => {
    const onScan = vi.fn();
    render(<Screen onScan={onScan} />);

    const enter = scan(screen.getByLabelText("Cliente"), "7791234567890");

    expect(onScan).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(false);
  });

  it("con una ventana abierta no hace nada", () => {
    const onScan = vi.fn();
    render(<Screen onScan={onScan} dialog />);

    scan(document.body, "7791234567890");

    expect(onScan).not.toHaveBeenCalled();
  });

  it("un Enter suelto (sin código antes) sigue funcionando normal", () => {
    const onScan = vi.fn();
    render(<Screen onScan={onScan} />);

    const enter = scan(document.body, "");

    expect(onScan).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(false);
  });
});
