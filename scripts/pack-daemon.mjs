// 把同级 daemon 仓整理成可独立运行的目录 dist/daemon，由 electron-builder 放进 Resources/daemon。
// pnpm 的 node_modules 是指向仓库外的链接，这里按生产依赖逐个复制实际文件。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const source = resolve(import.meta.dirname, "../../daemon");
const target = resolve(import.meta.dirname, "../dist/daemon");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));

const windows = process.platform === "win32";
const linux = process.platform === "linux";
const runtime = linux ? process.execPath : (await import("electron")).default;
if (!process.argv.includes("--prebuilt")) {
  execFileSync(windows ? "cmd.exe" : "pnpm", windows ? ["/d", "/c", "pnpm build:bundled"] : ["build:bundled"],
    { cwd: source, stdio: "inherit" });
}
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
// node-datachannel 的二进制在按平台区分的可选依赖里，只带目标平台这一个，和 electron-builder.yml 的 arch 一致。其他可选依赖都不带。
const native = windows ? "@node-datachannel/win32-x64-msvc" : linux ? "@node-datachannel/linux-x64-gnu" : "@node-datachannel/darwin-arm64";
const copied = new Map();
function copyDependencies(from, into) {
  const manifest = json(join(from, "package.json"));
  const names = Object.keys(manifest.dependencies ?? {});
  if (manifest.name === "node-datachannel") names.push(native);
  for (const name of names) {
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
const paths = readdirSync(target, { recursive: true }).map(path => path.replaceAll("\\", "/"));
if (paths.some(path => path.endsWith("/" + sdk))) throw new Error("产物包含 " + sdk);
const natives = paths.filter(path => path.startsWith("node_modules/") && path.endsWith(".node"));
if (natives.join() !== `node_modules/${native}/node_datachannel.node`) throw new Error("原生库不符：" + natives);
if (!paths.includes("node_modules/node-datachannel/LICENSE")) throw new Error("缺少 node-datachannel 的许可证");
// 用 Electron 的 Node 实际加载一次，和安装后的 daemon 一致。
execFileSync(runtime, ["-e", 'require("node-datachannel")'], {
  cwd: target, stdio: "inherit", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
});

if (linux) {
  if (process.arch !== "x64" || !process.version.startsWith("v24.")) throw new Error("Expected Linux x64 and Node 24");
  if (!process.argv.includes("--standalone")) cpSync(join(import.meta.dirname, "wsl.mjs"), join(target, "wsl.mjs"));
} else if (windows) {
  const csc = join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  execFileSync(csc, ["/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
    "/reference:System.Web.Extensions.dll", "/out:" + join(target, "dist/windows-update.exe"), join(import.meta.dirname, "windows-update.cs")],
    { stdio: "inherit" });
} else {
  mkdirSync(join(target, "bin"));
  writeFileSync(join(target, "bin/tenon"), `#!/bin/sh
here=$(dirname "$(realpath "$0")")
ELECTRON_RUN_AS_NODE=1 exec "$here/../../../MacOS/Tenon" "$here/../dist/cli.js" "$@"
`, { mode: 0o755 });
}

// 版本带上内容摘要，同一版本号重新打包后，App 也能认出后台需要更换。
const hash = createHash("sha256").update(linux ? process.version : json(join(import.meta.dirname, "../node_modules/electron/package.json")).version);
for (const entry of readdirSync(target, { recursive: true, withFileTypes: true }).filter((item) => item.isFile())
  .map((item) => join(item.parentPath, item.name)).sort()) {
  hash.update(entry.slice(target.length)).update(readFileSync(entry));
}
const manifest = json(join(source, "package.json"));
const version = `${process.argv.slice(2).find(arg => !arg.startsWith("--")) ?? manifest.version}+${hash.digest("hex").slice(0, 12)}`;
writeFileSync(join(target, "package.json"), JSON.stringify({ name: manifest.name, version, type: manifest.type }));
console.log(`Packed daemon ${version}: ${copied.size} dependencies`);
