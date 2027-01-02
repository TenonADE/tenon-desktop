// 安装版的后台运行环境：按版本复制的运行时。
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const showMessageBox = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<{ response: number }>>());
const mainWindow = vi.hoisted(() => ({ webContents: { isOffscreen: () => false } }));
vi.mock("electron", () => ({ app: { isPackaged: true, getPath: () => process.env.TENON_HOME }, BrowserWindow: { getAllWindows: () => [{ webContents: { isOffscreen: () => true } }, mainWindow] }, dialog: { showMessageBox } }));
const { daemonUpdating, installRuntime } = await import("./local-daemon");

const roots: string[] = [];
const temporary = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "tenon-local-")));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  Reflect.deleteProperty(process, "resourcesPath");
  showMessageBox.mockReset();
});

it("按版本复制运行时，App 移走后仍完整", async () => {
  const app = join(temporary(), "Contents");
  for (const directory of ["MacOS", "Frameworks", "Resources/daemon"]) mkdirSync(join(app, directory), { recursive: true });
  writeFileSync(join(app, "Info.plist"), "");
  writeFileSync(join(app, "MacOS/Tenon"), "one", { mode: 0o755 });
  writeFileSync(join(app, "Resources/daemon/package.json"), "{}");
  writeFileSync(join(app, "Resources/app.asar"), "");
  const root = join(temporary(), "runtime");
  const first = await installRuntime(app, root, "1.0.0+a");
  expect(first).toBe(join(root, "1.0.0+a/Contents"));
  expect(existsSync(join(first, "Resources/daemon/package.json"))).toBe(true);
  expect(existsSync(join(first, "Resources/app.asar"))).toBe(false);
  writeFileSync(join(app, "MacOS/Tenon"), "two");
  await installRuntime(app, root, "1.0.0+a");
  expect(readFileSync(join(first, "MacOS/Tenon"), "utf8")).toBe("one");
  const second = await installRuntime(app, root, "1.0.0+b");
  rmSync(app, { recursive: true });
  expect(readFileSync(join(second, "MacOS/Tenon"), "utf8")).toBe("two");
  await expect(installRuntime(app, root, "1.0.0+c")).rejects.toThrow("No such file");
  expect(existsSync(join(root, "1.0.0+c"))).toBe(false);
});

it.runIf(process.platform === "darwin")("运行时副本不带扩展属性，不改动源文件和链接目标，只读文件也可安装", async () => {
  const base = temporary(), app = join(base, "Contents"), root = join(base, "runtime");
  for (const name of ["MacOS", "Frameworks", "Resources/daemon"]) mkdirSync(join(app, name), { recursive: true });
  writeFileSync(join(app, "Info.plist"), "");
  const binary = join(app, "MacOS/Tenon"), outside = join(base, "outside");
  const attribute = "org.tenon.test";
  for (const file of [binary, outside]) {
    writeFileSync(file, "source", { mode: 0o755 });
    execFileSync("/usr/bin/xattr", ["-w", attribute, "source", file]);
  }
  symlinkSync(outside, join(app, "Frameworks/link"));
  const attrs = (file: string) => execFileSync("/usr/bin/xattr", [file], { encoding: "utf8" });
  for (const version of ["1.0.0+a", "1.0.0+b"]) {
    if (version === "1.0.0+b") chmodSync(binary, 0o555);
    const copy = await installRuntime(app, root, version);
    expect(attrs(join(copy, "MacOS/Tenon"))).not.toContain(attribute);
    expect(readlinkSync(join(copy, "Frameworks/link"))).toBe(outside);
    expect(attrs(binary)).toContain(attribute);
    expect(attrs(outside)).toContain(attribute);
  }
});

it("更新任务的目录在、且最近有变化时算正在更新，中断后留下的不算", () => {
  const home = temporary();
  vi.stubEnv("TENON_HOME", home);
  expect(daemonUpdating()).toBe(false);
  const lock = join(home, ".updating");
  mkdirSync(lock);
  expect(daemonUpdating()).toBe(true);
  const old = Date.now() / 1000 - 11 * 60;
  utimesSync(lock, old, old);
  expect(daemonUpdating()).toBe(false);
});

const V0 = "0.1.0+000000000000", V1 = "0.2.0-alpha.1+111111111111", V2 = "0.2.0-alpha.2+222222222222";

// 用脚本代替运行时。daemon 的版本记在 running 文件，busy、broken 文件控制是否忙、哪个版本起不来。
const script = `#!/bin/sh
shift
version=$(basename "$(cd "$(dirname "$0")/../.." && pwd)")
echo "$version $*" >> "$TENON_HOME/calls"
status() {
  [ -f "$TENON_HOME/running" ] || { echo '{"running":false}'; return; }
  busy=false; [ -f "$TENON_HOME/busy" ] && busy=true
  echo "{\\"running\\":true,\\"version\\":\\"$(cat "$TENON_HOME/running")\\",\\"busy\\":$busy}"
}
case "$1 $2" in
  "daemon start")
    grep -qx "$version" "$TENON_HOME/broken" 2>/dev/null && { echo "boom" >&2; exit 1; }
    printf %s "$version" > "$TENON_HOME/running" ;;
  "daemon stop") [ "$3" = --if-idle ] && [ -f "$TENON_HOME/busy" ] || rm -f "$TENON_HOME/running" ;;
  "service status") echo '{"installed":true}'; exit ;;
esac
status
`;

/** 旧版 V1 在运行，打开带版本 V2 的 App。 */
const upgrade = (...flags: string[]) => open(V2, ...flags);

/** V1 在运行，打开带 bundled 版的 App。 */
async function open(bundled: string, ...flags: string[]) {
  const home = temporary();
  const app = join(temporary(), "Contents");
  for (const directory of ["MacOS", "Frameworks", "Resources/daemon"]) mkdirSync(join(app, directory), { recursive: true });
  writeFileSync(join(app, "Info.plist"), "");
  writeFileSync(join(app, "MacOS", basename(process.execPath)), script);
  chmodSync(join(app, "MacOS", basename(process.execPath)), 0o755);
  writeFileSync(join(app, "Resources/daemon/package.json"), JSON.stringify({ version: bundled }));
  mkdirSync(join(home, "runtime", V1), { recursive: true });
  cpSync(app, join(home, "runtime", V1, "Contents"), { recursive: true });
  symlinkSync(V1, join(home, "runtime/current"));
  writeFileSync(join(home, "running"), V1);
  for (const flag of flags) writeFileSync(join(home, flag), bundled + "\n");
  vi.stubEnv("TENON_HOME", home);
  Object.defineProperty(process, "resourcesPath", { value: join(app, "Resources"), configurable: true });
  vi.resetModules();
  const daemon = await import("./local-daemon");
  return {
    daemon,
    running: () => readFileSync(join(home, "running"), "utf8"),
    calls: () => readFileSync(join(home, "calls"), "utf8").trim().split("\n"),
    current: () => readlinkSync(join(home, "runtime/current")),
    runtimes: () => readdirSync(join(home, "runtime")).sort(),
  };
}

it("空闲时直接换新，新版启动后才改登录项，保留上一版", async () => {
  const { daemon, running, calls, current, runtimes } = await upgrade();
  mkdirSync(join(process.env.TENON_HOME!, "runtime/0"));
  await daemon.prepareDaemon();
  expect(showMessageBox).not.toHaveBeenCalled();
  expect([running(), current(), runtimes()]).toEqual([V2, V2, [V1, V2, "current"]]);
  expect(calls().filter((call) => !call.endsWith("status"))).toEqual([
    V2 + " daemon stop --if-idle", V2 + " daemon start --detach --shell-env", V2 + " service install --next-login",
  ]);
  await daemon.startDaemon();
  expect(calls().filter((call) => call.includes("start"))).toHaveLength(1);
});

it("忙时先问，选以后再说就什么都不动，确认后才强制停止", async () => {
  const later = await upgrade("busy");
  showMessageBox.mockResolvedValue({ response: 0 });
  await later.daemon.prepareDaemon();
  expect([later.running(), later.current(), later.runtimes()]).toEqual([V1, V1, [V1, V2, "current"]]);
  expect(later.calls().some((call) => /--force|install/.test(call))).toBe(false);
  const now = await upgrade("busy");
  showMessageBox.mockResolvedValue({ response: 1 });
  await now.daemon.prepareDaemon();
  expect(now.calls()).toContain(V2 + " daemon stop --force");
  expect([now.running(), now.current()]).toEqual([V2, V2]);
});

it("后台服务比 App 自带的新时照常使用，不换回旧版，也不清理它的运行时", async () => {
  // 只有正在运行的较新。
  const ahead = await open(V0);
  symlinkSync(V0, join(process.env.TENON_HOME!, "runtime/next"));
  renameSync(join(process.env.TENON_HOME!, "runtime/next"), join(process.env.TENON_HOME!, "runtime/current"));
  await ahead.daemon.prepareDaemon();
  expect(ahead.running()).toBe(V1);
  expect(ahead.runtimes()).toContain(V1);
  expect(ahead.calls().filter((call) => /stop|start|install/.test(call))).toEqual([]);
  // current 较新：不论是否在运行，都用它，连 App 自带的都不复制。
  for (const running of [true, false]) {
    const { daemon, calls, current, runtimes, running: version } = await open(V0);
    if (!running) rmSync(join(process.env.TENON_HOME!, "running"));
    expect((await daemon.prepareDaemon()).command).toContain("/runtime/" + V1 + "/");
    expect([version(), current(), runtimes()]).toEqual([V1, V1, [V1, "current"]]);
    expect(calls().filter((call) => !call.endsWith("status"))).toEqual(running ? [] : [V1 + " daemon start --detach --shell-env"]);
  }
  expect(showMessageBox).not.toHaveBeenCalled();
});

it.each([V0, V1])("单独安装的后台服务不低于 App %s 时，用它自己的命令启动", async bundled => {
  const { daemon, running } = await open(bundled);
  const home = process.env.TENON_HOME!;
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "bin/tenon"), `echo '{"running":true,"version":"${V1}"}'`);
  rmSync(join(home, "runtime", V1, "Contents"), { recursive: true });
  mkdirSync(join(home, "runtime", V1, "daemon"));
  writeFileSync(join(home, "runtime", V1, "daemon/package.json"), JSON.stringify({ version: V1 }));
  expect(await daemon.prepareDaemon()).toMatchObject({ command: "/bin/sh", entry: join(home, "bin/tenon") });
  expect(running()).toBe(V1);
});

it("独立版切换到新版 App 后仍识别自己的命令行入口", async () => {
  const { daemon } = await upgrade();
  const home = process.env.TENON_HOME!;
  vi.stubEnv("HOME", home);
  mkdirSync(join(home, "bin"));
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  const wrapper = join(home, "bin/tenon");
  writeFileSync(wrapper, "#!/bin/sh\n# Tenon standalone\n");
  symlinkSync(wrapper, join(home, ".local/bin/tenon"));
  expect((await daemon.installTool())?.tool.installed).toBe(true);
  expect(readlinkSync(join(home, ".local/bin/tenon"))).toBe(wrapper);
});

it("收到退出信号时不提问，只在空闲时停止 daemon；用户自己退出时照常先问", async () => {
  const { daemon, calls } = await upgrade("busy");
  showMessageBox.mockResolvedValue({ response: 0 });
  await daemon.prepareDaemon();
  showMessageBox.mockClear();
  expect(await daemon.stopOnQuit(true)).toBe(true);
  expect(showMessageBox).not.toHaveBeenCalled();
  // 准备时已经有过一次同样的调用，要等到退出时由独立进程发出的这一次，否则它会在清理目录时才写入。
  await vi.waitFor(() => expect(calls().filter(call => call === V2 + " daemon stop --if-idle")).toHaveLength(2));
  expect(await daemon.stopOnQuit()).toBe(false);
  // 提示挂在主窗口上，不卡住主线程。
  expect(showMessageBox).toHaveBeenCalledExactlyOnceWith(mainWindow, expect.objectContaining({ defaultId: 0 }));
});

it("新版启动失败时重新启动旧版并说明原因，旧运行时和登录项不变", async () => {
  const { daemon, running, calls, current, runtimes } = await upgrade("broken");
  const cli = await daemon.prepareDaemon();
  expect(cli.command).toContain("/runtime/" + V1 + "/");
  expect([running(), current(), runtimes()]).toEqual([V1, V1, [V1, V2, "current"]]);
  expect(calls().some((call) => call.includes("install"))).toBe(false);
  expect(showMessageBox).toHaveBeenCalledExactlyOnceWith(mainWindow, expect.objectContaining({ type: "error", detail: expect.stringContaining("boom") }));
});

it("更新确认要等后台握手，回退到旧后台时不能误报成功，单独升级过的后台可以继续用", async () => {
  const broken = await upgrade("broken");
  await expect(broken.daemon.requireUpdatedDaemon(V2)).rejects.toThrow("后台服务连接已断开");
  expect(broken.running()).toBe(V1);
  const healthy = await upgrade();
  await healthy.daemon.requireUpdatedDaemon(V2);
  expect(healthy.running()).toBe(V2);
  const newer = await open(V0);
  await newer.daemon.requireUpdatedDaemon(V0);
  expect(newer.running()).toBe(V1);
});

it("App 更新取消或尚未校验完成时，不打断正在运行的任务", async () => {
  const { daemon, calls } = await upgrade("busy");
  showMessageBox.mockResolvedValue({ response: 0 });
  await daemon.prepareDaemon();
  expect(await daemon.prepareAppUpdate()).toBeUndefined();
  showMessageBox.mockResolvedValue({ response: 1 });
  const stop = await daemon.prepareAppUpdate();
  expect(calls().some(call => call.includes("--force"))).toBe(false);
  await stop!();
  expect(calls()).toContain(V2 + " daemon stop --force");
});
