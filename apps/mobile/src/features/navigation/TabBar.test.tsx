import { fireEvent, render, screen } from "@testing-library/react-native";
import { TabBar, badgeText, type TabBarProps } from "./TabBar";

const mockPending = { data: 0 as number | undefined };
jest.mock("@/data/queries/orders", () => ({ usePendingOrders: () => mockPending }));

const ROUTES = ["index", "productos", "vender", "ventas", "mas"].map((name) => ({ key: `${name}-k`, name, params: undefined }));

function setup(index = 0) {
  const navigation = {
    emit: jest.fn(() => ({ defaultPrevented: false })),
    navigate: jest.fn(),
  };
  const props = {
    state: { index, routes: ROUTES },
    descriptors: {},
    emitter: { emit: navigation.emit },
    navigateToTab: navigation.navigate,
    insets: { top: 0, bottom: 24, left: 0, right: 0 },
  } as unknown as TabBarProps;
  return { navigation, props };
}

beforeEach(() => {
  mockPending.data = 0;
});

test("muestra las pestañas en el orden de la web, con Vender al centro", async () => {
  const { props } = setup();
  await render(<TabBar {...props} />);
  const tabs = screen.getAllByRole("tab").map((tab) => tab.props.testID);
  expect(tabs).toEqual(["tab-index", "tab-productos", "tab-vender", "tab-ventas", "tab-mas"]);
  expect(screen.getByText("Vender")).toBeTruthy();
});

test("marca la pestaña actual", async () => {
  const { props } = setup(3);
  await render(<TabBar {...props} />);
  expect(screen.getByTestId("tab-ventas").props.accessibilityState).toEqual({ selected: true });
  expect(screen.getByTestId("tab-index").props.accessibilityState).toEqual({ selected: false });
});

test("tocar otra pestaña navega; tocar la actual no", async () => {
  const { props, navigation } = setup(0);
  await render(<TabBar {...props} />);
  await fireEvent.press(screen.getByTestId("tab-vender"));
  expect(navigation.navigate).toHaveBeenCalledWith("vender-k");
  navigation.navigate.mockClear();
  await fireEvent.press(screen.getByTestId("tab-index"));
  expect(navigation.navigate).not.toHaveBeenCalled();
  expect(navigation.emit).toHaveBeenCalledWith(expect.objectContaining({ type: "tabPress", target: "index-k" }));
});

test("Más lleva los pedidos sin responder", async () => {
  mockPending.data = 3;
  const { props } = setup();
  await render(<TabBar {...props} />);
  expect(screen.getByTestId("tab-mas-badge")).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.getByLabelText("Más, 3 pedidos sin responder")).toBeTruthy();
});

test("sin pedidos pendientes no hay número", async () => {
  const { props } = setup();
  await render(<TabBar {...props} />);
  expect(screen.queryByTestId("tab-mas-badge")).toBeNull();
});

test("badgeText", () => {
  expect(badgeText(undefined)).toBeNull();
  expect(badgeText(0)).toBeNull();
  expect(badgeText(7)).toBe("7");
  expect(badgeText(150)).toBe("99+");
});
