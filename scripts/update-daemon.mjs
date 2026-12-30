// Node 24。首次安装：node update-daemon.mjs install daemon-arm64.tgz SHA256
// SSH 只传本脚本和一行请求。工作进程独立于 SSH，只记录结果和版本。
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

process.umask(0o077);
const home = process.env.TENON_HOME || join(homedir(), ".tenon");
const root = join(home, "runtime");
const current = join(root, "current");
const cli = join(home, "bin/tenon");
const result = join(home, "update.json");
const lock = join(home, ".updating");
const read = file => readFileSync(file, "utf8").trim();
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000 });
const tenon = (...args) => JSON.parse(run(cli, ...args));
// SSH 和首次安装只分发这一个文件，与桌面端一样按 SemVer 排序，忽略内容摘要。
function order(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta)\.([1-9]\d*))?\+[a-f0-9]{12}$/.exec(version);
  if (!match) return;
  const [, major, minor, patch, stage, number] = match;
  const parts = [+major, +minor, +patch, stage === "alpha" ? 0 : stage === "beta" ? 1 : 2, Number(number ?? 0)];
  if (parts.every(Number.isSafeInteger)) return parts;
}

function canUpdate(version, previous) {
  const next = order(version), prior = order(previous);
  for (const [i, n] of next.entries()) {
    if (n !== prior[i]) return n > prior[i];
  }
  return true;
}

process.env.PATH = join(homedir(), ".local/bin") + ":/opt/homebrew/bin:/usr/local/bin:" + process.env.PATH;

function pointTo(version) {
  const link = join(root, ".current-" + process.pid);
  symlinkSync(version, link);
  renameSync(link, current);
}

async function start(version) {
  tenon("service", "install");
  for (let i = 0; i < 40; i++) {
    await delay(500);
    try {
      const status = tenon("daemon", "status");
      if (status.running && status.version === version) return;
    } catch { /* 等待启动握手 */ }
  }
  throw new Error("timeout");
}

async function update({ file, url, sha256, version, force, rollback, linuxDaemon }) {
  if (!file && !rollback) {
    if (process.platform === "linux" && process.arch === "x64") {
      if (!linuxDaemon?.url?.endsWith("/daemon-linux-x64.tgz")) return { state: "invalid" };
      ({ url, sha256, version } = linuxDaemon);
    } else if (process.platform !== "darwin" || process.arch !== "arm64") return { state: "invalid" };
  }
  const previous = file ? undefined : readlinkSync(current);
  if (previous && !order(previous)) return { state: "invalid" };
  const tmp = mkdtempSync(join(root, ".new-"));
  try {
    if (rollback) {
      version = readdirSync(root).find(name => name !== previous && order(name));
      if (!version || !existsSync(join(root, version, "daemon/dist/cli.js"))) return { state: "invalid" };
    } else {
      if (!file && !order(version)) return { state: "invalid" };
      if (!file && !canUpdate(version, previous)) return { state: "current", version: previous };
      const archive = file ? readFileSync(file) : execFileSync("curl",
        ["-q", "-fsSL", "--proto", "=http,https", "--proto-redir", "=https", "--max-time", "180", url],
        { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
      if (createHash("sha256").update(archive).digest("hex") !== sha256) return { state: "checksum" };
      const tar = join(tmp, "daemon.tgz");
      writeFileSync(tar, archive);
      run("tar", "-xzf", tar, "-C", tmp);
      rmSync(tar);
      const pkg = JSON.parse(read(join(tmp, "daemon/package.json")));
      if (!order(pkg.version) || (!file && pkg.version !== version)) return { state: "invalid" };
      version = pkg.version;
    }

    if (previous) {
      if (!tenon("service", "status").installed) return { state: "invalid" };
      if (previous === version && tenon("daemon", "status").version === version) return { state: "success", version };
      // stop --if-idle 由 daemon 最后一次原子判断，不能只在下载前查一次。
      const stopped = tenon("daemon", "stop", force ? "--force" : "--if-idle");
      if (stopped.running !== false) return { state: "busy", version: previous };
    } else {
      mkdirSync(join(home, "bin"));
      writeFileSync(cli, '#!/bin/sh\nexec "' + process.execPath + '" "' + current + '/daemon/dist/cli.js" "$@"\n', { mode: 0o755, flag: "wx" });
    }
    try {
      if (!rollback && version !== previous) {
        const target = join(root, version);
        if (existsSync(target)) rmSync(target, { recursive: true });
        renameSync(tmp, target);
      }
      pointTo(version);
      await start(version);
    } catch {
      if (!previous) {
        tenon("service", "uninstall");
        return { state: "failed" };
      }
      pointTo(previous);
      await start(previous);
      if (!rollback && previous !== version) rmSync(join(root, version), { recursive: true, force: true });
      return { state: "restored", version: previous };
    }
    for (const name of readdirSync(root)) {
      if (previous !== version && name !== previous && name !== version && order(name)) rmSync(join(root, name), { recursive: true });
    }
    return { state: "success", version };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// id 标明是哪一次更新的结果，SSH 断开重连后据此核对。
function record(value, id) {
  writeFileSync(result + ".tmp", JSON.stringify({ ...value, id }));
  renameSync(result + ".tmp", result);
}

async function execute(request) {
  try { mkdirSync(lock); } catch { return { state: "running" }; }
  try {
    record({ state: "running" }, request.id);
    const outcome = await update(request).catch(() => ({ state: "failed" }));
    record(outcome, request.id);
    return outcome;
  } finally {
    rmSync(lock, { recursive: true });
  }
}

async function main() {
  const [action, file, sha256] = process.argv.slice(2);
  if (action === "install") {
    if (existsSync(home) || !file || !sha256 || !process.version.startsWith("v24.")) {
      throw new Error("需要 Node 24、全新 TENON_HOME、压缩包路径和 SHA-256");
    }
    if (createHash("sha256").update(readFileSync(file)).digest("hex") !== sha256) return { state: "checksum" };
    mkdirSync(root, { recursive: true });
    return execute({ file, sha256 });
  }
  if (action === "rollback") return execute({ rollback: true });
  const input = readFileSync(0, "utf8");
  const request = JSON.parse(input);
  if (action === "worker") return execute(request);
  if (action !== "ssh" || !request.deviceId || request.deviceId !== read(join(home, "device-id"))) return { state: "device" };
  if (request.status) return existsSync(result) ? JSON.parse(read(result)) : { state: "none" };
  const worker = spawn(process.execPath, [process.argv[1], "worker"], {
    detached: true, stdio: ["pipe", "ignore", "ignore"],
  });
  worker.stdin.end(input);
  const [code] = await once(worker, "exit");
  if (code !== 0) return { state: "failed" };
  return JSON.parse(read(result));
}

const outcome = await main();
console.log(JSON.stringify(outcome));
if (["install", "rollback"].includes(process.argv[2]) && outcome.state !== "success") process.exitCode = 1;
