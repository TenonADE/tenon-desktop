import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadApp, latest, stageApp } from "./release";
import { newerThan } from "../shared/version";
import type { HostDirectory } from "./hosts";
import { setLanguage } from "./language";
import type { Logs } from "./logging";
import { cleanStages, containsUserData, replace, showWhenActive, ssh, updateDaemon, updates } from "./updates";

const electron = vi.hoisted(() => ({ active: true, activated: [] as (() => void)[] }));
const updateFetch = vi.hoisted(() => vi.fn<typeof fetch>(globalThis.fetch));
vi.mock("electron", () => ({
  session: {
    fromPartition: (name: string) => {
      if (name !== "tenon-updates") throw new Error("Unexpected partition: " + name);
      return { fetch: updateFetch };
    },
  },
  app: {
    getPath: () => dir, getVersion: () => installedVersion, isActive: () => electron.active,
    once: (event: string, listener: () => void) => { if (event === "did-become-active") electron.activated.push(listener); },
  },
  dialog: {},
}));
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
  dir = realpathSync(mkdtempSync(join(tmpdir(), "tenon update-")));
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
  setLanguage("zh");
  server.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  updateFetch.mockReset();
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
      android: { name: "Tenon-arm64.apk", versionCode: 8, size: 3, sha256: hash(app) },
      version: v, app: { name: "Tenon-arm64.zip", size: 5, sha256: hash(app) },
      daemon: { version: v + "+123456789abc", name: "daemon-arm64.tgz", sha256: hash(daemon) },
      linuxDaemon: { version: v + "+abcdef123456", name: "daemon-linux-x64.tgz", sha256: hash(daemon) },
    });
  });
  updateFetch.mockImplementation(url => fetch(String(url)));
  return fetch;
}

it.each([["stable", "0.2.0"], ["beta", "0.3.0-beta.1"], ["alpha", "0.4.0-alpha.10"]] as const)(
  "%s 通道只读列表和最高可用版本的清单", async (channel, selected) => {
    const fetch = github(["0.4.0-alpha.10", "0.3.0-beta.1", "0.4.0-alpha.9", "0.2.0", "0.1.0"]);
    const next = await latest(channel);
    expect(next?.version).toBe(selected);
    expect(next?.daemon.version).toBe(selected + "+123456789abc");
    expect(next?.daemon.url).toContain("/download/v" + selected + "/daemon-arm64.tgz");
    expect(next?.linuxDaemon?.version).toBe(selected + "+abcdef123456");
    expect(next?.linuxDaemon?.url).toContain("/download/v" + selected + "/daemon-linux-x64.tgz");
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

it("安装目录与用户数据目录重合或包含数据时不能整体换包", () => {
  expect(containsUserData(dir, [dir])).toBe(true);
  expect(containsUserData(dir, [home])).toBe(true);
  expect(containsUserData(join(dir, "App"), [dir, home, join(dir, "AppData")])).toBe(false);
});

it("Windows 跳过只有 Mac 的新版，只从固定附件下载 EXE，拒绝文件名和运行时版本错配", async () => {
  const name = "Tenon-windows-x64.exe";
  const windows = { name, size: app.length, sha256: hash(app), runtime: "1.0.0+abcdef123456" };
  const entries = [
    { tag_name: "v3.0.0", draft: false, prerelease: false, assets: [{ name: "Tenon-arm64.zip" }] },
    { tag_name: "v2.0.0-beta.1", draft: false, prerelease: true, assets: [{ name }] },
    { tag_name: "v1.0.0", draft: false, prerelease: false, assets: [{ name }] },
  ];
  const check = (info: unknown) => {
    updateFetch.mockImplementation(async url => String(url).includes("per_page") ? Response.json(entries) :
      Response.json({ version: "1.0.0", windows: info, daemon: { name: "daemon-arm64.tgz", version: "1.0.0+000000000000", sha256: hash(daemon) } }));
    return latest("stable", base, base, true);
  };
  const next = await check({ ...windows, url: "https://example.org/other.exe" });
  expect(next).toMatchObject({ version: "1.0.0", windowsRuntime: windows.runtime,
    app: { url: base + "/download/v1.0.0/" + name, size: app.length, sha256: hash(app) } });
  for (const invalid of [undefined, { ...windows, runtime: "0.9.0+abcdef123456" }, { ...windows, size: 0 },
    { ...windows, name: "Tenon-arm64.zip" }, { ...windows, sha256: "bad" }]) {
    await expect(check(invalid)).rejects.toThrow("更新信息");
  }
  entries.pop();
  expect(await check(windows)).toBeUndefined();
});

it("更新下载即便摘要相同，文件长度和清单不一致也不得交给安装器", async () => {
  const next = await localRelease();
  for (const size of [app.length - 1, app.length + 1]) {
    await expect(downloadApp({ ...next.app, size }, join(dir, "installer.exe"), vi.fn())).rejects.toThrow("完整性检查");
  }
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

it("更新其他电脑不受这台电脑正在进行的操作影响", async () => {
  github([tagVersion]);
  const save = vi.fn<(id: string) => string>(() => "device");
  const run = (request: Parameters<typeof updates>[0]) =>
    updates(request, () => ({ deviceId: save }) as unknown as HostDirectory, { dailyEvent: vi.fn<Logs["dailyEvent"]>() } as unknown as Logs, vi.fn());
  await run({ action: "channel", channel: "alpha" });
  const checking = run({ action: "check" });
  expect((await run({ action: "app", version: tagVersion })).error).toBe("正在更新…");
  expect((await run({ action: "save", id: "a", target: "me@a" })).error).toBeUndefined();
  expect((await run({ action: "daemon", id: "a", target: "me@a", version: "9.9.9" })).error).not.toBe("正在更新…");
  expect(save).toHaveBeenCalledTimes(2);
  expect((await checking).latest).toBe(tagVersion);
});

it("版本列表、清单和安装包都走跟随系统代理的独立 Electron 会话", async () => {
  const next = await localRelease();
  await downloadApp(next.app, join(dir, "app.zip"), vi.fn());
  expect(updateFetch.mock.calls.map(([url]) => url)).toEqual([
    base + "?per_page=100&page=1", base + "/download/v" + tagVersion + "/manifest.json", next.app.url,
  ]);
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
  await expect(stageApp(next, stage, vi.fn())).rejects.toThrow("完整性检查");
  expect(existsSync(join(stage, "Tenon.app"))).toBe(false);
  app = readFileSync(zip);
  await expect(stageApp(next, stage, vi.fn())).rejects.toThrow("签名");
});

// 用脚本充当 App：把启动时的父进程和参数记到安装目录，新版按 body 决定成败。
function fakeApp(root: string, name: string, body = "") {
  const contents = join(root, "Tenon.app/Contents");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  mkdirSync(join(contents, "Resources/daemon"), { recursive: true });
  writeFileSync(join(contents, "Info.plist"), `<plist version="1.0"><dict>
    <key>CFBundleIdentifier</key><string>ade.tenon.updatetest</string><key>CFBundleExecutable</key><string>Tenon</string>
    <key>CFBundlePackageType</key><string>APPL</string><key>LSBackgroundOnly</key><true/></dict></plist>`);
  writeFileSync(join(contents, "Resources/daemon/package.json"), JSON.stringify({ version }));
  write(join(contents, "MacOS/Tenon"), `#!/bin/bash\necho "${name} $PPID $1" >> "$(dirname "$0")/../../../result"\n${body}\n`);
  execFileSync("codesign", ["--force", "--sign", "-", join(root, "Tenon.app")], { stdio: "ignore" });
}

const job = (stage: string) => `gui/${process.getuid!()}/ade.tenon.desktop.update.${stage.slice(-6)}`;
const loaded = (stage: string) => spawnSync("launchctl", ["print", job(stage)]).status === 0;

function descendants(pid: number): number[] {
  const children = spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).map(Number);
  return children.flatMap(child => [child, ...descendants(child)]);
}

it.each(["ready", "crash"])("旧 App 退出、系统结束它的全部子进程后，更新照常完成或还原：%s", async mode => {
  setLanguage(mode === "ready" ? "zh" : "en");
  const source = join(dir, "source");
  fakeApp(source, "new", mode === "ready" ? 'touch "$TENON_UPDATE_DIR/ready"\nsleep 1' : "exit 1");
  app = execFileSync("ditto", ["-c", "-k", "--keepParent", join(source, "Tenon.app"), "-"], { maxBuffer: 1 << 24 });
  const root = join(dir, "apps & tools");
  fakeApp(root, "old");
  const result = () => readFileSync(join(root, "result"), "utf8").split("\n").map(line => line.trim()).filter(Boolean);
  const parent = spawn("sleep", ["60"]);
  vi.spyOn(process, "pid", "get").mockReturnValue(parent.pid!);
  expect(await replace(await localRelease(), join(root, "Tenon.app"), vi.fn())).toBe(true);
  vi.restoreAllMocks();
  const stage = join(root, readdirSync(root).find(name => name.startsWith(".tenon-"))!);
  const warning = execFileSync("/usr/bin/plutil", ["-extract", "ProgramArguments.4", "raw", join(stage, "job.plist")], { encoding: "utf8" });
  expect(warning).toContain(mode === "ready" ? "更新已取消" : "update was canceled");
  // 替换任务还在运行，这时打开的 App 不能清掉它的目录。
  await cleanStages(join(root, "Tenon.app"));
  expect(existsSync(join(stage, "Tenon.app"))).toBe(true);
  for (const pid of descendants(process.pid)) process.kill(pid, "SIGTERM");
  // 父进程都是 1：替换后打开的 App 归 launchd，不是脚本或旧 App 的子进程。
  await vi.waitFor(() => {
    expect(loaded(stage)).toBe(false);
    expect(result()).toEqual(mode === "ready" ? ["new 1"] : ["new 1", "old 1 --tenon-rollback"]);
  }, { timeout: 15000, interval: 100 });
  expect(readFileSync(join(root, "Tenon.app/Contents/MacOS/Tenon"), "utf8")).toContain(mode === "ready" ? "new" : "old");
  expect(readdirSync(root).toSorted()).toEqual(["Tenon.app", "result"]);
}, 20000);

it("旧进程 30 秒未退出，清掉暂存包，独立提示更新取消，不移动旧包", () => {
  const installed = join(dir, "Tenon.app");
  mkdirSync(installed);
  write(join(installed, "version"), old);
  const stage = mkdtempSync(join(dir, ".tenon-"));
  mkdirSync(join(stage, "Tenon.app"));
  const script = join(stage, "replace.sh");
  write(script, readFileSync(resolve("scripts/replace-app.sh"), "utf8"));
  const message = "Update cancelled. Please reopen Tenon & try again.";
  // 使用还活着的测试进程，推进 Bash 时钟，截下系统弹窗和注销命令。
  const output = execFileSync("/bin/bash", ["-c", `
    sleep() { SECONDS=30; }
    function /usr/bin/osascript { printf '%s\\n' "$@"; }
    exec() { echo "$*"; exit 0; }
    source "$0" "$@"
  `, script, String(process.pid), installed, message], { encoding: "utf8", timeout: 3000 });
  expect(output).toContain('display alert "Tenon"');
  expect(output.trim().split("\n").slice(-2)).toEqual([message, `launchctl bootout ${job(stage)}`]);
  expect(readdirSync(dir)).toEqual(["Tenon.app"]);
  expect(readFileSync(join(installed, "version"), "utf8")).toBe(old);
});

it("启动时只清理本更新器留下的目录，保留来历不明和正由旧版脚本更新的目录", async () => {
  const make = (name: string, ...files: string[]) => {
    mkdirSync(join(dir, name));
    for (const file of files) write(join(dir, name, file), "");
  };
  make(".tenon-aaaaa1", "app.zip", "previous.app", "replace.sh");
  make(".tenon-aaaaa2", "replace.sh", "ready");
  make(".tenon-aaaaa3", "app.zip", "notes.txt");
  make(".tenon-backup1", "app.zip");
  vi.stubEnv("TENON_UPDATE_DIR", join(dir, ".tenon-aaaaa2"));
  await cleanStages(join(dir, "Tenon.app"));
  expect(readdirSync(dir).toSorted()).toEqual([".tenon-aaaaa2", ".tenon-aaaaa3", ".tenon-backup1"]);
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

// 假 SSH 在本机执行传来的脚本。前台进程被杀时像真 SSH 断线一样以 255 退出。
function fakeSsh(body = `bash -c 'echo $$ > "$HOME/ssh.pid"; exec /bin/bash -s'
code=$?
[[ $code == 137 ]] && exit 255
exit $code`) {
  const cmd = join(dir, "ssh");
  write(cmd, `#!/bin/bash
[[ "$*" == *"-oBatchMode=yes -oStrictHostKeyChecking=yes"* ]] || exit 1
${body}
`);
  return cmd;
}

function setup() {
  const cmd = fakeSsh();
  const initial = archive(old);
  const file = join(dir, "initial.tgz");
  writeFileSync(file, initial);
  execFileSync(process.execPath, [resolve("scripts/update-daemon.mjs"), "install", file, hash(initial)]);
  write(join(home, "device-id"), "test");
  return (request: object) => ssh("user@alias", { deviceId: "test", ...request }, cmd);
}

it("校验失败、连错电脑和忙碌都不切换，确认后才强制，保留上一版并可退回", async () => {
  const run = setup();
  const current = () => readlinkSync(join(home, "runtime/current"));
  daemon = archive(version);
  const next = (await localRelease()).daemon;
  expect((await run({ ...next, deviceId: "wrong" })).state).toBe("device");
  expect((await run({ ...next, sha256: "bad" })).state).toBe("checksum");
  write(join(home, "busy"), "");
  expect((await run(next)).state).toBe("busy");
  expect(current()).toBe(old);
  const stale = join(home, "runtime/0.1.0+000000000000");
  mkdirSync(stale);
  expect((await run({ ...next, force: true })).state).toBe("success");
  expect(current()).toBe(version);
  expect(await run({ ...next, version: old, force: true })).toMatchObject({ state: "current", version });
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
  expect(await change("-alpha.9")).toBe("current");
  expect(await change("-beta.1")).toBe("success");
  expect(await change("")).toBe("success");
  expect(await change("-beta.2")).toBe("current");
}, 15000);

it.each([true, false])("下载期间 SSH 中断，自动重连并给出这次更新的最终结果，启动失败回退：%s", async broken => {
  setup();
  daemon = archive(version, broken);
  interrupt = true;
  const expected = broken ? old : version;
  const next = { ...(await localRelease()).daemon, deviceId: "test" };
  expect(await updateDaemon("user@alias", next, join(dir, "ssh"), 200)).toMatchObject({ state: broken ? "restored" : "success", version: expected });
  expect(interrupt).toBe(false);
  expect(readlinkSync(join(home, "runtime/current"))).toBe(expected);
  expect(readFileSync(join(home, "running"), "utf8")).toBe(expected);
}, 15000);

it("断线时更新还没开始，不把上一次的成功当成这次的结果", async () => {
  const run = setup();
  daemon = archive(version);
  const next = { ...(await localRelease()).daemon, deviceId: "test" };
  expect((await run(next)).state).toBe("success");
  const cmd = fakeSsh(`if [[ -e "$HOME/dropped" ]]; then exec /bin/bash -s; fi
touch "$HOME/dropped"
echo TENON_STARTED
exit 255`);
  expect(await updateDaemon("user@alias", next, cmd, 10)).toEqual({ state: "unconfirmed" });
}, 15000);

it("经 SSH 认出完整 App 和没有安装独立服务的电脑，不做任何改动", async () => {
  const cmd = fakeSsh();
  mkdirSync(home);
  expect(await ssh("mac", {}, cmd)).toEqual({ state: "missing" });
  mkdirSync(join(home, "runtime", version, "Contents"), { recursive: true });
  symlinkSync(version, join(home, "runtime/current"));
  // 以前装过独立服务，后来改用 App，以正在使用的为准。
  mkdirSync(join(home, "bin"));
  write(join(home, "bin/tenon"), "");
  expect(await ssh("mac", {}, cmd)).toEqual({ state: "app" });
  expect(readdirSync(home).toSorted()).toEqual(["bin", "runtime"]);
});

it("认不出的失败和对方脚本出错都不猜原因", async () => {
  expect(await ssh("mac", {}, fakeSsh("echo 'kex_exchange_identification: Connection closed by remote host' >&2; exit 255"))).toEqual({ state: "unknown" });
  // 脚本自己的报错里即使有相同的字样，也不是 SSH 的问题。
  expect(await ssh("mac", {}, fakeSsh("echo 'Permission denied (publickey).' >&2; exit 1"))).toEqual({ state: "unknown" });
  expect(await ssh("mac", {}, fakeSsh("echo hello"))).toEqual({ state: "unknown" });
  expect(() => ssh("-oProxyCommand=x", {})).toThrow("登录地址");
});

it("更新后重新打开时，App 被激活才显示窗口", () => {
  const show = vi.fn<() => void>();
  const window = { show } as unknown as Parameters<typeof showWhenActive>[0];
  electron.active = true;
  showWhenActive(window);
  expect(show).toHaveBeenCalledTimes(1);
  electron.active = false;
  showWhenActive(window);
  expect(show).toHaveBeenCalledTimes(1);
  electron.activated.forEach((listener) => listener());
  expect(show).toHaveBeenCalledTimes(2);
});

it("真实 OpenSSH 的连接、身份和登录错误分别归类", async () => {
  // 临时 sshd 只监听本机，不接受任何登录，不会执行到更新脚本。
  const key = (name: string) => execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(dir, name)]);
  key("host"); key("other"); key("user");
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, "close");
  const known = join(dir, "known");
  writeFileSync(join(dir, "sshd_config"), `ListenAddress 127.0.0.1:${port}\nHostKey "${join(dir, "host")}"\nPidFile none\nAuthorizedKeysFile none\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\n`);
  writeFileSync(join(dir, "ssh_config"), `Host mac\n  HostName 127.0.0.1\n  Port ${port}\nHost nowhere\n  HostName tenon.invalid\nHost *\n  UserKnownHostsFile "${known}"\n  GlobalKnownHostsFile none\n  IdentitiesOnly yes\n  IdentityAgent none\n  IdentityFile "${join(dir, "user")}"\n`);
  const cmd = join(dir, "real-ssh");
  write(cmd, `#!/bin/bash\nexec /usr/bin/ssh -F "${join(dir, "ssh_config")}" "$@"\n`);
  const run = async (target = "mac") => (await ssh(target, {}, cmd)).state;
  expect(await run("nowhere")).toBe("unreachable");
  expect(await run()).toBe("unreachable");
  const sshd = spawn("/usr/sbin/sshd", ["-D", "-e", "-f", join(dir, "sshd_config")], { stdio: "ignore" });
  try {
    await vi.waitFor(async () => expect(await run()).toBe("hostKey"), { timeout: 5000 });
    const trust = (name: string) => writeFileSync(known, `[127.0.0.1]:${port} ` + readFileSync(join(dir, name + ".pub"), "utf8"));
    trust("other");
    expect(await run()).toBe("hostChanged");
    trust("host");
    expect(await run()).toBe("login");
  } finally {
    sshd.kill();
  }
}, 20000);
