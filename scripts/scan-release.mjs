import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// 扫描实际打包的桌面端、daemon、内置插件和协议。报错只给位置和类别，不回显命中内容。
export const checks = [
  ["令牌", /(?:github_pat_|gh[pousr]_|sk-|npm_|xox[baprs]-|Bearer\s+)[\w.-]{16,}|(?:token|api[_-]?key)["']?\s*[:=]\s*["'][\w.-]{16,}/i],
  ["私钥", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["用户目录", /\/(?:Users|home)\/(?!demo(?:\/|\b))[\w.-]+/],
  ["内网地址", /\b(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
];

/** allowed 是允许出现的一段原文，例如设计版自己的 key。 */
export function scan(file, rules = checks, allowed = "") {
  let vendor = false;
  for (const line of readFileSync(file, "utf8").replaceAll(allowed, "").split("\n")) {
    // Rolldown 与 esbuild 都会在模块开头标注原路径。
    if (/^\/\/ \S+\.[cm]?[jt]sx?$/.test(line)) vendor = line.includes("node_modules/");
    if (vendor) continue;
    const hit = line.includes(homedir() + "/") ? "用户目录" : rules.find(([, pattern]) => pattern.test(line))?.[0];
    if (hit) throw new Error(`产物含${hit}，停止发布：${file}`);
  }
}

export function scanRelease(manifest, cwd = ".") {
  scan(manifest);
  scan(join(cwd, "package.json"));
  for (const root of ["out", "dist/daemon"]) {
    for (const file of readdirSync(join(cwd, root), { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      // 终端插件直接从 node-pty 复制的第三方预构建二进制。
      if (file.parentPath.includes("/builtins/terminal/prebuilds/")) continue;
      const path = join(file.parentPath, file.name);
      if (path.includes("/node_modules/") && !path.startsWith(join(cwd, "dist/daemon/node_modules/@tenonade/protocol/"))) continue;
      scan(path);
    }
  }
}
