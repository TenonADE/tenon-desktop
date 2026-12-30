// 仅在一次性 Linux runner 上运行。使用打包后的一行安装器，隔离数据目录，结束时停止服务。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderInstaller } from "./render-installer.mjs";
import { scanRelease } from "./scan-release.mjs";

assert.equal(process.platform + "-" + process.arch, "linux-x64");
const version = process.env.TENON_VERSION;
const read = file => readFileSync(file, "utf8");
const runtime = JSON.parse(read("dist/daemon/package.json")).version;
assert.ok(runtime.startsWith(version + "+") && !existsSync("dist/daemon/wsl.mjs"));
scanRelease("dist/daemon/package.json", ".", ["dist/daemon"]);
const name = "daemon-linux-x64.tgz";
const dir = mkdtempSync("/tmp/tenon-linux-");
const home = join(dir, "home");
const cli = join(home, "bin/tenon");
const env = { TENON_HOME: home, HOME: dir, SHELL: "/bin/sh", PATH: "/usr/bin:/bin", TENON_INSTALL_DIR: dir };
const tenon = (...args) => JSON.parse(execFileSync(cli, args, { env, encoding: "utf8" }));
try {
  execFileSync("tar", ["-czf", "dist/" + name, "-C", "dist", "daemon"]);
  const bundle = readFileSync("dist/" + name);
  const size = bundle.length, sha256 = createHash("sha256").update(bundle).digest("hex");
  const manifest = { version, linuxDaemon: { name, size, sha256, version: runtime } };
  writeFileSync(join(dir, name), bundle);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  renderInstaller(resolve("."), dir, version);
  const node = "node-v24.16.0-linux-x64.tar.gz";
  execFileSync("curl", ["-q", "-fsSL", "--retry", "2", "--proto", "=https", "https://nodejs.org/dist/v24.16.0/" + node, "-o", join(dir, node)]);
  const install = () => execFileSync("sh", [join(dir, "install.sh")], { env, stdio: "inherit" });
  install();
  const state = tenon("daemon", "status");
  assert.ok(state.running && state.version === runtime);
  const id = read(join(home, "device-id"));
  install();
  assert.equal(tenon("daemon", "status").pid, state.pid);
  // 模拟同一版修复时中断在两次目录改名之间，且私有 Node 缺失。
  const lock = join(home, ".updating");
  mkdirSync(lock);
  writeFileSync(join(lock, "standalone.json"), JSON.stringify({ pid: 2147483647, version: runtime }));
  renameSync(join(home, "runtime", runtime), join(lock, "old"));
  rmSync(join(home, "runtime", node.replace(/\.tar\.gz$/, ""), "bin/node"));
  install();
  assert.equal(tenon("daemon", "status").version, runtime);
  assert.ok(!existsSync(lock));
  assert.equal(read(join(home, "device-id")), id);
  assert.ok(!existsSync(join(home, "keys/relay-route.key")));
  const commits = JSON.parse(read("../sources.json"));
  writeFileSync("dist/linux.json", JSON.stringify({ version, runtime, commits, size, sha256 }));
} finally {
  try {
    if (existsSync(cli)) {
      const units = join(dir, ".config/systemd/user");
      if (existsSync(units)) tenon("service", "uninstall");
      else tenon("daemon", "stop", "--if-idle");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
