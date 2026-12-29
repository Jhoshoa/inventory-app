import { describe, expect, it } from "vitest";
import { storeFormat } from "../format/storeFormat";
import { discountSummary, filterSettingsGroups, settingsPlanLine, teamSummary, visibleSettingsGroups } from "./sections";

const keys = (groups: ReturnType<typeof visibleSettingsGroups>) => groups.flatMap((group) => group.sections.map((section) => section.key));

const store = {
  allow_percentage_discount: true,
  max_percentage_discount: "10.00",
  allow_manual_discount: false,
  max_manual_discount_amount: "0.00",
  allow_cashier_discount_override: false,
};

describe("secciones de Configuración (web y celular)", () => {
  it("tiene los tres grupos del índice en el orden de la web", () => {
    expect(visibleSettingsGroups({ sucursales: true }).map((group) => [group.title, group.sections.map((section) => section.label)])).toEqual([
      ["Tu negocio", ["Datos de la tienda", "País y moneda", "Sucursales", "Precios y descuentos"]],
      ["Ventas en línea", ["Catálogo público"]],
      ["Equipo y cuenta", ["Usuarios y permisos", "Plan y pagos", "Mi perfil"]],
    ]);
  });

  it("el buscador encuentra por palabras, sin acentos, y respeta las opcionales", () => {
    expect(keys(filterSettingsGroups("WhatsApp"))).toEqual(["catalogo"]);
    expect(keys(filterSettingsGroups("contrasena"))).toEqual(["perfil"]);
    expect(keys(filterSettingsGroups("sucursal"))).toEqual([]);
    expect(keys(filterSettingsGroups("sucursal", { sucursales: true }))).toEqual(["sucursales"]);
    expect(filterSettingsGroups("zzz")).toEqual([]);
  });

  it("resume descuentos y equipo", () => {
    expect(discountSummary(store, storeFormat({ country: "PE", currency: "PEN", locale: "es-PE", timezone: "America/Lima" } as never))).toBe("Hasta 10%");
    expect(discountSummary({ ...store, allow_percentage_discount: false }, storeFormat({ country: "PE", currency: "PEN", locale: "es-PE", timezone: "America/Lima" } as never))).toBe("Sin descuentos al cobrar");
    expect(teamSummary(3, 0)).toBe("3 personas");
  });

  it("la línea del plan", () => {
    expect(settingsPlanLine("active", null)).toBe("Plan Suscripto");
    expect(settingsPlanLine("trial", 9)).toBe("Plan Prueba · quedan 9 días");
    expect(settingsPlanLine("trial", 1)).toBe("Plan Prueba · queda 1 día");
    expect(settingsPlanLine("trial", 0)).toBe("Plan Prueba");
    expect(settingsPlanLine(null, null)).toBeNull();
    expect(settingsPlanLine("raro", null)).toBeNull();
  });
});
