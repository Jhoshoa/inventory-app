import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StorefrontBoletaProvider } from "@/features/storefront/boleta";
import { VitrinaCard } from "@/features/storefront/templates/Vitrina";
import type { PublicStorefrontProduct } from "@/features/storefront/types";
import { SaleReceipt } from "@/features/sales/components/SaleReceipt";
import { SaleTotals } from "@/features/sales/components/SaleSummary";
import { makeSale } from "@/features/sales/test/fixtures";
import { StoreFormatProvider } from "./StoreFormatProvider";
import { BOLIVIA, storeLocaleFromStorefront, type StoreLocale } from "./storeLocale";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/t/tienda",
  useSearchParams: () => new URLSearchParams(),
}));

const CHILE: StoreLocale = { ...BOLIVIA, country: "CL", currency: "CLP", locale: "es-CL", timezone: "America/Santiago", currencyDecimals: 0, phonePrefix: "56", taxIdLabel: "RUT" };
const PERU: StoreLocale = { ...BOLIVIA, country: "PE", currency: "PEN", locale: "es-PE", timezone: "America/Lima", phonePrefix: "51", taxIdLabel: "RUC" };

const product: PublicStorefrontProduct = {
  id: "p-1",
  name: "Empanada",
  price: "1500.00",
  unit: "unidad",
  photo_url: null,
  available: true,
  low_stock: false,
  category: "Comida",
  category_id: "c-1",
  discount_type: null,
  discount_value: "0",
  effective_price: "1250.00",
};

describe("StoreFormatProvider", () => {
  it("sin proveedor es Bolivia, como siempre", () => {
    render(<SaleTotals sale={makeSale({ subtotal: "1250.00", total: "1250.00", discount_amount: "0" })} />);
    expect(screen.getAllByText(/Bs\s1\.250,00/).length).toBeGreaterThan(0);
  });

  it("los totales de una venta usan la moneda del negocio", () => {
    render(
      <StoreFormatProvider locale={CHILE}>
        <SaleTotals sale={makeSale({ subtotal: "1250.00", total: "1250.00", discount_amount: "0" })} />
      </StoreFormatProvider>,
    );
    expect(screen.getAllByText(/\$1\.250/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Bs/)).not.toBeInTheDocument();
  });

  it("el recibo pone el símbolo de la moneda en TOTAL", () => {
    render(
      <StoreFormatProvider locale={PERU}>
        <SaleReceipt sale={makeSale({ subtotal: "1250.00", total: "1250.00", discount_amount: "0" })} store={{ name: "Bodega", address: null, phone: null, logoUrl: null }} />
      </StoreFormatProvider>,
    );
    expect(screen.getByText("TOTAL S/")).toBeInTheDocument();
    expect(screen.queryByText(/TOTAL Bs/)).not.toBeInTheDocument();
  });

  it("el sticker del catálogo usa el símbolo y los decimales de la tienda", () => {
    render(
      <StoreFormatProvider locale={storeLocaleFromStorefront({ currency: "CLP", locale: "es-CL", timezone: "America/Santiago", phone_prefix: "56" })}>
        <StorefrontBoletaProvider slug="tienda">
          <VitrinaCard slug="tienda" product={product} />
        </StorefrontBoletaProvider>
      </StoreFormatProvider>,
    );
    expect(screen.getByText("$")).toBeInTheDocument();
    expect(screen.getByText("1.250")).toBeInTheDocument();
    expect(screen.getByText(/1\.500/).closest("p")).toHaveTextContent("Antes");
  });
});

describe("storeLocaleFromStorefront", () => {
  it("una API anterior (sin campos) es Bolivia", () => {
    expect(storeLocaleFromStorefront({ timezone: "America/La_Paz" })).toEqual(BOLIVIA);
  });

  it("el país sale del locale (para el prefijo del WhatsApp del cliente)", () => {
    expect(storeLocaleFromStorefront({ currency: "CLP", locale: "es-CL" }).country).toBe("CL");
    expect(storeLocaleFromStorefront({ currency: "BRL", locale: "pt-BR" }).country).toBe("BR");
  });

  it("toma los decimales de la moneda", () => {
    expect(storeLocaleFromStorefront({ currency: "CLP", locale: "es-CL" }).currencyDecimals).toBe(0);
    expect(storeLocaleFromStorefront({ currency: "PEN", locale: "es-PE" }).currencyDecimals).toBe(2);
  });
});
