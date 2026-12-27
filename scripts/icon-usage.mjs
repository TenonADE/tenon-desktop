// 设计版专用的 vite 插件：扫描源码里用到的图标，内容替换掉 designer/icon-usage.ts 这个空壳，供“图标”总览页使用。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parseSync } from "vite";

/** 配置表在这些文件里、粗细由别的文件决定的，扫不出来，单独说明。 */
const TABLES = {
  "components/ui/place-icons.tsx": ["selected", "fixed"], // 图标选择器里选中时填充，项目头像里固定填充
  "components/panels/panel-icon.tsx": ["selected"], // 图标栏里选中时填充
};

const kebab = (name) => name.replace(/([a-z0-9])([A-Z])|([a-z])([0-9])/g, "$1$3-$2$4").replace(/([A-Z])([A-Z][a-z])/g, "$1-$2").toLowerCase();

function parse(file, code) {
  const { program, errors } = parseSync(file, code);
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
  return program;
}

/** 深度遍历语法树。enter 返回 false 时不再往下。 */
function walk(node, enter) {
  if (!node || typeof node !== "object") return;
  if (node.type && enter(node) === false) return;
  for (const value of Object.values(node)) walk(value, enter);
}

const lineAt = (code, offset) => code.slice(0, offset).split("\n").length;

/** 取值里有没有 "fill"：固定写死是 fixed，条件切换是 selected。 */
function fillKind(value) {
  const node = value?.type === "JSXExpressionContainer" ? value.expression : value;
  if (node?.value === "fill") return "fixed";
  if (node?.type === "ConditionalExpression" && [node.consequent, node.alternate].some((side) => side.value === "fill")) return "selected";
}

/** 一个文件里从 @phosphor-icons/react 引入并实际用到的图标。 */
export function scanPhosphor(file, code) {
  const program = parse(file, code);
  const locals = new Map();
  for (const node of program.body) {
    if (node.type !== "ImportDeclaration" || node.source.value !== "@phosphor-icons/react" || node.importKind === "type") continue;
    for (const spec of node.specifiers) {
      const name = spec.imported?.name;
      if (spec.importKind !== "type" && name?.endsWith("Icon") && name !== "Icon") locals.set(spec.local.name, name);
    }
  }
  if (!locals.size) return [];
  const uses = [];
  /** 不是直接写在图标上的粗细，归给这个文件里当值传递的图标。 */
  const passed = new Set();
  walk(program, function enter(node) {
    // typeof XIcon 只是类型。
    if (node.type === "ImportDeclaration" || node.type === "TSTypeQuery" || node.type === "JSXClosingElement") return false;
    if (node.type === "JSXOpeningElement") {
      const name = locals.get(node.name.name);
      const kind = fillKind(node.attributes.find((attr) => attr.name?.name === "weight")?.value);
      if (name) uses.push({ name, line: lineAt(code, node.start), fill: kind });
      else if (kind) passed.add(kind);
    } else if (node.type === "Property" && !node.computed) {
      // createElement 的参数里写的粗细。
      const kind = node.key.name === "weight" && fillKind(node.value);
      if (kind) passed.add(kind);
      walk(node.value, enter);
      return false;
    } else if (node.type === "Identifier" && locals.has(node.name)) {
      uses.push({ name: locals.get(node.name), line: lineAt(code, node.start), value: true });
    }
  });
  const table = TABLES[file] ?? [];
  return uses.map(({ name, line, fill, value }) => ({ name, line, fills: value ? [...new Set([...passed, ...table])] : fill ? [fill] : [] }));
}

const sources = (dir) => readdirSync(dir, { recursive: true }).map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /\.tsx?$/.test(file) && !/\.(test|d)\.tsx?$/.test(file)).sort();

export function scanDesktop(root) {
  const icons = new Map();
  for (const file of sources(root)) {
    if (file.startsWith("designer/")) continue;
    for (const { name, line, fills } of scanPhosphor(file, readFileSync(join(root, file), "utf8"))) {
      const icon = icons.get(name) ?? { name: kebab(name.slice(0, -4)), component: name, uses: [], selected: false, fixed: false };
      icons.set(name, icon);
      icon.uses.push(`${file}:${line}`);
      for (const fill of fills) icon[fill] = true;
    }
  }
  return [...icons.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Agent 品牌标志：harness-mark.tsx 里 marks 的键。 */
export function scanBrands(root) {
  const file = "components/harness-mark.tsx";
  const names = [];
  walk(parse(file, readFileSync(join(root, file), "utf8")), (node) => {
    if (node.type === "VariableDeclarator" && node.id.name === "marks") names.push(...node.init.properties.map((item) => item.key.name));
  });
  return names;
}

/** 插件网页里自己用 PATHS 画的图标：路径在 ui/dom.ts，用处是其他文件里的 icon("名字") 和 button("名字")。 */
function scanPaths(dir, plugin) {
  const ui = join(dir, "src/ui");
  const dom = readFileSync(join(ui, "dom.ts"), "utf8");
  const icons = [];
  walk(parse("dom.ts", dom), (node) => {
    if (node.type !== "VariableDeclarator" || node.id.name !== "PATHS") return;
    const object = node.init.type === "TSAsExpression" ? node.init.expression : node.init;
    for (const { key, value } of object.properties) icons.push({ name: `${plugin}-${key.name}`, plugin, library: "手写路径", stroke: 1.2, size: 16, nodes: [["path", { d: value.value }]], uses: [] });
  });
  for (const file of sources(ui)) {
    const code = readFileSync(join(ui, file), "utf8");
    walk(parse(file, code), (node) => {
      if (node.type !== "CallExpression" || !["icon", "button", "copyButton"].includes(node.callee.name)) return;
      walk(node.arguments[0], (arg) => {
        icons.find((item) => item.name === `${plugin}-${arg.value}`)?.uses.push(`plugins/${plugin}/src/ui/${file}:${lineAt(code, arg.start)}`);
      });
    });
  }
  // PATHS 里留着没人用的不算。
  return icons.filter((item) => item.uses.length);
}

/** git 插件用 lucide-preact，路径从它装好的包里取。 */
async function scanLucide(dir) {
  const found = new Map();
  for (const file of sources(join(dir, "ui"))) {
    const code = readFileSync(join(dir, "ui", file), "utf8");
    const locals = new Map();
    walk(parse(file, code), (node) => {
      if (node.type === "ImportDeclaration" && node.source.value === "lucide-preact") for (const spec of node.specifiers) locals.set(spec.local.name, spec.imported.name);
      if (node.type !== "JSXOpeningElement") return;
      const name = locals.get(node.name.name);
      if (name) found.set(name, [...found.get(name) ?? [], `plugins/git/ui/${file}:${lineAt(code, node.start)}`]);
    });
  }
  const esm = join(dir, "node_modules/lucide-preact/dist/esm");
  if (!existsSync(esm)) throw new Error("图标总览需要 git 插件的依赖，请先在 plugins/git 里 pnpm install");
  const index = readFileSync(join(esm, "lucide-preact.mjs"), "utf8");
  return Promise.all([...found].map(async ([name, uses]) => {
    const path = new RegExp(`default as ${name}\\b[^\\n]*from '(.+?)'`).exec(index)[1];
    const { __iconData } = await import(/* @vite-ignore */ pathToFileURL(join(esm, path)).href);
    return { name: `git-${kebab(name)}`, plugin: "git", library: "Lucide", stroke: 2, size: 24, nodes: __iconData.node, uses };
  }));
}

/** 终端插件的图标直接写在网页里，按按钮 id 命名。 */
function scanHtml(dir) {
  const code = readFileSync(join(dir, "ui/index.html"), "utf8");
  return [...code.matchAll(/<button id="([\w-]+)"[^>]*><svg viewBox="0 0 16 16">(.*?)<\/svg>/g)].map((match) => ({
    name: `terminal-${match[1]}`, plugin: "terminal", library: "内联 SVG", stroke: 1.3, size: 16,
    nodes: [...match[2].matchAll(/<(\w+) ([^>]*?)\s*\/>/g)].map(([, tag, attrs]) => [tag, Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]))]),
    uses: [`plugins/terminal/ui/index.html:${lineAt(code, match.index)}`],
  }));
}

export async function scanPlugins(dir) {
  return [
    ...scanPaths(join(dir, "files"), "files"),
    ...await scanLucide(join(dir, "git")),
    ...scanHtml(join(dir, "terminal")),
    ...scanPaths(join(dir, "requests"), "requests"),
    ...scanPaths(join(dir, "usage"), "usage"),
  ];
}

export function iconUsage() {
  let root;
  let stub;
  return {
    name: "tenon-icon-usage",
    enforce: "pre",
    configResolved(config) {
      root = config.root;
      stub = join(root, "designer/icon-usage.ts");
    },
    async load(id) {
      if (relative(stub, id.split("?")[0])) return;
      const desktop = scanDesktop(root);
      // 组件不能写进 JSON，这里拼出引用。
      const icons = desktop.map(({ component, ...icon }) => `{...${JSON.stringify(icon)},Icon:${component}}`);
      return [
        `import { ${desktop.map((icon) => icon.component).join(", ")} } from "@phosphor-icons/react";`,
        `export const icons = [${icons.join(",\n")}];`,
        `export const pluginIcons = ${JSON.stringify(await scanPlugins(join(root, "../../../plugins")))};`,
        `export const brands = ${JSON.stringify(scanBrands(root))};`,
      ].join("\n");
    },
  };
}
