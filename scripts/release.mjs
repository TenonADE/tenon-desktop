import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { scanRelease } from "./scan-release.mjs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--dry-run")) throw new Error("pnpm release [--dry-run]");
const desktop = resolve(import.meta.dirname, "..");
process.chdir(desktop);
const run = (cmd, ...argv) => execFileSync(cmd, argv, { stdio: "inherit" });
const read = (file) => readFileSync(file, "utf8");

// daemon 的脚本是唯一名单；写法变化时中止，避免漏检插件。
const list = read("../daemon/build-plugins.mjs").match(/for\s*\(const id of (\[[^\]]+\])\)/)?.[1];
if (!list) throw new Error("无法读取 daemon/build-plugins.mjs 的插件名单");
const commits = {};
for (const name of ["protocol", "daemon", "desktop", ...JSON.parse(list).map(id => "plugins/" + id)]) {
  const cwd = name === "desktop" ? desktop : resolve("..", name);
  const git = (...argv) => execFileSync("git", argv, { cwd, encoding: "utf8" }).trim();
  try {
    if (git("rev-parse", "--show-toplevel") !== cwd) throw new Error("不是独立仓库");
    if (git("status", "--porcelain")) throw new Error("工作区不干净");
    git("fetch", "--quiet", "origin", "refs/heads/main:refs/remotes/origin/main");
    commits[name] = git("rev-parse", "HEAD");
    if (commits[name] !== git("rev-parse", "origin/main")) throw new Error("HEAD 与 origin/main 不一致");
  } catch (error) {
    throw new Error(name + " 发版检查失败：" + error.message, { cause: error });
  }
}

run("pnpm", "--dir", "../protocol", "build");
const build = new Date().toISOString().replace(/\D/g, "");
run("node", "scripts/pack-daemon.mjs", build);
const { version } = JSON.parse(read("dist/daemon/package.json"));
run("pnpm", "build");
run("pnpm", "exec", "electron-builder", "--config", "electron-builder.yml", "--mac", "dir", "--arm64",
  "--publish", "never", "-c.extraMetadata.version=" + version);
const app = "dist/mac-arm64/Tenon.app";
run("codesign", "--verify", "--deep", "--strict", app);
const dir = join("dist", version);
mkdirSync(dir);
run("ditto", "-c", "-k", "--keepParent", app, join(dir, "Tenon-arm64.zip"));
run("tar", "-czf", join(dir, "daemon-arm64.tgz"), "-C", "dist", "daemon");

async function asset(name) {
  const path = join(dir, name);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { name, size: statSync(path).size, sha256: hash.digest("hex") };
}
const manifest = { version, commits, app: await asset("Tenon-arm64.zip"), daemon: await asset("daemon-arm64.tgz") };
writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
scanRelease(join(dir, "manifest.json"));
console.log(dir, manifest);
if (!args.length) {
  run("gh", "release", "create", "v" + version, "--repo", "TenonADE/tenon-releases", "--title", version,
    "--notes", "macOS arm64", ...["manifest.json", manifest.app.name, manifest.daemon.name].map(name => join(dir, name)));
}
