import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Keyboard } from "react-native";
import { StackTabBar } from "./StackTabBar";
import { activeTabFor, isTabRoot, showsStackTabBar } from "./tabBarRoutes";

let mockPath = "/ajustes";
const mockRouter = { navigate: jest.fn() };
jest.mock("expo-router", () => ({ usePathname: () => mockPath, useRouter: () => mockRouter }));
jest.mock("@/data/queries/orders", () => ({ usePendingOrders: () => ({ data: 2 }) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockPath = "/ajustes";
});

describe("dónde va la barra de abajo (como la web)", () => {
  it("en las pantallas para mirar y moverse", () => {
    for (const path of ["/ajustes", "/ajustes/tienda", "/ajustes/perfil", "/ajustes/equipo", "/caja", "/reportes", "/reportes/cierres", "/pedidos", "/pedidos/o1", "/transferencias", "/transferencias/t1", "/productos/p1", "/ventas/v1", "/ajustes/categorias", "/ajustes/lugares", "/borrar-cuenta"]) {
      expect([path, showsStackTabBar(path)]).toEqual([path, true]);
    }
  });

  it("no en los pasos con un final ni en las raíces de las pestañas (ya la tienen)", () => {
    for (const path of ["/vender/cobrar", "/vender/escanear", "/productos/nuevo", "/productos/importar", "/productos/editar/p1", "/productos/stock/p1", "/ajustes/etiquetas", "/ajustes/categorias/nueva", "/ajustes/categorias/c1", "/ajustes/lugares/nuevo", "/ajustes/lugares/l1", "/ajustes/equipo/invitar", "/ajustes/equipo/u1", "/ajustes/sucursales/nueva", "/ajustes/sucursales/b1", "/transferencias/nueva", "/transferencias/cargar", "/transferencias/editar/t1", "/", "/productos", "/vender", "/ventas", "/mas"]) {
      expect([path, showsStackTabBar(path)]).toEqual([path, false]);
    }
    expect(isTabRoot("/productos/")).toBe(true);
  });

  it("marca la pestaña de donde viene cada pantalla", () => {
    expect(activeTabFor("/productos/p1")).toBe("productos");
    expect(activeTabFor("/ajustes/categorias")).toBe("productos");
    expect(activeTabFor("/ventas/v1")).toBe("ventas");
    expect(activeTabFor("/ventas-por-revisar")).toBe("ventas");
    expect(activeTabFor("/ajustes")).toBe("mas");
    expect(activeTabFor("/reportes/stock")).toBe("mas");
    expect(activeTabFor("/caja")).toBe("mas");
    expect(activeTabFor("/")).toBe("index");
  });
});

describe("StackTabBar", () => {
  it("en Configuración marca Más, lleva los pedidos y vuelve a cada pestaña", async () => {
    await render(<StackTabBar />);
    expect(screen.getByTestId("tab-mas").props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId("tab-mas-badge")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("tab-productos"));
    expect(mockRouter.navigate).toHaveBeenLastCalledWith("/productos");
    await fireEvent.press(screen.getByTestId("tab-index"));
    expect(mockRouter.navigate).toHaveBeenLastCalledWith("/");
    // Tocar la marcada vuelve a la raíz de Más.
    await fireEvent.press(screen.getByTestId("tab-mas"));
    expect(mockRouter.navigate).toHaveBeenLastCalledWith("/mas");
  });

  it("no aparece al cobrar", async () => {
    mockPath = "/vender/cobrar";
    await render(<StackTabBar />);
    expect(screen.queryByTestId("tab-mas")).toBeNull();
  });

  it("se esconde con el teclado abierto", async () => {
    const listeners: Record<string, () => void> = {};
    const spy = jest.spyOn(Keyboard, "addListener").mockImplementation(((event: string, handler: () => void) => {
      listeners[event] = handler;
      return { remove: jest.fn() };
    }) as never);
    await render(<StackTabBar />);
    expect(screen.getByTestId("tab-mas")).toBeTruthy();
    await act(async () => listeners.keyboardDidShow());
    expect(screen.queryByTestId("tab-mas")).toBeNull();
    await act(async () => listeners.keyboardDidHide());
    expect(screen.getByTestId("tab-mas")).toBeTruthy();
    spy.mockRestore();
  });
});
