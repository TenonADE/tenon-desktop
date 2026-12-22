// 本机 daemon 的启动、更换和停止。
//
// 安装包里的 daemon 用 Electron 自带的 Node 运行。运行前先把 Electron 和 daemon 复制到
// TENON_HOME/runtime/<版本>，daemon、登录项和命令行工具都从那里运行，App 被移动、替换、
// 推出安装盘或被系统放到随机路径时都不受影响。开发时直接用 desktop 仓库旁边的 daemon 构建产物。
import { spawn } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { app, dialog } from "electron";
import type { BackgroundChange, BackgroundState } from "../shared/bridge";
import type { MessageKey } from "../shared/i18n";
import { t } from "./language";
import { readSettings, saveSettings } from "./settings";

const COMMAND_TIMEOUT_MS = 20_000;

export function tenonHome(): string {
  return process.env.TENON_HOME ?? join(homedir(), ".tenon");
}

interface Cli { command: string; entry: string; env: NodeJS.ProcessEnv }
interface Status { running: boolean; version?: string; busy?: boolean }

function run(command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: app.isPackaged ? homedir() : undefined, env, stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-2000); });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(t("main.daemonTimeout", { entry: args.join(" ") })));
    }, timeout);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new Error(t("main.daemonSpawn", { entry: command, error: error.message })));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

/** 按版本复制一份运行时，已有同版本时直接使用。`current` 始终指向最近一次使用的版本。 */
export async function installRuntime(contents: string, root: string, version: string): Promise<string> {
  const target = join(root, version);
  if (!lstatSync(target, { throwIfNoEntry: false })) {
    const temporary = `${target}.tmp`;
    rmSync(temporary, { recursive: true, force: true });
    mkdirSync(join(temporary, "Contents/Resources"), { recursive: true });
    const copy = async (from: string[], to: string) => {
      const { code, stderr } = await run("/bin/cp", ["-RX", ...from.map((name) => join(contents, name)), join(temporary, to)], process.env, 60_000);
      if (code !== 0) throw new Error(stderr.trim());
    };
    await copy(["Info.plist", "MacOS", "Frameworks"], "Contents");
    await copy(["Resources/daemon"], "Contents/Resources");
    renameSync(temporary, target);
  }
  const link = join(root, "current.tmp");
  rmSync(link, { force: true });
  symlinkSync(version, link);
  renameSync(link, join(root, "current"));
  return join(target, "Contents");
}

function pruneRuntimes(root: string, version: string): void {
  for (const name of readdirSync(root)) {
    if (name !== version && name !== "current") rmSync(join(root, name), { recursive: true, force: true });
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

/** 会打断正在进行的任务时先问用户，默认按钮不打断。 */
async function confirmInterrupt(message: MessageKey, detail: MessageKey, cancel: MessageKey, proceed: MessageKey): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "question", message: t(message), detail: t(detail), buttons: [t(cancel), t(proceed)], defaultId: 0, cancelId: 0,
  });
  return response === 1;
}

/** 每次打开 App 准备一次：复制运行时，版本不一致时换掉旧 daemon，并让登录项指向当前运行时。 */
async function prepareCli(): Promise<Cli> {
  if (!app.isPackaged) return developmentCli();
  const { version } = JSON.parse(readFileSync(join(process.resourcesPath, "daemon/package.json"), "utf8")) as { version: string };
  const root = join(tenonHome(), "runtime");
  mkdirSync(tenonHome(), { recursive: true, mode: 0o700 });
  const contents = await installRuntime(dirname(process.resourcesPath), root, version);
  const cli: Cli = {
    command: join(contents, "MacOS", basename(process.execPath)),
    entry: join(contents, "Resources/daemon/dist/cli.js"),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  };
  const status = await tenon(cli, "daemon", "status") as Status;
  const outdated = status.running && status.version !== version;
  const replace = outdated && (!status.busy || await confirmInterrupt("main.replaceTitle", "main.replaceDetail", "main.replaceLater", "main.replaceNow"));
  if (replace) await tenon(cli, "daemon", "stop", "--force");
  if (await autostart(cli)) await tenon(cli, "service", "install", "--next-login");
  if (!outdated || replace) pruneRuntimes(root, version);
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

let starting: Promise<unknown> | undefined;

/**
 * `daemon start --detach`：daemon 就绪后命令才退出。多次调用共用同一次启动。
 * 从访达打开的安装版没有终端里的环境变量，由 daemon 自己从登录 shell 读取。
 */
export function startDaemon(): Promise<unknown> {
  starting ??= prepareDaemon().then((cli) => tenon(cli, "daemon", "start", "--detach", ...(app.isPackaged ? ["--shell-env"] : []))).finally(() => {
    starting = undefined;
  });
  return starting;
}

const settingsFile = () => join(app.getPath("userData"), "settings.json");
const keepRunning = () => readSettings(settingsFile()).keepDaemonRunning !== false;

export const stopsOnQuit = () => app.isPackaged && !keepRunning() && prepared !== undefined;

/** 关掉“退出后保持运行”时停止 daemon，有任务在跑先问用户。返回 false 表示不退出。 */
export async function stopOnQuit(): Promise<boolean> {
  const cli = await prepareDaemon();
  // 查不到状态时按有任务处理。
  const { busy } = await (tenon(cli, "daemon", "status") as Promise<Status>).catch(() => ({ busy: true }));
  if (busy && !await confirmInterrupt("main.quitTitle", "main.quitDetail", "main.quitCancel", "main.quitNow")) return false;
  // 由独立进程停止，不拖住 App 退出。
  spawn(cli.command, [cli.entry, "daemon", "stop", "--force"], { cwd: homedir(), env: cli.env, detached: true, stdio: "ignore" }).unref();
  return true;
}

const autostart = async (cli: Cli) => (await tenon(cli, "service", "status") as { installed: boolean }).installed;

const toolLink = () => join(homedir(), ".local/bin/tenon");
const toolTarget = () => join(tenonHome(), "runtime/current/Contents/Resources/daemon/bin/tenon");

function toolInstalled(): boolean {
  const link = toolLink();
  return !!lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(link) === toolTarget();
}

/** 开发时返回 null，设置页不显示这一段。 */
export async function backgroundState(): Promise<BackgroundState | null> {
  if (!app.isPackaged) return null;
  return {
    keepRunning: keepRunning(),
    autostart: await autostart(await prepareDaemon()),
    tool: { installed: toolInstalled(), path: toolLink() },
  };
}

export async function changeBackground(change: BackgroundChange): Promise<BackgroundState | null> {
  if (change.keepRunning !== undefined) saveSettings(settingsFile(), { keepDaemonRunning: change.keepRunning });
  if (change.autostart !== undefined) {
    await tenon(await prepareDaemon(), "service", change.autostart ? "install" : "uninstall", "--next-login");
  }
  return backgroundState();
}

/** 用户点按钮时才创建链接，已有同名文件时不覆盖。 */
export async function installTool(): Promise<BackgroundState | null> {
  await prepareDaemon();
  const link = toolLink();
  if (!toolInstalled()) {
    if (lstatSync(link, { throwIfNoEntry: false })) throw new Error(t("main.toolExists", { path: link }));
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(toolTarget(), link);
  }
  return backgroundState();
}
