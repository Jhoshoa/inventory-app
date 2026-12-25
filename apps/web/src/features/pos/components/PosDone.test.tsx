import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StoreFormatProvider } from "@/lib/format/StoreFormatProvider";
import { BOLIVIA, type StoreLocale } from "@/lib/format/storeLocale";
import { PosDone } from "./PosDone";

vi.mock("@/features/storefront-requests/actions", () => ({ updateStorefrontRequestStatusAction: vi.fn() }));

const CHILE: StoreLocale = { ...BOLIVIA, country: "CL", currency: "CLP", locale: "es-CL", timezone: "America/Santiago", currencyDecimals: 0, phonePrefix: "56", taxIdLabel: "RUT" };

function offline(received: string, total: number, change: number) {
  return { kind: "offline" as const, id: "q-1", total, paymentMethod: "efectivo" as const, createdAt: "2026-12-25T14:00:00Z", received, change, items: [] };
}

describe("PosDone · recibido y cambio", () => {
  it("en Chile, 5.000 recibido son cinco mil (no 5)", () => {
    render(
      <StoreFormatProvider locale={CHILE}>
        <PosDone finished={offline("5.000", 1250, 3750)} storeName="Tienda" sellerName={null} onNewSale={() => {}} />
      </StoreFormatProvider>,
    );
    expect(screen.getByText("Recibido").nextElementSibling).toHaveTextContent(/\$5\.000/);
    expect(screen.getByText("Dar de cambio").nextElementSibling).toHaveTextContent(/\$3\.750/);
  });

  it("en Bolivia, 50,50 sigue siendo cincuenta con cincuenta", () => {
    render(<PosDone finished={offline("50,50", 40, 10.5)} storeName="Tienda" sellerName={null} onNewSale={() => {}} />);
    expect(screen.getByText("Recibido").nextElementSibling).toHaveTextContent(/Bs\s50,50/);
  });
});
