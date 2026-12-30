import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";

// 扫描实际打包的桌面端、daemon、内置插件和协议。报错只给位置和类别，不回显命中内容。
const checks = [
  ["令牌", /(?:github_pat_|gh[pousr]_|sk-|npm_|xox[baprs]-|Bearer\s+)[\w.-]{16,}|(?:token|api[_-]?key)["']?\s*[:=]\s*["'][\w.-]{16,}/i],
  ["私钥", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["用户目录", /\/(?:Users|home)\/(?!demo(?:\/|\b))[\w.-]+/],
  ["内网地址", /\b(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
];

// 桌面 remote-image.ts 和 daemon network.ts 用公开的 RFC 1918 网段判断内网地址。只认这两个文件里完整匹配的行。
const privateSubnets = new Set(['["10.0.0.0", 8],', '["172.16.0.0", 12],', '["192.168.0.0", 16],',
  '["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],']);

function scan(file, subnets = false) {
  let vendor = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    // Rolldown 与 esbuild 都会在模块开头标注原路径。
    if (/^\/\/ \S+\.[cm]?[jt]sx?$/.test(line)) vendor = line.includes("node_modules/");
    if (vendor || (subnets && privateSubnets.has(line.trim()))) continue;
    const hit = line.includes(homedir() + "/") ? "用户目录" : checks.find(([, pattern]) => pattern.test(line))?.[0];
    if (hit) throw new Error(`产物含${hit}，停止发布：${file}`);
  }
}

export function scanRelease(manifest, cwd = ".", roots = ["out", "dist/daemon"]) {
  scan(manifest);
  scan(join(cwd, "package.json"));
  for (const root of roots) {
    for (const file of readdirSync(join(cwd, root), { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      // 终端插件直接从 node-pty 复制的第三方预构建二进制。
      if (file.parentPath.split(sep).join("/").includes("/builtins/terminal/prebuilds/")) continue;
      const path = join(file.parentPath, file.name);
      if (path.includes(`${sep}node_modules${sep}`) && !path.startsWith(join(cwd, "dist/daemon/node_modules/@tenonade/protocol/"))) continue;
      scan(path, ["out/main/index.js", "dist/daemon/dist/api/network.js"].some(name => path === join(cwd, name)));
    }
  }
}
