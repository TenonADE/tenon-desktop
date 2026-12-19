import { defineConfig } from "@playwright/test";

export default defineConfig({
  workers: 1,
  reporter: "list",
  outputDir: "artifacts/results",
  timeout: 60_000,
  expect: { timeout: 15_000 },
});
