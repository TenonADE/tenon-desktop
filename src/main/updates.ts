import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, existsSync, readFileSync, writeFileSync } from "node:fs";
import { access, lstat, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { app, dialog, type BrowserWindow } from "electron";
import replaceScript from "../../scripts/replace-app.sh?raw";
import daemonScript from "../../scripts/update-daemon.mjs?raw";
import type { UpdateOutcome, UpdateRequest, UpdateState } from "../shared/bridge";
import { channels, newerThan, type UpdateChannel } from "../shared/version";
import { closeLinks } from "./daemon-link";
import type { Logs } from "./logging";
import type { HostDirectory } from "./hosts";
import { t } from "./language";
import { prepareAppUpdate, prepareDaemon, requireUpdatedDaemon, tenonHome } from "./local-daemon";
import { downloadApp, latest, stageApp, type Release } from "./release";
import { readSettings, saveSettings } from "./settings";

const version = () => app.isPackaged
  ? JSON.parse(readFileSync(join(process.resourcesPath, "daemon/package.json"), "utf8")).version as string
  : app.getVersion();
const exec = promisify(execFile);
const installedApp = "/Applications/Tenon.app";
const windows = process.platform === "win32";
export const isInstalled = () => process.platform === "darwin" && app.isPackaged && process.execPath === join(installedApp, "Contents/MacOS/Tenon");
let release: Release | undefined;
let updating = false;

/** 只给相邻的本次换包目录写就绪信号。Windows 还要核对新进程实际加载的版本。 */
export async function reportReady() {
  const stage = process.env.TENON_UPDATE_DIR;
  if (!stage || !app.isPackaged) return false;
  delete process.env.TENON_UPDATE_DIR;
  if (windows) {
    if (dirname(stage) !== dirname(dirname(process.execPath)) || !/^\.tenon-win-[a-zA-Z0-9]{6}$/.test(basename(stage)) ||
        !existsSync(join(stage, "go")) || version().split("+")[0] !== app.getVersion()) return false;
    await requireUpdatedDaemon(version());
  } else if (!/^\/Applications\/\.tenon-[a-zA-Z0-9]{6}$/.test(stage)) return false;
  writeFileSync(join(stage, "ready"), windows ? version() : "", { flag: "wx" });
  return true;
}

// 自定义安装目录可能包含用户主目录或 Tenon 的数据，不能将它作为程序目录整体换掉。
export function containsUserData(installed: string, locations: string[]) {
  return locations.some(location => {
    const path = relative(installed, location);
    return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
  });
}

async function replaceWindows(next: Release, progress: (percent: number) => void) {
  const installed = dirname(process.execPath);
  if (!app.isPackaged || !next.windowsRuntime || !existsSync(join(installed, "Uninstall Tenon.exe")) ||
      containsUserData(installed, [homedir(), tenonHome(), app.getPath("userData")])) {
    throw new Error(t("update.windowsLocation"));
  }
  const stop = await prepareAppUpdate();
  if (!stop) return;
  const root = dirname(installed);
  const stage = await mkdtemp(join(root, ".tenon-win-")).catch(() => { throw new Error(t("update.windowsLocation")); });
  let handedOff = false;
  try {
    await downloadApp(next.app, join(stage, "installer.exe"), progress);
    const updater = join(dirname((await prepareDaemon()).entry), "windows-update.exe");
    const helper = spawn(updater, [String(process.pid), stage, next.windowsRuntime, next.app.sha256], {
      cwd: root, detached: true, windowsHide: true, stdio: "ignore",
    });
    let failed = false;
    helper.once("error", () => { failed = true; });
    helper.unref();
    const deadline = Date.now() + 30_000;
    while (!existsSync(join(stage, "armed"))) {
      if (failed || helper.exitCode !== null || Date.now() > deadline) {
        if (helper.exitCode === 8) throw new Error(t("update.windowsFiles"));
        throw new Error(t("update.windowsLocation") + (helper.exitCode !== null ? " (" + helper.exitCode + ")" : ""));
      }
      await delay(100);
    }
    await stop();
    await writeFile(join(stage, "go"), "", { flag: "wx" });
    handedOff = true;
    return true;
  } finally {
    if (!handedOff) await rm(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Electron 的 fs 把 app.asar 当成目录，删不掉含 App 的目录。
const remove = (dir: string) => exec("/bin/rm", ["-rf", dir]);

// 每个更新目录对应一个 launchd 任务，标签取目录名末尾的随机串，与 replace-app.sh 一致。
const jobDomain = () => `gui/${process.getuid!()}`;
const jobLabel = (dir: string) => `ade.tenon.desktop.update.${dir.slice(-6)}`;
const plistString = (value: string) =>
  `<string>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</string>`;
const jobPlist = (dir: string, args: string[]) => `<plist version="1.0"><dict>
  <key>Label</key><string>${jobLabel(dir)}</string>
  <key>ProgramArguments</key><array>${args.map(plistString).join("")}</array>
  <key>RunAtLoad</key><true/>
</dict></plist>
`;

export async function replace(next: Release, installed: string, progress: (percent: number) => void, idleMs?: number) {
  let dir: string;
  try {
    await access(installed, constants.W_OK);
    dir = await mkdtemp(join(dirname(installed), ".tenon-"));
  } catch { throw new Error(t("update.location")); }
  let handedOff = false;
  try {
    const stop = await prepareAppUpdate();
    if (!stop) return;
    await stageApp(next, dir, progress, idleMs, installed);
    const script = join(dir, "replace.sh");
    await writeFile(script, replaceScript);
    const plist = join(dir, "job.plist");
    await writeFile(plist, jobPlist(dir, ["/bin/bash", script, String(process.pid), installed, t("update.exitTimeout")]));
    await stop();
    // 子进程可能在 App 退出后被 macOS 一起结束，所以交给 launchd。
    await exec("/bin/launchctl", ["bootstrap", jobDomain(), plist]);
    handedOff = true;
    return true;
  } finally {
    if (!handedOff) await remove(dir);
  }
}

/** 更新后重新打开时用。本机更新会激活 App，窗口直接到前台。远程更新不激活，等用户切到 Tenon 再显示，不盖住正在看的窗口。 */
export function showWhenActive(window: BrowserWindow) {
  if (app.isActive()) window.show();
  else app.once("did-become-active", () => window.show());
}

const stageFiles = ["app.zip", "incremental", "Tenon.app", "replace.sh", "job.plist", "ready", "previous", "failed", "previous.app", "failed.app"];

/** 清理上次中断留下的更新目录。名称、所有者或内容对不上的不动，替换任务还在运行的也不动。 */
export async function cleanStages(installed = installedApp) {
  // 0.2.0-alpha.2 及更早的版本不用 launchd，由它们启动时靠这个变量认出正在进行的更新。
  const active = process.env.TENON_UPDATE_DIR;
  const root = dirname(installed);
  for (const name of await readdir(root)) {
    const dir = join(root, name);
    if (!/^\.tenon-[a-zA-Z0-9]{6}$/.test(name) || dir === active) continue;
    const info = await lstat(dir);
    if (!info.isDirectory() || info.uid !== process.getuid!()) continue;
    if (!(await readdir(dir)).every((file) => stageFiles.includes(file))) continue;
    const job = `${jobDomain()}/${jobLabel(dir)}`;
    const { stdout } = await exec("/bin/launchctl", ["print", job]).catch(() => ({ stdout: "" }));
    if (stdout && !/\bstate = not running\b/.test(stdout)) continue;
    await remove(dir);
    if (stdout) await exec("/bin/launchctl", ["bootout", job]);
  }
}

/** running、none 来自对方的记录，disconnected 表示更新开始后 SSH 断了，都不是最终结果。 */
type Reply = Omit<UpdateOutcome, "state"> & { state: UpdateOutcome["state"] | "running" | "none" | "disconnected"; id?: string };
const isFinal = (reply: Reply): reply is UpdateOutcome => !["running", "none", "disconnected"].includes(reply.state);

// 完整 App 的运行时在 Contents 里，独立服务才有 bin/tenon。从包装脚本读取 Node 的绝对路径，
// 脚本后的一行由 Node 直接读，地址不参与 shell 展开。
const startMark = "TENON_STARTED";
const bootstrap = `set -eu
umask 077
home="\${TENON_HOME:-$HOME/.tenon}"
if test -d "$home/runtime/current/Contents"; then echo '{"state":"app"}'; exit; fi
if ! test -f "$home/bin/tenon"; then echo '{"state":"missing"}'; exit; fi
node=$(sed -n 's/^exec "\\([^"]*\\)".*/\\1/p' "$home/bin/tenon")
test -x "$node"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/update.mjs" <<'TENON_SCRIPT'
${daemonScript}
TENON_SCRIPT
echo ${startMark}
"$node" "$tmp/update.mjs" ssh; exit
`;

/** ssh 自身失败时退出码是 255，再按 OpenSSH 的固定英文报错归类。认不出的不猜。 */
function sshFailure(code: unknown, stdout: string, stderr: string): Reply["state"] {
  if (code !== 255) return "unknown";
  if (stdout.includes(startMark)) return "disconnected";
  if (stderr.includes("REMOTE HOST IDENTIFICATION HAS CHANGED")) return "hostChanged";
  if (stderr.includes("Host key verification failed")) return "hostKey";
  if (/Permission denied \(|Too many authentication failures/.test(stderr)) return "login";
  if (/^ssh: (connect to host|Could not resolve hostname) |timed out during banner exchange/m.test(stderr)) return "unreachable";
  return "unknown";
}

export function ssh(target: string, request: object, command = "/usr/bin/ssh"): Promise<Reply> {
  if (!/^(?:[\w.][\w.-]*@)?[\w][\w.-]*$/.test(target)) throw new Error(t("update.target"));
  return new Promise((resolve) => {
    const child = execFile(command, [
      "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oConnectTimeout=15", "-oServerAliveInterval=15", "--", target, "/bin/bash -s",
    ], { timeout: 360000 }, (error, stdout, stderr) => {
      if (error) return resolve({ state: sshFailure(error.code, stdout, stderr) });
      try {
        // 对方的登录脚本可能先输出别的内容，结果总在最后一行。
        resolve(JSON.parse(stdout.trim().split("\n").at(-1)!) as Reply);
      } catch { resolve({ state: "unknown" }); }
    });
    // 连接失败时写不进去，原因以退出码和报错为准。
    child.stdin!.on("error", () => {}).end(bootstrap + JSON.stringify(request) + "\n");
  });
}

/** 更新在对方独立运行，SSH 断开后重连，直到读到同一次更新的最终结果。 */
export async function updateDaemon(target: string, request: Release["daemon"] & { deviceId: string; force?: boolean; linuxDaemon?: Release["linuxDaemon"] }, command?: string, waitMs = 5000): Promise<UpdateOutcome> {
  let id: string | undefined = randomUUID();
  let reply = await ssh(target, { ...request, id }, command);
  // 已有另一次更新在进行时，等它的结果。
  if (reply.state === "running") id = reply.id;
  const deadline = Date.now() + 300_000;
  while (!isFinal(reply)) {
    if (Date.now() > deadline) return { state: "unconfirmed" };
    await delay(waitMs);
    reply = await ssh(target, { deviceId: request.deviceId, status: true }, command);
    if (["unreachable", "disconnected", "unknown"].includes(reply.state)) reply = { state: "disconnected" };
    else if (reply.id !== id) return { state: "unconfirmed" };
  }
  return reply;
}

async function remote(target: string, deviceId: string, next: Release): Promise<UpdateOutcome> {
  const send = (force: boolean) => updateDaemon(target, { deviceId, ...next.daemon, linuxDaemon: next.linuxDaemon, force });
  const outcome = await send(false);
  if (outcome.state !== "busy") return outcome;
  const { response } = await dialog.showMessageBox({
    type: "question", message: t("update.busy"), detail: target + "\n" + t("update.interrupt"),
    buttons: [t("main.replaceLater"), t("main.replaceNow")], defaultId: 0, cancelId: 0,
  });
  return response === 1 ? send(true) : outcome;
}

export async function updates(request: UpdateRequest, hosts: () => HostDirectory, logs: Logs, progress: (percent: number) => void): Promise<UpdateState> {
  const file = join(app.getPath("userData"), "settings.json");
  const settings = readSettings(file);
  const saved = settings.updateChannel as UpdateChannel;
  let channel: UpdateChannel = channels.includes(saved) ? saved : "stable";
  const targets = (settings.sshTargets ?? {}) as Record<string, string>;
  const current = version();
  const state = (): UpdateState => ({
    current, channel, targets, latest: release?.version, newer: !!release && newerThan(release.version, current),
  });
  if (request.action === "get") return state();
  const started = performance.now();
  // 请求和返回的文案都可能含 SSH 地址，只记固定的动作和结果。
  const record = (result: string, code?: string) => {
    const action = request.action;
    if (["check", "app", "save", "daemon"].includes(action)) {
      logs.dailyEvent("Update", { action, result, code, durationMs: Math.round(performance.now() - started) });
    }
  };
  // 其他电脑各更新各的，不占用这台电脑的更新。
  const local = request.action !== "daemon" && request.action !== "save";
  if (local && updating) {
    record("busy");
    return { ...state(), error: t("update.running") };
  }
  if (local) updating = true;
  try {
    if (request.action === "channel") {
      if (!channels.includes(request.channel)) throw new Error(t("update.invalid"));
      saveSettings(file, { updateChannel: request.channel });
      channel = request.channel;
      release = undefined;
    } else if (request.action === "check") {
      release = undefined;
      release = await latest(channel);
      record(state().newer ? "available" : "current");
      if (!release) return { ...state(), message: t("update.empty") };
    } else if (request.action === "app") {
      if (!release || release.version !== request.version || !state().newer) throw new Error(t("update.invalid"));
      if (!windows && !isInstalled()) throw new Error(t("update.location"));
      if (await (windows ? replaceWindows(release, progress) : replace(release, installedApp, progress))) {
        record("restarting");
        logs.dailyEvent("Desktop stopped");
        await logs.close();
        // app.exit() 跳过 before-quit。先取消本端拨号和连接，空闲 daemon 留给新版切换。
        closeLinks(t("main.appQuit"));
        app.exit();
      } else record("cancelled");
    } else {
      const { id, target } = request;
      const deviceId = hosts().deviceId(id);
      if (request.action === "save") {
        targets[id] = target;
        saveSettings(file, { sshTargets: targets });
        record("saved");
      } else {
        if (!release || release.version !== request.version) throw new Error(t("update.invalid"));
        const outcome = await remote(target, deviceId, release);
        record(outcome.state);
        return { ...state(), outcome };
      }
    }
    return state();
  } catch (error) {
    const message = (error as Error).message;
    const codes = ["target", "location", "windowsLocation", "windowsFiles", "download", "signature", "stalled", "checksum", "invalid"] as const;
    record("failed", codes.find(code => t(`update.${code}`) === message) ?? "unknown");
    return { ...state(), error: message };
  } finally {
    if (local) updating = false;
  }
}
