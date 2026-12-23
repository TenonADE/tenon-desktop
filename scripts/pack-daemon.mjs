// 把同级 daemon 仓整理成可独立运行的目录 dist/daemon，由 electron-builder 放进 Resources/daemon。
// pnpm 的 node_modules 是指向仓库外的链接，这里按生产依赖逐个复制实际文件。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const source = resolve(import.meta.dirname, "../../daemon");
const target = resolve(import.meta.dirname, "../dist/daemon");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));

execFileSync("pnpm", ["build:bundled"], { cwd: source, stdio: "inherit" });
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const name of ["dist", "LICENSE", "NOTICE"]) cpSync(join(source, name), join(target, name), { recursive: true });

function find(name, from) {
  for (let directory = from; ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", name);
    if (existsSync(candidate)) return realpathSync(candidate);
    if (directory === dirname(directory)) throw new Error(`Missing dependency: ${name} (from ${from})`);
  }
}

// Claude SDK 由 daemon 按需安装。遍历前跳过，连同它独有的间接依赖一起排除。
const sdk = "@anthropic-ai/claude-agent-sdk";
const copied = new Map();
function copyDependencies(from, into) {
  for (const name of Object.keys(json(join(from, "package.json")).dependencies ?? {})) {
    if (name === sdk) continue;
    const origin = find(name, from);
    if (copied.get(name) === origin) continue;
    // 同名不同版本放在依赖它的包下面，和 npm 的布局一致。
    const destination = join(copied.has(name) ? into : target, "node_modules", name);
    if (!copied.has(name)) copied.set(name, origin);
    cpSync(origin, destination, {
      recursive: true,
      filter: (file) => file === origin || (basename(file) !== "node_modules" && !/\.(d\.[cm]?ts|map)$/.test(file)),
    });
    copyDependencies(origin, destination);
  }
}
copyDependencies(source, target);
if (readdirSync(target, { recursive: true }).some(path => path.endsWith("/" + sdk))) {
  throw new Error("产物包含 " + sdk);
}

mkdirSync(join(target, "bin"));
writeFileSync(join(target, "bin/tenon"), `#!/bin/sh
here=$(dirname "$(realpath "$0")")
ELECTRON_RUN_AS_NODE=1 exec "$here/../../../MacOS/Tenon" "$here/../dist/cli.js" "$@"
`, { mode: 0o755 });

// 版本带上内容摘要，同一版本号重新打包后，App 也能认出后台需要更换。
const hash = createHash("sha256").update(json(join(import.meta.dirname, "../node_modules/electron/package.json")).version);
for (const entry of readdirSync(target, { recursive: true, withFileTypes: true }).filter((item) => item.isFile())
  .map((item) => join(item.parentPath, item.name)).sort()) {
  hash.update(entry.slice(target.length)).update(readFileSync(entry));
}
const manifest = json(join(source, "package.json"));
const build = process.argv[2] ? `-${process.argv[2]}` : "";
const version = `${manifest.version}${build}+${hash.digest("hex").slice(0, 12)}`;
writeFileSync(join(target, "package.json"), JSON.stringify({ name: manifest.name, version, type: manifest.type }));
console.log(`Packed daemon ${version}: ${copied.size} dependencies`);
