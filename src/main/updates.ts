import { execFile } from "node:child_process";
import { constants, readFileSync } from "node:fs";
import { access, lstat, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { app, dialog } from "electron";
import replaceScript from "../../scripts/replace-app.sh?raw";
import daemonScript from "../../scripts/update-daemon.mjs?raw";
import type { UpdateRequest, UpdateState } from "../shared/bridge";
import { channels, newerThan, type UpdateChannel } from "../shared/version";
import type { Logs } from "./logging";
import type { HostDirectory } from "./hosts";
import { t } from "./language";
import { prepareAppUpdate } from "./local-daemon";
import { latest, stageApp, type Release } from "./release";
import { readSettings, saveSettings } from "./settings";

const version = () => app.isPackaged
  ? JSON.parse(readFileSync(join(process.resourcesPath, "daemon/package.json"), "utf8")).version as string
  : app.getVersion();
const exec = promisify(execFile);
const installedApp = "/Applications/Tenon.app";
export const isInstalled = () => app.isPackaged && process.execPath === join(installedApp, "Contents/MacOS/Tenon");
let release: Release | undefined;
let updating = false;

// Electron 的 fs 把 app.asar 当成目录，删不掉含 App 的目录。
const remove = (dir: string) => exec("/bin/rm", ["-rf", dir]);

// 每个更新目录对应一个 launchd 任务，标签取目录名末尾的随机串，与 replace-app.sh 一致。
const jobDomain = `gui/${process.getuid!()}`;
const jobLabel = (dir: string) => `ade.tenon.desktop.update.${dir.slice(-6)}`;
const jobPlist = (dir: string, args: string[]) => `<plist version="1.0"><dict>
  <key>Label</key><string>${jobLabel(dir)}</string>
  <key>ProgramArguments</key><array>${args.map((arg) => `<string>${arg}</string>`).join("")}</array>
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
    await stageApp(next, dir, progress, idleMs);
    const script = join(dir, "replace.sh");
    await writeFile(script, replaceScript);
    const plist = join(dir, "job.plist");
    await writeFile(plist, jobPlist(dir, ["/bin/bash", script, String(process.pid), installed]));
    await stop();
    // 子进程可能在 App 退出后被 macOS 一起结束，所以交给 launchd。
    await exec("/bin/launchctl", ["bootstrap", jobDomain, plist]);
    handedOff = true;
    return true;
  } finally {
    if (!handedOff) await remove(dir);
  }
}

const stageFiles = ["app.zip", "Tenon.app", "replace.sh", "job.plist", "ready", "previous", "failed", "previous.app", "failed.app"];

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
    const job = `${jobDomain}/${jobLabel(dir)}`;
    const { stdout } = await exec("/bin/launchctl", ["print", job]).catch(() => ({ stdout: "" }));
    if (stdout && !/\bstate = not running\b/.test(stdout)) continue;
    await remove(dir);
    if (stdout) await exec("/bin/launchctl", ["bootout", job]);
  }
}

const states = ["none", "running", "busy", "success", "restored", "checksum", "invalid", "failed"] as const;
type Outcome = { state: typeof states[number]; version?: string };

// 从首次安装的包装脚本读取绝对路径。脚本后的一行由 Node 直接读，地址不参与 shell 展开。
const bootstrap = `set -eu
umask 077
node=$(sed -n 's/^exec "\\([^"]*\\)".*/\\1/p' "\${TENON_HOME:-$HOME/.tenon}/bin/tenon")
test -x "$node"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/update.mjs" <<'TENON_SCRIPT'
${daemonScript}
TENON_SCRIPT
"$node" "$tmp/update.mjs" ssh; exit
`;

export function ssh(target: string, request: object, command = "/usr/bin/ssh"): Promise<Outcome> {
  if (!/^(?:[\w.][\w.-]*@)?[\w][\w.-]*$/.test(target)) throw new Error(t("update.target"));
  return new Promise((resolve, reject) => {
    const child = execFile(command, [
      "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oConnectTimeout=15", "--", target, "/bin/bash -s",
    ], { timeout: 360000 }, (error, stdout) => {
      try {
        if (error) throw error;
        const outcome = JSON.parse(stdout) as Outcome;
        if (!states.includes(outcome.state)) throw new Error();
        resolve(outcome);
      } catch { reject(new Error(t("update.ssh"))); }
    });
    child.stdin!.on("error", () => reject(new Error(t("update.ssh")))).end(bootstrap + JSON.stringify(request) + "\n");
  });
}

async function remote(target: string, deviceId: string, next?: Release) {
  if (!next) return ssh(target, { deviceId, status: true });
  const request = { deviceId, ...next.daemon };
  const send = (force: boolean) => ssh(target, { ...request, force });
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
  // 请求和返回的文案都可能含 SSH 目标，只记固定的动作和结果。
  const record = (result: string, code?: string) => {
    const action = request.action;
    if (["check", "app", "save", "status", "daemon"].includes(action)) {
      logs.dailyEvent("Update", { action, result, code, durationMs: Math.round(performance.now() - started) });
    }
  };
  if (updating) {
    record("busy");
    return { ...state(), error: t("update.running") };
  }
  updating = true;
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
      if (!isInstalled()) throw new Error(t("update.location"));
      if (await replace(release, installedApp, progress)) {
        record("restarting");
        logs.dailyEvent("Desktop stopped");
        await logs.close();
        // 更新是重启，保留空闲 daemon，交给新 App 的 prepareDaemon 切换。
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
        if (request.action === "daemon" && (!release || release.version !== request.version)) throw new Error(t("update.invalid"));
        const result = await remote(target, deviceId, request.action === "daemon" ? release : undefined);
        record(result.state);
        return { ...state(), message: target + " · " + t(`update.${result.state}`) + (result.version ? " · " + result.version : "") };
      }
    }
    return state();
  } catch (error) {
    const message = (error as Error).message;
    const codes = ["target", "ssh", "location", "download", "signature", "stalled", "checksum", "invalid"] as const;
    record("failed", codes.find(code => t(`update.${code}`) === message) ?? "unknown");
    return { ...state(), error: message };
  } finally {
    updating = false;
  }
}
