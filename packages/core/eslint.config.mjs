// Frontera del core (plan móvil §4.1): corre igual en Next (navegador y servidor) y en
// React Native, así que no puede usar nada de esos entornos.
import tseslint from "typescript-eslint";

const PLATFORM_MODULES = ["react", "react-*", "next", "next/*", "dexie", "expo", "expo-*", "@react-native*/*", "react-native"];
const BROWSER_GLOBALS = ["window", "document", "localStorage", "sessionStorage", "navigator", "indexedDB", "location"];

export default tseslint.config(
  // src/api/schema.ts lo genera openapi-typescript (`pnpm api:types`).
  { ignores: ["node_modules/**", "src/api/schema.ts"] },
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: PLATFORM_MODULES, message: "El core es TS puro: esto va en apps/web o apps/mobile." }] },
      ],
      "no-restricted-globals": [
        "error",
        ...BROWSER_GLOBALS.map((name) => ({ name, message: "El core no corre solo en el navegador: pásalo por parámetro." })),
      ],
    },
  },
);
