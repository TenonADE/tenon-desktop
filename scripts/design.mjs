// 打包和发布给设计师用的 Tenon Design。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { checks, scan } from "./scan-release.mjs";

const desktop = resolve(import.meta.dirname, "..");
const [action, number, notesFile, ...rest] = process.argv.slice(2);
const build = Number(number);
if (!Number.isSafeInteger(build) || build < 1 || rest.length
  || !(action === "pack" && notesFile || action === "publish" && !notesFile)) {
  throw new Error("用法：pnpm design pack <序号> <说明文件> | publish <序号>");
}
const output = join(desktop, "dist-design", String(build));
const zip = join(output, "Tenon-Design.zip");
const manifest = join(output, "latest.json");
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: desktop, stdio: "inherit", env: { ...process.env, ...env } });
const git = (...args) => execFileSync("git", args, { cwd: desktop, encoding: "utf8" }).trim();

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function readConfig() {
  const file = join(homedir(), ".config/tenon-design/config.json");
  const { url, appKey } = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  if (!url || !appKey) {
    throw new Error(`请先建 ${file}，内容是 {"url": "<云端地址>", "appKey": "<App 用的 key>"}，然后运行 chmod 600 收紧权限`);
  }
  return { url: url.replace(/\/+$/, ""), appKey };
}

/** 设计版只有演示数据，除了正式版的规则，也不能带邮箱、真实 daemon 和正式更新的代码。 */
function scanDesign(appKey) {
  // 许可证里的作者邮箱、示例域名和 .local 的 SSH 示例地址除外，ex-ample.com 出自 Markdown 解析库的注释。
  const email = /^(?!.*\bCopyright\b).*[\w+-]@(?!(?:(?:[\w-]+\.)*example\.(?:com|org)|ex-ample\.com)\b)(?:[\w-]+\.)+(?!local\b)[a-z]{2,}\b/i;
  const rules = [...checks, ["邮箱", email]];
  const mainRules = [...rules, ["真实 daemon 或正式更新的代码", /\.tenon\/|daemon start|tenon-releases/]];
  const root = join(desktop, "out-design");
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    const main = path.startsWith(join(root, "main"));
    scan(path, { main, rules: main ? mainRules : rules, allowed: appKey });
  }
  scan(join(desktop, "package.json"), { rules });
  scan(notesFile, { rules });
}

async function pack() {
  if (git("status", "--porcelain")) throw new Error("工作区不干净，请先提交");
  if (existsSync(output)) throw new Error("已有 " + output);
  const notes = readFileSync(notesFile, "utf8").trim();
  if (!notes) throw new Error("说明文件是空的");
  const { url, appKey } = readConfig();
  run("pnpm", ["exec", "electron-vite", "build", "-c", "electron.vite.design.config.ts"],
    { DESIGN_BUILD: String(build), DESIGN_COMMIT: git("rev-parse", "HEAD"), DESIGN_URL: url, DESIGN_KEY: appKey });
  scanDesign(appKey);
  run("pnpm", ["exec", "electron-builder", "--config", "electron-builder.design.yml", "--mac", "dir", "--arm64",
    "--publish", "never", "-c.extraMetadata.version=0.0." + build]);
  const app = join(desktop, "dist-design/mac-arm64/Tenon Design.app");
  run("codesign", ["--verify", "--deep", "--strict", app]);
  mkdirSync(output);
  run("ditto", ["-c", "-k", "--keepParent", app, zip]);
  writeFileSync(manifest, JSON.stringify({ build, sha256: await sha256(zip), size: statSync(zip).size, notes }, null, 2) + "\n");
  console.log(output);
}

async function publish() {
  const latest = JSON.parse(readFileSync(manifest, "utf8"));
  if (latest.build !== build || latest.size !== statSync(zip).size || latest.sha256 !== await sha256(zip)) {
    throw new Error("安装包和 latest.json 对不上，请重新打包");
  }
  const put = (key, file) => run("npx", ["-y", "wrangler@4", "r2", "object", "put", "tenon-design/" + key, "--file", file, "--remote"]);
  put(`app/${build}.zip`, zip);
  // 最后传，传完 App 才会看到新版。
  put("latest.json", manifest);
}

await (action === "pack" ? pack() : publish());
