import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreLocaleSettings } from "../types";
import { StoreLocaleForm, sampleAmount, timeIn } from "./StoreLocaleForm";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../actions", () => ({ updateStoreLocaleAction: vi.fn() }));

const settings: StoreLocaleSettings = {
  country: "BO",
  currency: "BOB",
  locale: "es-BO",
  timezone: "America/La_Paz",
  currency_locked: false,
  timezone_locked: false,
  countries: [
    { code: "BO", name: "Bolivia", currency: "BOB", currencies: ["BOB", "USD"], locale: "es-BO", timezones: ["America/La_Paz"], phone_prefix: "591", tax_id_label: "NIT" },
    { code: "CL", name: "Chile", currency: "CLP", currencies: ["CLP", "USD"], locale: "es-CL", timezones: ["America/Santiago", "Pacific/Easter"], phone_prefix: "56", tax_id_label: "RUT" },
    { code: "EC", name: "Ecuador", currency: "USD", currencies: ["USD"], locale: "es-EC", timezones: ["America/Guayaquil"], phone_prefix: "593", tax_id_label: "RUC" },
  ],
  currencies: [
    { code: "BOB", name: "Boliviano", decimals: 2 },
    { code: "CLP", name: "Peso chileno", decimals: 0 },
    { code: "USD", name: "Dólar estadounidense", decimals: 2 },
  ],
};

describe("StoreLocaleForm", () => {
  it("muestra un monto de ejemplo con la moneda y el país", () => {
    expect(sampleAmount("es-BO", "BOB")).toMatch(/Bs\s?1\.250,00/);
    expect(sampleAmount("es-CL", "CLP")).toMatch(/\$\s?1\.250$/);
    expect(timeIn("America/La_Paz", new Date("2026-12-25T12:00:00Z"))).toBe("08:00");
  });

  it("el país sugiere moneda y zona", () => {
    render(<StoreLocaleForm initial={settings} />);
    fireEvent.change(screen.getByLabelText("País"), { target: { value: "CL" } });
    expect((screen.getByLabelText("Moneda") as HTMLSelectElement).value).toBe("CLP");
    expect((screen.getByLabelText("Zona horaria") as HTMLSelectElement).value).toBe("America/Santiago");
    expect(screen.getByTestId("sample-amount").textContent).toMatch(/\$\s?1\.250$/);
    expect(screen.getByRole("button", { name: "Guardar" })).toBeEnabled();
  });

  it("con la moneda fija no deja cambiarla y solo ofrece países con esa moneda", () => {
    render(<StoreLocaleForm initial={{ ...settings, currency_locked: true }} />);
    expect(screen.getByLabelText("Moneda")).toBeDisabled();
    expect(screen.getByText(/La moneda quedó fija/)).toBeInTheDocument();
    const countries = Array.from((screen.getByLabelText("País") as HTMLSelectElement).options).map((o) => o.value);
    expect(countries).toEqual(["BO"]);
  });

  it("con la caja abierta no deja cambiar la zona", () => {
    render(<StoreLocaleForm initial={{ ...settings, country: "CL", currency: "CLP", locale: "es-CL", timezone: "America/Santiago", timezone_locked: true }} />);
    expect(screen.getByLabelText("Zona horaria")).toBeDisabled();
    expect(screen.getByText("Cierra la caja antes de cambiar la zona horaria.")).toBeInTheDocument();
  });
});
