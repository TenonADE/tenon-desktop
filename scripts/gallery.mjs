import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { galleryPage } from "../e2e/gallery/page.mjs";
import { parseVersion } from "../src/shared/version.ts";

const [app, output, ...rest] = process.argv.slice(2);
if (!app || !output || rest.length) throw new Error("用法：node scripts/gallery.mjs <Tenon.app 路径> <输出目录>");
try {
  execFileSync("cwebp", ["-version"]);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  throw new Error("PATH 中找不到 cwebp，请安装 WebP 工具（brew install webp）", { cause: error });
}

// 不清掉的话，用量页会读到真实的 Agent 记录。
for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "PI_CODING_AGENT_DIR", "ANTIGRAVITY_HOME", "GROK_HOME", "CURSOR_CONFIG_DIR", "CURSOR_DATA_DIR"]) delete process.env[name];
const cwd = resolve(import.meta.dirname, "..");
// 使用短路径以免超出 macOS 的 Unix socket 长度限制。每次只读取本轮新图。
const shots = mkdtempSync("/tmp/tenon-gallery-");
try {
  execFileSync(join(cwd, "node_modules/.bin/playwright"), ["test", "-c", "e2e/gallery"], {
    cwd, stdio: "inherit", env: { ...process.env, TMPDIR: shots, GALLERY: shots, PACKAGED: resolve(app) },
  });
  const version = readFileSync(join(shots, "version"), "utf8");
  if (!parseVersion(version)) throw new Error("App 版本号无效");
  const page = galleryPage(version, shots);
  const size = Buffer.byteLength(page);
  if (size > 20_000_000) throw new Error(`截图网页超过 20 MB（${size} 字节）`);
  const dir = resolve(output, "gallery");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), page);
  console.log(join(dir, "index.html"), size, "bytes");
} finally {
  rmSync(shots, { recursive: true, force: true });
}
