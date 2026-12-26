import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
// @ts-expect-error 脚本没有类型声明。
import { iconUsage } from "./scripts/icon-usage.mjs";
// @ts-expect-error 脚本没有类型声明。
import { stagePluginPages } from "./scripts/design-plugins.mjs";
// @ts-expect-error 脚本没有类型声明。
import { sourceMarks } from "./scripts/source-marks.mjs";

const { DESIGN_BUILD = "0", DESIGN_COMMIT = "dev", DESIGN_URL = "", DESIGN_KEY = "" } = process.env;
// package.json 的 main 是正式版入口，从源码运行设计版时要另外指定。
process.env.ELECTRON_ENTRY = "out-design/main/index.js";

export default defineConfig({
  main: {
    define: {
      __DESIGN_BUILD__: JSON.stringify(Number(DESIGN_BUILD)),
      __DESIGN_COMMIT__: JSON.stringify(DESIGN_COMMIT),
      __DESIGN_URL__: JSON.stringify(DESIGN_URL),
      __DESIGN_KEY__: JSON.stringify(DESIGN_KEY),
    },
    build: { outDir: "out-design/main", rollupOptions: { input: { index: resolve(__dirname, "src/main/designer/index.ts") } } },
  },
  preload: {
    // sandbox 下的 preload 只能是单个 CommonJS 文件。
    build: {
      outDir: "out-design/preload",
      rollupOptions: {
        input: { index: resolve(__dirname, "src/preload/designer.ts") },
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    define: { "import.meta.env.VITE_DESIGN": "true" },
    resolve: { alias: { "@": resolve(__dirname, "src/renderer") } },
    plugins: [iconUsage(), sourceMarks(), react(), tailwindcss(), {
      // 看某个状态时，先换掉 localStorage 再运行 App。
      name: "tenon-design-boot",
      transformIndexHtml: { order: "pre", handler: () => [{ tag: "script", attrs: { type: "module", src: "/designer/states/kit/boot.ts" }, injectTo: "body-prepend" }] },
    }],
    // 内置插件的网页。
    publicDir: stagePluginPages(__dirname),
    build: { outDir: "out-design/renderer" },
  },
});
