// 本机 daemon 的启动、更换和停止。
//
// 安装包里的 daemon 用 Electron 自带的 Node 运行。运行前先把 Electron 和 daemon 复制到
// TENON_HOME/runtime/<版本>，daemon、登录项和命令行工具都从那里运行，App 被移动、替换、
// 推出安装盘或被系统放到随机路径时都不受影响。开发时直接用 desktop 仓库旁边的 daemon 构建产物。
import { spawn } from "node:child_process";
import { cp } from "node:fs/promises";
import { writeFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { app, BrowserWindow, dialog, type MessageBoxOptions } from "electron";
import type { BackgroundChange, BackgroundState } from "../shared/bridge";
import type { MessageKey } from "../shared/i18n";
import { newerThan } from "../shared/version";
import { t } from "./language";
import { readSettings, saveSettings } from "./settings";

const windows = process.platform === "win32";
const COMMAND_TIMEOUT_MS = windows ? 60_000 : 20_000;

export function tenonHome(): string {
  return process.env.TENON_HOME ?? join(homedir(), ".tenon");
}

/** 别的设备或 SSH 脚本正在更新本机的后台服务，两种都用这个目录互斥。更新任务中断后会留下目录，10 分钟没有变化就不算。 */
export function daemonUpdating(): boolean {
  const lock = statSync(join(tenonHome(), ".updating"), { throwIfNoEntry: false });
  return !!lock && Date.now() - lock.mtimeMs < 10 * 60_000;
}

interface Cli { command: string; entry: string; env: NodeJS.ProcessEnv }
interface Status { running: boolean; pid?: number; version?: string; busy?: boolean }

function run(command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: app.isPackaged ? homedir() : undefined, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-2000); });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(t("main.daemonTimeout")));
    }, timeout);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(t("main.daemonSpawn", { error: error.message })));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

// cp -cR 在 APFS 同卷使用写时复制，跨卷自动普通复制。-c 与 -X 互斥，
// 只清理暂存副本上的扩展属性。-s 处理符号链接自身，不能跟到副本外。
async function copyRuntime(contents: string, stage: string, clone: boolean) {
  const execute = async (command: string, ...args: string[]) => {
    const { code, stderr } = await run(command, args, process.env, 60_000);
    if (code !== 0) throw new Error(stderr.trim());
  };
  const target = join(stage, "Contents");
  mkdirSync(join(target, "Resources"), { recursive: true });
  const flag = clone ? "-cR" : "-RX";
  await execute("/bin/cp", flag, join(contents, "Info.plist"), join(contents, "MacOS"), join(contents, "Frameworks"), target);
  await execute("/bin/cp", flag, join(contents, "Resources/daemon"), join(target, "Resources"));
  if (clone) await execute("/usr/bin/xattr", "-crs", target);
}

/** 按版本复制一份运行时，已有同版本时直接使用。 */
export async function installRuntime(contents: string, root: string, version: string): Promise<string> {
  const target = join(root, version);
  if (!lstatSync(target, { throwIfNoEntry: false })) {
    const temporary = `${target}.tmp`;
    rmSync(temporary, { recursive: true, force: true });
    if (windows) {
      // NSIS 在无法查询进程路径时按文件名关闭 Tenon.exe，后台服务使用独立的名字。
      mkdirSync(join(temporary, "resources"), { recursive: true });
      for (const name of readdirSync(contents)) {
        if (name === basename(process.execPath) || /\.(dll|bin|dat|pak)$/i.test(name) || name === "locales") {
          await cp(join(contents, name), join(temporary, name === basename(process.execPath) ? "TenonDaemon.exe" : name), { recursive: true });
        }
      }
      await cp(join(contents, "resources/daemon"), join(temporary, "resources/daemon"), { recursive: true });
    } else {
      try {
        await copyRuntime(contents, temporary, process.platform === "darwin");
      } catch (error) {
        if (process.platform !== "darwin") throw error;
        // 只读文件可能无法清理属性。丢弃未发布的暂存副本，沿用原来的复制路径。
        rmSync(temporary, { recursive: true, force: true });
        await copyRuntime(contents, temporary, false);
      }
    }
    renameSync(temporary, target);
  }
  return windows ? target : join(target, "Contents");
}

/** `current` 指向最近一次成功启动的版本。 */
function useRuntime(root: string, version: string): void {
  const link = join(root, "current.tmp");
  rmSync(link, { force: true });
  if (windows) writeFileSync(link, version, { flag: "wx" });
  else symlinkSync(version, link);
  renameSync(link, join(root, "current"));
}

function pruneRuntimes(root: string, version: string, previous?: string): void {
  if (previous === version) return;
  for (const name of readdirSync(root)) {
    if (name !== previous && name !== version && name !== "current") rmSync(join(root, name), { recursive: true, force: true });
  }
}

/** 开发时不改变原有行为：用 PATH 里的 node 运行，不更换也不停止 daemon。 */
const developmentCli = (): Cli => ({
  command: "node",
  entry: process.env.TENON_DAEMON_ENTRY ?? resolve(app.getAppPath(), "../daemon/dist/cli.js"),
  env: process.env,
});

async function tenon(cli: Cli, ...args: string[]): Promise<unknown> {
  const { code, stdout, stderr } = await run(cli.command, [cli.entry, ...args], cli.env, COMMAND_TIMEOUT_MS);
  if (code !== 0) throw new Error(t("main.daemonExit", { code: String(code), detail: stderr.trim() || cli.entry }));
  return JSON.parse(stdout);
}

// 预览用的离屏窗口不能承载系统对话框。
const dialogWindow = () => BrowserWindow.getAllWindows().find(window => !window.webContents.isOffscreen());

/** 会打断正在进行的任务时先问用户，默认按钮不打断。 */
async function confirmInterrupt(message: MessageKey, detail: MessageKey, cancel: MessageKey, proceed: MessageKey): Promise<boolean> {
  const options: MessageBoxOptions = {
    type: "question", message: t(message), detail: t(detail), buttons: [t(cancel), t(proceed)], defaultId: 0, cancelId: 0,
  };
  // 没有父窗口的提示会在 macOS 上卡住主线程，新窗口报不了就绪，也收不到退出信号。
  const window = dialogWindow();
  const { response } = await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
  return response === 1;
}

const runtimeCli = (contents: string): Cli => ({
  command: windows && existsSync(join(contents, "TenonDaemon.exe"))
    ? join(contents, "TenonDaemon.exe") : join(contents, windows ? "" : "MacOS", basename(process.execPath)),
  entry: join(contents, windows ? "resources" : "Resources", "daemon/dist/cli.js"),
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
});

/** 已安装的某个版本。单独安装的后台服务没有 Contents，用它自己的命令运行。 */
function installedCli(root: string, version: string): Cli {
  if (windows) return runtimeCli(join(root, version));
  const contents = join(root, version, "Contents");
  return existsSync(contents) ? runtimeCli(contents) : { command: "/bin/sh", entry: join(tenonHome(), "bin/tenon"), env: process.env };
}

const daemonStatus = (cli: Cli) => tenon(cli, "daemon", "status") as Promise<Status>;

/** 从访达打开的安装版没有终端里的环境变量，由 daemon 自己从登录 shell 读取。 */
async function ensureRunning(cli: Cli): Promise<void> {
  if (app.isPackaged && (await daemonStatus(cli)).running) return;
  await tenon(cli, "daemon", "start", "--detach", ...(app.isPackaged && !windows ? ["--shell-env"] : []));
}

/** 让当前版本的 daemon 运行起来并确认能握手。正在运行的更新，或用户选择以后再换时返回 false。 */
async function replaceDaemon(cli: Cli, version: string): Promise<boolean> {
  const status = await daemonStatus(cli);
  if (status.running && status.version !== version) {
    if (status.version && newerThan(status.version, version)) return false;
    const stopping = await tenon(cli, "daemon", "stop", "--if-idle") as Status;
    if (stopping.running) {
      if (!await confirmInterrupt("main.replaceTitle", "main.replaceDetail", "main.replaceLater", "main.replaceNow")) return false;
      const target = windows ? ["--expected-pid", String(stopping.pid)] : [];
      const stopped = await tenon(cli, "daemon", "stop", "--force", ...target) as Status;
      if (windows && stopped.running) return false;
    }
  }
  await ensureRunning(cli);
  if ((await daemonStatus(cli)).version !== version) throw new Error(t("main.daemonClosed"));
  return true;
}

/**
 * 每次打开 App 准备一次：复制运行时，换掉较旧的 daemon。后台服务可以单独更新，比 App 自带的新时照常使用。
 * 新版启动成功后才改 `current` 和登录项、删旧运行时，启动失败就继续用旧版。
 */
async function prepareCli(): Promise<Cli> {
  if (!app.isPackaged) return developmentCli();
  const { version } = JSON.parse(readFileSync(join(process.resourcesPath, "daemon/package.json"), "utf8")) as { version: string };
  const root = join(tenonHome(), "runtime");
  mkdirSync(tenonHome(), { recursive: true, mode: 0o700 });
  const current = join(root, "current");
  const previous = lstatSync(current, { throwIfNoEntry: false }) &&
    (windows ? readFileSync(current, "utf8") : readlinkSync(current));
  if (windows && previous && !/^[0-9]+\.[0-9]+\.[0-9]+(?:-(?:alpha|beta)\.[0-9]+)?\+[a-f0-9]{12}$/.test(previous)) throw new Error("Invalid runtime version");
  if (previous && (newerThan(previous, version) ||
    previous === version && !windows && existsSync(join(current, "daemon/package.json")))) {
    const newer = installedCli(root, previous);
    await ensureRunning(newer);
    return newer;
  }
  let cli: Cli;
  try {
    cli = runtimeCli(await installRuntime(dirname(process.resourcesPath), root, version));
    if (!await replaceDaemon(cli, version)) {
      if (!previous) useRuntime(root, version);
      return cli;
    }
  } catch (error) {
    if (!previous || previous === version) throw error;
    const old = installedCli(root, previous);
    await ensureRunning(old).catch(() => { throw error; });
    // 不等用户关掉提示，界面先连上旧版。没有父窗口的提示会在 macOS 上卡住主线程，所以挂到主窗口；窗口已关就不提示。
    const window = dialogWindow();
    if (window) void dialog.showMessageBox(window, {
      type: "error", message: t("main.replaceFailedTitle"), detail: t("main.replaceFailedDetail", { error: (error as Error).message }),
    });
    return old;
  }
  useRuntime(root, version);
  if (!windows && await autostart(cli)) await tenon(cli, "service", "install", "--next-login");
  pruneRuntimes(root, version, previous);
  return cli;
}

let prepared: Promise<Cli> | undefined;

export function prepareDaemon(): Promise<Cli> {
  prepared ??= prepareCli().catch((error) => {
    prepared = undefined;
    throw error;
  });
  return prepared;
}

/** 普通启动可以退回旧后台。Windows 换包要等实际握手，并确认没有退回旧版。 */
export async function requireUpdatedDaemon(expected: string) {
  const status = await daemonStatus(await prepareDaemon());
  if (!status.running || !status.version || (status.version !== expected && !newerThan(status.version, expected))) {
    throw new Error(t("main.daemonClosed"));
  }
}

let starting: Promise<unknown> | undefined;

/** `daemon start --detach`：daemon 就绪后命令才退出。多次调用共用同一次启动。 */
export function startDaemon(): Promise<unknown> {
  starting ??= prepareDaemon().then(ensureRunning).finally(() => {
    starting = undefined;
  });
  return starting;
}

/** 下载前询问，校验通过后才打断用户同意停止的进程。其余情况由新版按 --if-idle 切换。 */
export async function prepareAppUpdate() {
  const cli = await prepareDaemon();
  const status = await daemonStatus(cli);
  const busy = status.running && status.busy !== false;
  if (busy && !await confirmInterrupt("update.busy", "update.interrupt", "main.replaceLater", "main.replaceNow")) return;
  return async () => {
    if (busy && (await daemonStatus(cli)).pid === status.pid) {
      await tenon(cli, "daemon", "stop", "--force", ...(windows ? ["--expected-pid", String(status.pid)] : []));
    }
  };
}

const settingsFile = () => join(app.getPath("userData"), "settings.json");
const keepRunning = () => readSettings(settingsFile()).keepDaemonRunning !== false;

export const stopsOnQuit = () => app.isPackaged && !keepRunning() && prepared !== undefined;

/** 关掉“退出后保持运行”时停止 daemon，有任务在跑先问用户。返回 false 表示不退出。
 *  收到退出信号时没有人在电脑前，不提问，有任务就让 daemon 继续运行。 */
export async function stopOnQuit(unattended = false): Promise<boolean> {
  const cli = await prepareDaemon();
  // 查不到状态时按有任务处理。
  const status = unattended ? undefined : await daemonStatus(cli).catch(() => undefined);
  const busy = !unattended && (status?.busy ?? true);
  if (busy && !await confirmInterrupt("main.quitTitle", "main.quitDetail", "main.quitCancel", "main.quitNow")) return false;
  // 由独立进程停止，不拖住 App 退出。没问过用户时，daemon 这时才发现有任务就不停。
  const target = windows && busy && status?.pid ? ["--expected-pid", String(status.pid)] : [];
  spawn(cli.command, [cli.entry, "daemon", "stop", busy ? "--force" : "--if-idle", ...target], { cwd: homedir(), env: cli.env, windowsHide: true, detached: true, stdio: "ignore" }).unref();
  return true;
}

const autostart = async (cli: Cli) => (await tenon(cli, "service", "status") as { installed: boolean }).installed;

const toolLink = () => join(homedir(), ".local/bin/tenon");
const standaloneTool = () => join(tenonHome(), "bin/tenon");
const toolTarget = () => existsSync(join(tenonHome(), "runtime/current/daemon/package.json"))
  ? standaloneTool() : join(tenonHome(), "runtime/current/Contents/Resources/daemon/bin/tenon");

function toolInstalled(): boolean {
  const link = toolLink();
  if (!lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  const target = readlinkSync(link);
  // 独立安装器的入口会跟随 current 转交给 App，保留这个链接即可。
  return target === toolTarget() || target === standaloneTool() && !!lstatSync(target, { throwIfNoEntry: false })?.isFile()
    && readFileSync(target, "utf8").startsWith("#!/bin/sh\n# Tenon standalone\n");
}

/** 开发时返回 null，设置页不显示这一段。 */
export async function backgroundState(): Promise<BackgroundState | null> {
  if (!app.isPackaged || windows) return null;
  return {
    keepRunning: keepRunning(),
    autostart: await autostart(await prepareDaemon()),
    tool: { installed: toolInstalled(), path: toolLink() },
  };
}

export async function changeBackground(change: BackgroundChange): Promise<BackgroundState | null> {
  if (windows) return null;
  if (change.keepRunning !== undefined) saveSettings(settingsFile(), { keepDaemonRunning: change.keepRunning });
  if (change.autostart !== undefined) {
    await tenon(await prepareDaemon(), "service", change.autostart ? "install" : "uninstall", "--next-login");
  }
  return backgroundState();
}

/** 用户点按钮时才创建链接，已有同名文件时不覆盖。 */
export async function installTool(): Promise<BackgroundState | null> {
  if (windows) return null;
  await prepareDaemon();
  const link = toolLink();
  if (!toolInstalled()) {
    if (lstatSync(link, { throwIfNoEntry: false })) throw new Error(t("main.toolExists", { path: link }));
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(toolTarget(), link);
  }
  return backgroundState();
}
