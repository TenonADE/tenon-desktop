import { defineConfig } from "@playwright/test";

export default defineConfig({
  // 文件名避开常规 e2e 的 *.spec.ts 和 *.test.ts。
  testMatch: "**/screens.ts",
  fullyParallel: true,
  workers: 4,
  reporter: "list",
  outputDir: process.env.GALLERY + "/results",
  timeout: 90_000,
  expect: { timeout: 15_000 },
});
