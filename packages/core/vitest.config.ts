import { defineConfig } from "vitest/config";

// Node, sin jsdom: el core no puede depender del navegador.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
