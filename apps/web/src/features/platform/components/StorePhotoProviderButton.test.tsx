import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StorePhotoProvider } from "../types";
import { StorePhotoProviderButton } from "./StorePhotoProviderButton";

const setStorePhotoProvider = vi.fn();
vi.mock("../actions", async (original) => ({
  ...(await original<typeof import("../actions")>()),
  setStorePhotoProvider: (...a: unknown[]) => setStorePhotoProvider(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn() } }));

const current: StorePhotoProvider = { chosen: null, effective: "cloudinary", default: "cloudinary", r2_enabled: true };

describe("StorePhotoProviderButton", () => {
  beforeEach(() => setStorePhotoProvider.mockReset());

  it("pide un cambio y un motivo, y manda lo elegido", async () => {
    setStorePhotoProvider.mockResolvedValue({ ok: true, data: { ...current, chosen: "r2", effective: "r2" } });
    render(<StorePhotoProviderButton storeId="s1" storeName="Bazar" current={current} />);
    fireEvent.click(screen.getByRole("button", { name: "Cambiar" }));

    const save = screen.getByRole("button", { name: "Guardar" });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Cloudflare R2/ }));
    expect(save).toBeDisabled(); // falta el motivo
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Tienda nueva" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() => expect(setStorePhotoProvider).toHaveBeenCalledWith("s1", "r2", "Tienda nueva"));
  });

  it("no deja elegir R2 si el servidor no lo tiene y muestra el error de la API", async () => {
    setStorePhotoProvider.mockResolvedValue({ ok: false, status: 400, message: "R2 no está configurado" });
    render(<StorePhotoProviderButton storeId="s1" storeName="Bazar" current={{ ...current, r2_enabled: false }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cambiar" }));
    expect(screen.getByRole("radio", { name: /Cloudflare R2/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: /^Cloudinary/ }));
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Fijarla" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("R2 no está configurado");
  });
});
