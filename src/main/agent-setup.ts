// 安装和登录 Agent。命令固定写在这里，渲染层只传 Agent 和安装方式。
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify, stripVTControlCharacters } from "node:util";
import type { AgentSetup, InstallMethod, InstallResult } from "../shared/bridge";
import { languageState, t } from "./language";

interface Agent {
  guide: string;
  login: string;
  /** 只用官方提供的安装方式，推荐的在前。 */
  commands: Partial<Record<InstallMethod, string>>;
}

const agents: Record<string, Agent> = {
  codex: {
    guide: "https://developers.openai.com/codex/cli/",
    login: "codex login",
    commands: {
      script: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
      brew: "brew install --cask codex",
      npm: "npm install -g @openai/codex",
    },
  },
  claude: {
    guide: "https://code.claude.com/docs/{lang}/quickstart",
    login: "claude auth login",
    commands: {
      script: "curl -fsSL https://claude.ai/install.sh | bash",
      brew: "brew install --cask claude-code",
      // npm 12 起默认跳过安装脚本，不放行就装不上程序本体。
      npm: "npm install -g @anthropic-ai/claude-code@latest --allow-scripts=@anthropic-ai/claude-code",
    },
  },
  agy: {
    guide: "https://antigravity.google/docs/cli/install",
    login: "agy login",
    commands: { script: "curl -fsSL https://antigravity.google/cli/install.sh | bash" },
  },
  // Cursor 和 Grok 用各自的脚本。官网现在给的合并版（x.ai/cli/unified）还没和 Tenon 验证过，装 Cursor 时还会换掉已有的 grok。
  cursor: {
    guide: "https://cursor.com/cli",
    login: "cursor-agent login",
    commands: { script: "curl -fsSL https://cursor.com/install | bash" },
  },
  grok: {
    guide: "https://docs.x.ai/build/overview",
    login: "grok login",
    commands: { script: "curl -fsSL https://x.ai/cli/install.sh | bash" },
  },
  pi: {
    guide: "https://pi.dev/docs/latest/quickstart",
    login: "pi",
    commands: {
      script: "curl -fsSL https://pi.dev/install.sh | sh",
      npm: "npm install -g --ignore-scripts @earendil-works/pi-coding-agent",
    },
  },
};

const windows = process.platform === "win32";
const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const powershell = join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");

// 与 daemon 共用 Windows 二进制定位，避免登录时由 cmd.exe 选中另外一份同名 shim。
async function windowsPrograms() {
  const entry = process.versions.electron && !process.defaultApp
    ? pathToFileURL(join(process.resourcesPath, "daemon/dist/runtime/stdio.js"))
    : new URL("../../../daemon/dist/runtime/stdio.js", import.meta.url);
  return import(/* @vite-ignore */ entry.href);
}

const SHELL_TIMEOUT_MS = 10_000;
const INSTALL_TIMEOUT_MS = 20 * 60_000;
const KILL_DELAY_MS = 2000;

/** 查询系统代理，返回 PAC 格式，例如 `PROXY 127.0.0.1:7890; DIRECT`。 */
export type ResolveProxy = (url: string) => Promise<string>;

function find(harness: unknown): Agent {
  if (typeof harness !== "string" || !Object.hasOwn(agents, harness)) throw new Error("Invalid agent");
  const agent = agents[harness]!;
  if (!windows) return agent;
  // 仅使用官方提供的 Windows 命令。其他 Agent 在引导中显示官方说明。
  const commands: Agent["commands"] = {};
  if (harness === "codex" || harness === "claude") {
    commands.script = harness === "codex" ? "irm https://chatgpt.com/codex/install.ps1 | iex" : "irm https://claude.ai/install.ps1 | iex";
    commands.npm = agent.commands.npm!.replace(/^npm /, "npm.cmd ");
  }
  return { ...agent, commands };
}

/** 在独立进程组里运行，没有终端，要密码的命令会直接失败。中止时结束整个进程组。 */
async function run(file: string, args: string[], env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const child = spawn(file, args, { cwd: homedir(), env, detached: !windows, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
  const kill = (name: NodeJS.Signals) => {
    if (!child.pid) return;
    if (windows) {
      if (child.exitCode !== null || child.signalCode !== null) return;
      execFile(join(system32, "taskkill.exe"), ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, timeout: 3000 });
      return;
    }
    try { process.kill(-child.pid, name); } catch { /* 已退出 */ }
  };
  let force: NodeJS.Timeout | undefined;
  const stop = () => {
    kill("SIGTERM");
    force = setTimeout(kill, KILL_DELAY_MS, "SIGKILL");
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
      // 安装脚本可能留下占着输出的后台进程，退出后最多再等 1 秒。
      child.once("exit", (exitCode) => setTimeout(resolve, 1000, exitCode));
    });
    return { code, output };
  } finally {
    signal.removeEventListener("abort", stop);
    clearTimeout(force);
    if (signal.aborted) kill("SIGKILL");
  }
}

// 不能用字母、数字或下划线开头，否则会和变量名连在一起。
const mark = "@@TENON@@";
// shell 会话自身的变量，以及 Electron 和 Tenon 的内部变量。SUDO_ASKPASS 会让 sudo 弹窗要密码。
const skipped = /^(?:PWD|OLDPWD|SHLVL|_|SUDO_ASKPASS|ELECTRON_.*|TENON_.*)$/;

/** 从访达打开的 App 没有终端里的 PATH 和代理，每次从登录 shell 取。取不到时用现有环境加 Homebrew 的目录。 */
async function loginEnv(): Promise<NodeJS.ProcessEnv> {
  if (windows) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !skipped.test(name) && name.toUpperCase() !== "PATH"));
    return { ...env, PATH: (await windowsPrograms()).windowsPath(), NoDefaultCurrentDirectoryInExePath: "1" };
  }
  const shell = process.env.SHELL || userInfo().shell || "/bin/sh";
  const command = `printf '%s' '${mark}'; /usr/bin/env -0; printf '%s' '${mark}'`;
  const result = await run(shell, ["-ilc", command], process.env, AbortSignal.timeout(SHELL_TIMEOUT_MS)).catch(() => undefined);
  const entries = result?.output.split(mark)[1]?.split("\0").map((entry): [string, string] => {
    const at = entry.indexOf("=");
    return [entry.slice(0, at), entry.slice(at + 1)];
  }) ?? Object.entries({ ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` });
  return Object.fromEntries(entries.filter(([name]) => name && !skipped.test(name)));
}

/** 登录 shell 里没有代理变量时，把系统代理换成命令行程序认识的变量。 */
export async function proxyEnv(env: NodeJS.ProcessEnv, url: string, resolveProxy: ResolveProxy): Promise<Record<string, string>> {
  if (Object.entries(env).some(([name, value]) => value && /^(?:https?|all)_proxy$/i.test(name))) return {};
  const [type, address] = (await resolveProxy(url)).split(";")[0]!.trim().split(/\s+/);
  if (!address) return {};
  const both = (name: string, value: string) => ({ [name]: value, [name.toLowerCase()]: value });
  switch (type) {
    case "PROXY":
    case "HTTPS": {
      const proxy = `${type === "PROXY" ? "http" : "https"}://${address}`;
      return { ...both("HTTP_PROXY", proxy), ...both("HTTPS_PROXY", proxy) };
    }
    // 和浏览器一样由代理解析域名。
    case "SOCKS5": return both("ALL_PROXY", `socks5h://${address}`);
    case "SOCKS":
    case "SOCKS4": return both("ALL_PROXY", `socks4a://${address}`);
    default: return {};
  }
}

const networkErrors = new RegExp([
  // curl 的退出码：代理或域名解析失败、拒绝连接、超时、TLS、连接中断。
  String.raw`curl: \((?:5|6|7|18|28|35|52|56|60|92|97)\)`,
  // npm 和其他 Node 程序。
  "ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT",
  "UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT|CERT_HAS_EXPIRED",
  // agy 和 Grok 的脚本查询版本时不显示 curl 的报错。
  "Could not connect to the release server|failed to fetch latest version from",
].join("|"));

/** 失败时按末尾几行输出分类。进度条只留最后一次，去掉地址里的账号密码。 */
export function failure(output: string): InstallResult {
  const detail = stripVTControlCharacters(output).split("\n").map((line) => line.trimEnd().split("\r").at(-1)!).filter(Boolean).slice(-15).join("\n")
    .replace(/:\/\/[^/@\s]+@/g, "://");
  return { ok: false, reason: networkErrors.test(detail) ? "network" : "failed", detail };
}

async function install(command: string, guide: string, cancel: AbortSignal, resolveProxy: ResolveProxy): Promise<InstallResult> {
  const env = await loginEnv();
  Object.assign(env, await proxyEnv(env, guide, resolveProxy));
  if (cancel.aborted) return { ok: false, reason: "cancelled" };
  const timeout = AbortSignal.timeout(INSTALL_TIMEOUT_MS);
  // pipefail：curl 下载失败时 `| sh` 仍以 0 退出，不能当成装好了。
  const signal = AbortSignal.any([cancel, timeout]);
  const { code, output } = windows
    ? await run(powershell, ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${command}; if ($LASTEXITCODE) { exit $LASTEXITCODE }`], env, signal)
    : await run("/bin/bash", ["-o", "pipefail", "-c", command], env, signal);
  if (code === 0) return { ok: true };
  if (cancel.aborted) return { ok: false, reason: "cancelled" };
  return failure(timeout.aborted ? `${output}\n${t("main.installTimeout")}` : output);
}

const installs = new Map<string, { cancel: AbortController; result: Promise<InstallResult> }>();

export async function agentSetup(harness: unknown): Promise<AgentSetup> {
  const { commands, guide } = find(harness);
  const env = await loginEnv();
  const PATH = env.PATH ?? env.Path ?? "";
  const found = (name: string) => PATH.split(delimiter).some((directory) => {
    try {
      if (!directory) return false;
      accessSync(join(directory, windows ? name + ".cmd" : name), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  return {
    options: (Object.entries(commands) as [InstallMethod, string][])
      .map(([method, command]) => ({ method, command, available: method === "script" || found(method) })),
    guide: guide.replace("{lang}", languageState().locale === "zh" ? "zh-CN" : "en"),
  };
}

export async function installAgent(harness: unknown, method: unknown, resolveProxy: ResolveProxy): Promise<InstallResult> {
  const { commands, guide } = find(harness);
  if (typeof method !== "string" || !Object.hasOwn(commands, method)) throw new Error("Invalid install method");
  const id = harness as string;
  const running = installs.get(id);
  if (running) return running.result;
  const cancel = new AbortController();
  const result = install(commands[method as InstallMethod]!, guide, cancel.signal, resolveProxy).finally(() => installs.delete(id));
  installs.set(id, { cancel, result });
  return result;
}

/** 等进程真正结束才返回，之后可以马上重装。 */
export async function cancelInstall(harness: unknown): Promise<void> {
  find(harness);
  const running = installs.get(harness as string);
  running?.cancel.abort();
  await running?.result;
}

export const stopInstalls = () => Promise.all([...installs.keys()].map(cancelInstall));

/** 终端窗口已经带着登录 shell 的环境，只补上刚装好的程序可能在的目录（和 daemon 找 Agent 的目录一致）和系统代理。 */
export function loginScript(command: string, proxy: Record<string, string>): string {
  return [
    "#!/bin/bash",
    'rm -f -- "$0"',
    'export PATH="$PATH:$HOME/.local/bin:$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/local/bin:$HOME/.grok/bin:$HOME/.npm-global/bin:$HOME/.bun/bin"',
    ...Object.entries(proxy).map(([name, value]) => `export ${name}='${value.replaceAll("'", "'\\''")}'`),
    command,
    "",
  ].join("\n");
}

/** 用“终端”打开脚本文件，不需要自动化权限。脚本运行时先删掉自己。 */
export async function loginAgent(harness: unknown, resolveProxy: ResolveProxy, directory: string): Promise<void> {
  const { login, guide } = find(harness);
  if (windows) {
    const env = await loginEnv();
    Object.assign(env, await proxyEnv(env, guide, resolveProxy));
    const [name, ...args] = login.split(" ");
    const binary = (await windowsPrograms()).executable(name, env.PATH);
    if (!binary) throw new Error(t("setup.missing", { name: name! }));
    // 二进制的绝对路径通过环境变量传递，参数只来自上面的固定命令。
    const command = "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:TENON_LOGIN" +
      (args.length ? " -ArgumentList '" + args.join(" ") + "'" : "");
    await promisify(execFile)(powershell, ["-NoProfile", "-NonInteractive", "-Command", command], {
      cwd: homedir(), windowsHide: true, env: { ...env, TENON_LOGIN: binary },
    });
    return;
  }
  const file = join(directory, `tenon-login-${harness as string}.command`);
  writeFileSync(file, loginScript(login, await proxyEnv(await loginEnv(), guide, resolveProxy)), { mode: 0o700 });
  await promisify(execFile)("/usr/bin/open", ["-b", "com.apple.Terminal", file]);
}
