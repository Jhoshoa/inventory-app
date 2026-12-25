// Módulos nativos que no existen en Node: se reemplazan por dobles simples.
jest.mock("expo-secure-store", () => {
  const store = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK: "AFTER_FIRST_UNLOCK",
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void store.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void store.delete(key)),
    __store: store,
  };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock("@react-native-community/netinfo", () => require("@react-native-community/netinfo/jest/netinfo-mock.js"));

// Los íconos son SVG (y el paquete solo trae .mjs): en las pruebas, una vista vacía por ícono.
jest.mock("lucide-react-native", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require("react-native");
  return new Proxy({}, { get: (_target, name) => (name === "__esModule" ? true : View) });
});

// Reanimated: el Skeleton solo usa la animación de opacidad; en pruebas queda quieto.
jest.mock("react-native-reanimated", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: (factory: () => object) => factory(),
    useReducedMotion: () => true,
    withRepeat: (value: unknown) => value,
    withTiming: (value: unknown) => value,
  };
});
