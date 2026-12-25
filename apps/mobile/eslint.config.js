const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*", ".expo/*", "coverage/*"] },
  {
    // Capas (ARQUITECTURA.md §3.1): la interfaz no conoce la red ni la base.
    files: ["src/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["@/data/*", "@/session/*", "@/features/*"], message: "ui/ no depende de la app: recibe todo por props." }] }],
    },
  },
]);
