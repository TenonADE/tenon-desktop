// WSL2 只在用户选择发行版后运行。连接保存在当前 App 进程中，不写配对、授权、监听或中继设置。
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import installScript from "../../scripts/wsl-install.sh?raw";
import type { HostInfo } from "../shared/bridge";
import { t } from "./language";

const exe = join(process.env.SystemRoot ?? "C:\\Windows", "System32/wsl.exe");
const exec = promisify(execFile);
const active = new Map<string, { distro: string; device: string; digest: string }>();
const label = (distro: string) => "WSL · " + distro;
const args = (distro: string) => ["--distribution", distro, "--cd", "~", "--exec"];
const launch = (distro: string, digest: string, ...params: string[]) =>
  [...args(distro), "/bin/sh", "-c", installScript.replaceAll("\r\n", "\n"), "tenon", digest, ...params];

/** wsl.exe 的列表通常是 UTF-16LE，状态列随 Windows 语言变化。 */
export function distributions(output: Buffer): string[] {
  const lines = output.toString(output.includes(0) ? "utf16le" : "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
  return lines.flatMap(line => {
    const name = line.trim().replace(/^\*\s*/, "").match(/^(.+?)\s{2,}.+?\s+2$/)?.[1]?.trim();
    return name && /^[\p{L}\p{N}_][\p{L}\p{N}_. -]*$/u.test(name) && !/^docker-desktop(?:-data)?$/i.test(name) ? [name] : [];
  });
}

export async function listWsl() {
  if (process.platform !== "win32") return [];
  const result = await exec(exe, ["--list", "--verbose"], { encoding: "buffer", windowsHide: true, timeout: 10_000 })
    .catch(() => undefined);
  return result ? distributions(result.stdout) : [];
}

export const wslHosts = (): HostInfo[] => Array.from(active, ([id, { distro }]) => ({ id, name: label(distro) }));
export const removeWsl = (id: string) => active.delete(id);

function checkIdentity(distro: string, device: string) {
  for (const entry of active.values()) {
    if (entry.device === device && entry.distro !== distro) throw new Error(t("wsl.clone"));
  }
}

export function registerWsl(distro: string, device: string, digest: string): HostInfo {
  // 导出的发行版也带有 device-id 和全部对话 ID。禁止同时接入同一份数据的两个副本。
  checkIdentity(distro, device);
  const id = "wsl:" + createHash("sha256").update(distro).update("\0").update(device).digest("hex");
  active.set(id, { distro, device, digest });
  return { id, name: label(distro) };
}

export async function connectWsl(distro: string) {
  if (!(await listWsl()).includes(distro)) throw new Error(t("wsl.unavailable"));
  if (active.size) {
    // 在启动克隆中的后台前拒绝冲突。登记时再检查一次，覆盖并发选择。
    const { stdout } = await exec(exe, [...args(distro), "/bin/sh", "-c",
      'file="$HOME/.tenon-wsl/device-id"; if test -f "$file"; then cat "$file"; fi'],
      { windowsHide: true, timeout: 15_000 });
    checkIdentity(distro, stdout.trim());
  }
  const bundle = join(process.resourcesPath, "tenon-wsl-x64.tgz");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(bundle)) hash.update(chunk);
  const digest = hash.digest("hex");
  const prepare = async (install: boolean) => {
    const run = exec(exe, launch(distro, digest, install ? "install" : "prepare"),
      { windowsHide: true, timeout: 120_000 });
    if (install) await Promise.all([run, pipeline(createReadStream(bundle), run.child.stdin!)]);
    else run.child.stdin!.end();
    return (await run).stdout.trim();
  };
  const result = await prepare(false).catch(error => {
    if (error.code === 42) return prepare(true);
    throw error;
  }).catch(error => {
    if (error.code === 44) throw new Error(t("wsl.node"));
    if (error.code === 43) throw new Error(t("wsl.busy"));
    throw new Error(t("wsl.failed"));
  });
  const parsed = /^([0-9a-f-]{36})(?: ([0-9a-f]{64}))?$/.exec(result);
  if (!parsed) throw new Error(t("wsl.failed"));
  const host = registerWsl(distro, parsed[1]!, parsed[2] ?? digest);
  return { host, ...(parsed[2] && { warning: t("wsl.restored") }) };
}

function selected(id: string) {
  const entry = active.get(id);
  if (!entry) throw new Error(t("wsl.unavailable"));
  return entry;
}

export async function openWsl(id: string) {
  const { distro, device, digest } = selected(id);
  const child = spawn(exe, launch(distro, digest, "connect", device),
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  await once(child, "spawn");
  const stream = Duplex.from({ readable: child.stdout, writable: child.stdin });
  stream.once("close", () => child.kill());
  child.once("close", () => stream.destroy());
  return stream;
}

/** 打开独立的交互终端。发行版只能来自已连接名单，命令和参数都不接受页面传入的文本。 */
export async function wslAgent(id: string, harness: unknown, action: unknown) {
  const { distro } = selected(id);
  if ((harness !== "codex" && harness !== "claude") || (action !== "install" && action !== "login")) throw new Error("Invalid WSL agent action");
  const command = action === "login" ? (harness === "codex" ? "codex login" : "claude auth login")
    : harness === "codex" ? "curl -fsSL https://chatgpt.com/codex/install.sh | sh" : "curl -fsSL https://claude.ai/install.sh | bash";
  const params = '--distribution "' + distro + '" --cd ~ --exec /bin/bash -ilc "set -o pipefail; export PATH=$HOME/.local/bin:$PATH; ' +
    command + '; read -rp Enter"';
  await exec(join(process.env.SystemRoot!, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", "Start-Process -FilePath $env:TENON_WSL -ArgumentList $env:TENON_WSL_ARGS"],
    { windowsHide: true, env: { ...process.env, TENON_WSL: exe, TENON_WSL_ARGS: params } });
}
