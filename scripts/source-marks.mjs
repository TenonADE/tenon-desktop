// 设计版专用的 vite 插件：给每个元素写上它在源码里的位置，反馈里的红线靠它找到代码。
import { relative } from "node:path";
import { parseSync } from "vite";

/** React 自带的，不接受多余的属性。 */
const BUILT_IN = new Set(["Fragment", "StrictMode", "Suspense", "Activity", "Profiler"]);

/** 收集 JSX 元素名后面的位置。组件也加，会往下传属性的组件就能定位到调用它的那一行。 */
function collect(node, ends) {
  if (!node || typeof node !== "object") return;
  if (node.type === "JSXOpeningElement" && !BUILT_IN.has((node.name.property ?? node.name).name)) {
    ends.push((node.typeArguments ?? node.name).end);
  }
  for (const value of Object.values(node)) collect(value, ends);
}

export function sourceMarks() {
  let root;
  return {
    name: "tenon-source-marks",
    enforce: "pre",
    // 渲染层的根目录就是 src/renderer。electron-vite 会把本文件并进配置里，不能按本文件的位置算。
    configResolved(config) {
      root = config.root;
    },
    transform(code, id) {
      const file = relative(root, id.split("?")[0]);
      if (!file.endsWith(".tsx") || file.endsWith(".test.tsx") || file.startsWith("..") || file.startsWith("designer/")) return;
      const { program, errors } = parseSync(file, code, { lang: "tsx" });
      if (errors.length) this.error(errors[0].message);
      const ends = [];
      collect(program, ends);
      ends.sort((a, b) => a - b);
      let [out, last, line] = ["", 0, 1];
      for (const end of ends) {
        const part = code.slice(last, end);
        line += part.split("\n").length - 1;
        // 紧跟在元素名后面，调用处传进来的 data-src 能盖过它。
        out += `${part} data-src="${file}:${line}"`;
        last = end;
      }
      // 没有增减行，行号不变，不用 sourcemap。
      return { code: out + code.slice(last), map: null };
    },
  };
}
