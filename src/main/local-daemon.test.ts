// 安装版的后台运行环境：按版本复制的运行时。
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const showMessageBox = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<{ response: number }>>());
const mainWindow = vi.hoisted(() => ({}));
vi.mock("electron", () => ({ app: { isPackaged: true }, BrowserWindow: { getAllWindows: () => [mainWindow] }, dialog: { showMessageBox } }));
const { installRuntime } = await import("./local-daemon");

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

/** 旧版 1 在运行，打开带版本 2 的 App。 */
async function upgrade(...flags: string[]) {
  const home = temporary();
  const app = join(temporary(), "Contents");
  for (const directory of ["MacOS", "Frameworks", "Resources/daemon"]) mkdirSync(join(app, directory), { recursive: true });
  writeFileSync(join(app, "Info.plist"), "");
  writeFileSync(join(app, "MacOS", basename(process.execPath)), script);
  chmodSync(join(app, "MacOS", basename(process.execPath)), 0o755);
  writeFileSync(join(app, "Resources/daemon/package.json"), '{"version":"2"}');
  mkdirSync(join(home, "runtime/1"), { recursive: true });
  cpSync(app, join(home, "runtime/1/Contents"), { recursive: true });
  symlinkSync("1", join(home, "runtime/current"));
  writeFileSync(join(home, "running"), "1");
  for (const flag of flags) writeFileSync(join(home, flag), "2\n");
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
  expect([running(), current(), runtimes()]).toEqual(["2", "2", ["1", "2", "current"]]);
  expect(calls().filter((call) => !call.endsWith("status"))).toEqual([
    "2 daemon stop --if-idle", "2 daemon start --detach --shell-env", "2 service install --next-login",
  ]);
  await daemon.startDaemon();
  expect(calls().filter((call) => call.includes("start"))).toHaveLength(1);
});

it("忙时先问，选以后再说就什么都不动，确认后才强制停止", async () => {
  const later = await upgrade("busy");
  showMessageBox.mockResolvedValue({ response: 0 });
  await later.daemon.prepareDaemon();
  expect([later.running(), later.current(), later.runtimes()]).toEqual(["1", "1", ["1", "2", "current"]]);
  expect(later.calls().some((call) => /--force|install/.test(call))).toBe(false);
  const now = await upgrade("busy");
  showMessageBox.mockResolvedValue({ response: 1 });
  await now.daemon.prepareDaemon();
  expect(now.calls()).toContain("2 daemon stop --force");
  expect([now.running(), now.current()]).toEqual(["2", "2"]);
});

it("新版启动失败时重新启动旧版并说明原因，旧运行时和登录项不变", async () => {
  const { daemon, running, calls, current, runtimes } = await upgrade("broken");
  const cli = await daemon.prepareDaemon();
  expect(cli.command).toContain("/runtime/1/");
  expect([running(), current(), runtimes()]).toEqual(["1", "1", ["1", "2", "current"]]);
  expect(calls().some((call) => call.includes("install"))).toBe(false);
  expect(showMessageBox).toHaveBeenCalledExactlyOnceWith(mainWindow, expect.objectContaining({ type: "error", detail: expect.stringContaining("boom") }));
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
  expect(calls()).toContain("2 daemon stop --force");
});
