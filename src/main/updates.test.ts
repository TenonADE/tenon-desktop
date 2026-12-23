import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadApp, latest, stageApp } from "./release";
import { replace, ssh } from "./updates";

vi.mock("electron", () => ({ app: {}, dialog: {} }));
const stop = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("./local-daemon", () => ({ prepareAppUpdate: async () => stop }));
const version = "0.1.0-20261223120000000+123456789abc";
const old = "0.1.0+abcdef012345";
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const write = (path: string, data: string) => writeFileSync(path, data, { mode: 0o755 });
let dir: string;
let home: string;
let base: string;
let app: Buffer;
let daemon: Buffer;
let interrupt = false;
let stream: "slow" | "stall" | undefined;
const server = createServer((req, res) => {
  const prefix = "/download/v" + encodeURIComponent(version) + "/";
  if (req.url === "/latest/download/manifest.json") {
    res.end(JSON.stringify({
      version, app: { name: "Tenon-arm64.zip", size: app.length, sha256: hash(app) }, daemon: { name: "daemon-arm64.tgz", sha256: hash(daemon) },
    }));
  } else if (req.url === prefix + "Tenon-arm64.zip") {
    if (!stream) return res.end(app);
    res.write(app.subarray(0, 1));
    if (stream === "stall") return;
    let offset = 1;
    const timer = setInterval(() => {
      res.write(app.subarray(offset, offset + 1));
      offset++;
      if (offset === app.length) res.end();
    }, 40);
    res.once("close", () => clearInterval(timer));
  } else if (req.url === prefix + "daemon-arm64.tgz") {
    if (interrupt) {
      // 请求已到达下载服务器。断开本地假 SSH 和它的前台 Node 进程。
      const pid = readFileSync(join(dir, "ssh.pid"), "utf8").trim();
      const parent = Number(execFileSync("pgrep", ["-P", pid], { encoding: "utf8" }));
      process.kill(parent, "SIGKILL");
      interrupt = false;
    }
    res.end(daemon);
  } else res.writeHead(404).end();
});

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "tenon update-"));
  home = join(dir, "data");
  vi.stubEnv("TENON_HOME", home);
  vi.stubEnv("HOME", dir);
  vi.stubEnv("TMPDIR", dir);
  stream = undefined;
  app = Buffer.from("1234567890");
  daemon = Buffer.from("");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
});
afterEach(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it("持续收到数据时，下载总时长可以超过停顿时限，按清单大小报告进度", async () => {
  stream = "slow";
  const next = await latest(base);
  const zip = join(dir, "app.zip");
  const values: number[] = [];
  const start = Date.now();
  await downloadApp(next.app, zip, value => values.push(value), 200);
  expect(Date.now() - start).toBeGreaterThan(200);
  expect(readFileSync(zip)).toEqual(app);
  expect(values[0]).toBe(0);
  expect(values.some(value => value > 0 && value < 100)).toBe(true);
  expect(values.at(-1)).toBe(100);
});

it("App 下载中途停顿会中止，清理临时目录，保留原包和运行中的服务", async () => {
  stream = "stall";
  const next = await latest(base);
  const installed = join(dir, "Tenon.app");
  mkdirSync(installed);
  write(join(installed, "version"), old);
  const progress = vi.fn<(percent: number) => void>();
  await expect(replace(next, installed, progress, 200)).rejects.toThrow("没有收到数据");
  expect(progress).toHaveBeenLastCalledWith(10);
  expect(readdirSync(dir)).toEqual(["Tenon.app"]);
  expect(stop).not.toHaveBeenCalled();
  expect(readFileSync(join(installed, "version"), "utf8")).toBe(old);
});

it("HTTP 下载要核对清单摘要，签名不完整的 App 不得替换", async () => {
  const bundle = join(dir, "Tenon.app");
  mkdirSync(join(bundle, "Contents/MacOS"), { recursive: true });
  write(join(bundle, "Contents/MacOS/Tenon"), "#!/bin/sh\nexit 1");
  const zip = join(dir, "bundle.zip");
  execFileSync("ditto", ["-c", "-k", "--keepParent", bundle, zip]);
  app = readFileSync(zip);
  const next = await latest(base);
  const stage = mkdtempSync(join(dir, "stage-"));
  app = Buffer.from("corrupt");
  await expect(stageApp(next, stage, vi.fn())).rejects.toThrow("SHA-256");
  expect(existsSync(join(stage, "Tenon.app"))).toBe(false);
  app = readFileSync(zip);
  await expect(stageApp(next, stage, vi.fn())).rejects.toThrow("签名");
});

it.each(["ready", "crash", "missing"])("脱离 App 替换，启动失败还原并重开旧包：%s", mode => {
  const stage = mkdtempSync(join(dir, ".tenon-"));
  const path = "Tenon.app/Contents/MacOS";
  mkdirSync(join(dir, path), { recursive: true });
  mkdirSync(join(stage, path), { recursive: true });
  write(join(dir, path, "Tenon"), '#!/bin/sh\necho old > "$HOME/result"');
  write(join(stage, path, "Tenon"), mode === "ready"
    ? '#!/bin/sh\necho new > "$HOME/result"\ntouch "$TENON_UPDATE_DIR/ready"\nsleep 0.5' : "#!/bin/sh\nexit 1");
  if (mode === "missing") rmSync(join(stage, "Tenon.app"), { recursive: true });
  const script = join(stage, "replace.sh");
  copyFileSync("scripts/replace-app.sh", script);
  execFileSync("/bin/bash", [script, "0", join(dir, "Tenon.app")], { stdio: "ignore", timeout: 4000 });
  expect(readFileSync(join(dir, "result"), "utf8").trim()).toBe(mode === "ready" ? "new" : "old");
  expect(existsSync(join(stage, "previous.app"))).toBe(false);
});

// 假 CLI 只用 TENON_HOME 下的文件模拟服务，绝不注册 LaunchAgent。
function archive(ver: string, broken = false) {
  const root = join(dir, "daemon");
  mkdirSync(join(root, "dist"), { recursive: true });
  write(join(root, "package.json"), JSON.stringify({ version: ver }));
  write(join(root, "dist/cli.js"), `
    const fs = require("node:fs");
    const home = process.env.TENON_HOME;
    const running = home + "/running";
    const [cmd, op, flag] = process.argv.slice(2);
    if (cmd === "service" && op === "install") {
      if (${broken}) process.exit(1);
      fs.writeFileSync(running, "${ver}");
    }
    if (op === "stop" && (flag === "--force" || !fs.existsSync(home + "/busy"))) fs.rmSync(running, { force: true });
    console.log(JSON.stringify({ installed: true, running: fs.existsSync(running), version: fs.existsSync(running) && fs.readFileSync(running, "utf8") }));
  `);
  return execFileSync("tar", ["-czf", "-", "-C", dir, "daemon"]);
}

function setup() {
  const cmd = join(dir, "ssh");
  write(cmd, `#!/bin/bash
[[ "$*" == *"-oBatchMode=yes -oStrictHostKeyChecking=yes"* ]] || exit 1
echo $$ > "$HOME/ssh.pid"
exec /bin/bash -s
`);
  const initial = archive(old);
  const file = join(dir, "initial.tgz");
  writeFileSync(file, initial);
  execFileSync(process.execPath, [resolve("scripts/update-daemon.mjs"), "install", file, hash(initial)]);
  write(join(home, "device-id"), "test");
  return (request: object) => ssh("user@alias", { deviceId: "test", ...request }, cmd);
}

it("校验失败、目标填错和忙碌都不切换，确认后才强制，保留上一版并可退回", async () => {
  const run = setup();
  const current = () => readlinkSync(join(home, "runtime/current"));
  daemon = archive(version);
  const next = { version, ...(await latest(base)).daemon };
  expect((await run({ ...next, deviceId: "wrong" })).state).toBe("invalid");
  expect((await run({ ...next, sha256: "bad" })).state).toBe("checksum");
  write(join(home, "busy"), "");
  expect((await run(next)).state).toBe("busy");
  expect(current()).toBe(old);
  const stale = join(home, "runtime/0.1.0+000000000000");
  mkdirSync(stale);
  expect((await run({ ...next, force: true })).state).toBe("success");
  expect(current()).toBe(version);
  expect(existsSync(stale)).toBe(false);
  rmSync(join(home, "busy"));
  execFileSync(process.execPath, [resolve("scripts/update-daemon.mjs"), "rollback"]);
  expect(current()).toBe(old);
}, 15000);

it.each([true, false])("下载期间 SSH 中断，重连可查结果，启动失败回退：%s", async broken => {
  const run = setup();
  daemon = archive(version, broken);
  interrupt = true;
  await expect(run({ version, ...(await latest(base)).daemon })).rejects.toThrow("SSH");
  const expected = broken ? old : version;
  await vi.waitFor(async () => {
    expect(await run({ status: true })).toEqual({ state: broken ? "restored" : "success", version: expected });
  }, { timeout: 8000, interval: 200 });
  expect(readlinkSync(join(home, "runtime/current"))).toBe(expected);
  expect(readFileSync(join(home, "running"), "utf8")).toBe(expected);
}, 15000);
