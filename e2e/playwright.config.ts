import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const plugins = `${__dirname}/../../plugins`;
export default defineConfig({
  workers: 4,
  fullyParallel: true,
  projects: [
    { name: "desktop", testDir: "." },
    ...(existsSync(plugins) ? [{ name: "plugins", testDir: "../../plugins", testMatch: "*/test/e2e/*.spec.ts" }] : []),
  ],
  reporter: "list",
  outputDir: "artifacts/results",
  timeout: 120_000,
  expect: { timeout: 15_000 },
});
