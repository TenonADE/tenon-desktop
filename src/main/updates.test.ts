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
import { newerThan } from "../shared/version";
import type { Logs } from "./logging";
import { replace, ssh, updates } from "./updates";

vi.mock("electron", () => ({ app: { getPath: () => dir, getVersion: () => installedVersion }, dialog: {} }));
const stop = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("./local-daemon", () => ({ prepareAppUpdate: async () => stop }));
const tagVersion = "0.2.0-alpha.1";
const version = tagVersion + "+123456789abc";
let installedVersion: string;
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
  const prefix = "/download/v" + tagVersion + "/";
  if (req.url?.startsWith("/?per_page")) {
    res.end(JSON.stringify([{ tag_name: "v" + tagVersion, draft: false, prerelease: true }]));
  } else if (req.url === prefix + "manifest.json") {
    res.end(JSON.stringify({
      version: tagVersion, app: { name: "Tenon-arm64.zip", size: app.length, sha256: hash(app) }, daemon: { version, name: "daemon-arm64.tgz", sha256: hash(daemon) },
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
  installedVersion = old;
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
  vi.unstubAllGlobals();
});

async function localRelease() {
  const result = await latest("alpha", base, base);
  if (!result) throw new Error("missing release");
  return result;
}

it("按 SemVer 比较主次版本、预发布级别和序号，忽略内容摘要", () => {
  const versions = [old, version, "0.2.0-alpha.9", "0.2.0-alpha.10", "0.2.0-beta.1", "0.2.0", "0.2.1-alpha.1", "0.10.0", "1.0.0"];
  for (const [i, a] of versions.entries()) {
    for (const [j, b] of versions.entries()) expect(newerThan(a, b)).toBe(i > j);
  }
  expect(newerThan(version, tagVersion)).toBe(false);
  expect(newerThan("1.0.0-alpha.01", old)).toBe(false);
});

function github(versions: string[]) {
  const fetch = vi.fn<(url: string) => Promise<Response>>(async url => {
    if (url.startsWith("https://api.github.com/")) return Response.json([
      { tag_name: "v8.0.0", draft: true, prerelease: false },
      { tag_name: "v7.0.0", draft: false, prerelease: true },
      ...versions.map(v => ({ tag_name: "v" + v, draft: false, prerelease: v.includes("-") })),
    ]);
    const v = url.split("/").at(-2)!.slice(1);
    return Response.json({
      version: v, app: { name: "Tenon-arm64.zip", size: 5, sha256: hash(app) },
      daemon: { version: v + "+123456789abc", name: "daemon-arm64.tgz", sha256: hash(daemon) },
    });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

it.each([["stable", "0.2.0"], ["beta", "0.3.0-beta.1"], ["alpha", "0.4.0-alpha.10"]] as const)(
  "%s 通道只读列表和最高可用版本的清单", async (channel, selected) => {
    const fetch = github(["0.4.0-alpha.10", "0.3.0-beta.1", "0.4.0-alpha.9", "0.2.0", "0.1.0"]);
    const next = await latest(channel);
    expect(next?.version).toBe(selected);
    expect(next?.daemon.version).toBe(selected + "+123456789abc");
    expect(next?.daemon.url).toContain("/download/v" + selected + "/daemon-arm64.tgz");
    expect(fetch).toHaveBeenCalledTimes(2);
  },
);

it("测试版和内测版通道也能选中更高的正式版，无匹配版本时不读清单", async () => {
  github(["0.2.0", "0.2.0-beta.1", "0.2.0-alpha.10"]);
  expect((await latest("beta"))?.version).toBe("0.2.0");
  expect((await latest("alpha"))?.version).toBe("0.2.0");
  const fetch = github([tagVersion]);
  expect(await latest("stable")).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("旧开发包可升内测；换稳定通道清空结果，不联网、不允许应用旧结果或降级", async () => {
  const fetch = github([tagVersion, "0.1.1"]);
  const run = (request: Parameters<typeof updates>[0]) => updates(request, vi.fn(), { dailyEvent: vi.fn<Logs["dailyEvent"]>() } as unknown as Logs, vi.fn());
  expect((await run({ action: "get" })).channel).toBe("stable");
  await run({ action: "channel", channel: "alpha" });
  expect(fetch).not.toHaveBeenCalled();
  expect(await run({ action: "check" })).toMatchObject({ channel: "alpha", latest: tagVersion, newer: true });
  installedVersion = version;
  expect((await run({ action: "channel", channel: "stable" })).latest).toBeUndefined();
  expect((await run({ action: "app", version: tagVersion })).error).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await run({ action: "check" })).toMatchObject({ latest: "0.1.1", newer: false });
  expect((await run({ action: "app", version: "0.1.1" })).error).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("持续收到数据时，下载总时长可以超过停顿时限，按清单大小报告进度", async () => {
  stream = "slow";
  const next = await localRelease();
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
  const next = await localRelease();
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
  const next = await localRelease();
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
  const next = (await localRelease()).daemon;
  expect((await run({ ...next, deviceId: "wrong" })).state).toBe("invalid");
  expect((await run({ ...next, sha256: "bad" })).state).toBe("checksum");
  write(join(home, "busy"), "");
  expect((await run(next)).state).toBe("busy");
  expect(current()).toBe(old);
  const stale = join(home, "runtime/0.1.0+000000000000");
  mkdirSync(stale);
  expect((await run({ ...next, force: true })).state).toBe("success");
  expect(current()).toBe(version);
  expect((await run({ ...next, version: old, force: true })).state).toBe("invalid");
  expect((await run({ ...next, version: "0.3.0-alpha.01+123456789abc" })).state).toBe("invalid");
  expect(current()).toBe(version);
  expect(existsSync(stale)).toBe(false);
  rmSync(join(home, "busy"));
  execFileSync(process.execPath, [resolve("scripts/update-daemon.mjs"), "rollback"]);
  expect(current()).toBe(old);
}, 15000);

it("SSH 按数字和级别比较，强制更新也不能降级", async () => {
  const run = setup();
  const next = (await localRelease()).daemon;
  async function change(v: string) {
    const target = "0.2.0" + v + "+123456789abc";
    daemon = archive(target);
    return (await run({ ...next, version: target, sha256: hash(daemon), force: true })).state;
  }
  expect(await change("-alpha.10")).toBe("success");
  expect(await change("-alpha.9")).toBe("invalid");
  expect(await change("-beta.1")).toBe("success");
  expect(await change("")).toBe("success");
  expect(await change("-beta.2")).toBe("invalid");
}, 15000);

it.each([true, false])("下载期间 SSH 中断，重连可查结果，启动失败回退：%s", async broken => {
  const run = setup();
  daemon = archive(version, broken);
  interrupt = true;
  await expect(run((await localRelease()).daemon)).rejects.toThrow("SSH");
  const expected = broken ? old : version;
  await vi.waitFor(async () => {
    expect(await run({ status: true })).toEqual({ state: broken ? "restored" : "success", version: expected });
  }, { timeout: 8000, interval: 200 });
  expect(readlinkSync(join(home, "runtime/current"))).toBe(expected);
  expect(readFileSync(join(home, "running"), "utf8")).toBe(expected);
}, 15000);
