import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    resolve: { alias: { "@": resolve(__dirname, "src/renderer") } },
  },
  preload: {
    // sandbox 下的 preload 只能是单个 CommonJS 文件。
    build: {
      rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } },
    },
  },
  renderer: {
    resolve: { alias: { "@": resolve(__dirname, "src/renderer") } },
    plugins: [react(), tailwindcss()],
  },
});
