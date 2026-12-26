import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": resolve(import.meta.dirname, "src/renderer") } },
  test: { include: ["src/**/*.test.{ts,tsx}", "scripts/*.test.mjs"], environment: "node" },
});
