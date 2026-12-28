import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron, expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import type { ListSessionsResult, Message, SessionEvent } from "@tenonade/protocol";
import { TRANSPORT_PORT_MESSAGE } from "../src/shared/bridge";

const artifacts = resolve("e2e/artifacts");
export const entry = resolve("../daemon/dist/cli.js");
/** 用真实名称启动的 daemon 显示的电脑名。 */
export const computerName = execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8" }).trim();

export function tenon(home: string, ...args: string[]) {
  const stdout = execFileSync(process.execPath, [entry, ...args], {
    env: { ...process.env, TENON_HOME: home },
    encoding: "utf8",
    timeout: 20_000,
  });
  return JSON.parse(stdout);
}

export async function freePort() {
  const server = createServer().listen(0);
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (!address || typeof address === "string") throw new Error("Missing port");
  return address.port;
}

/** 启动只有模拟 Agent 的真实 daemon。user 是这台电脑的用户主目录，浏览文件夹从这里开始。models 给模拟 Agent 一个模型，并能用来建 Domo。 */
export async function startDaemon(home: string, user = home, builtins = false, models = false) {
  const env = { ...process.env, TENON_HOME: home, HOME: user, ...(models && { TENON_E2E_MODELS: "1" }) } as NodeJS.ProcessEnv;
  if (builtins) {
    env.TENON_E2E_BUILTINS = resolve("../daemon/dist/builtins");
    for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "PI_CODING_AGENT_DIR", "ANTIGRAVITY_HOME", "GROK_HOME", "CURSOR_CONFIG_DIR", "CURSOR_DATA_DIR"]) delete env[name];
  }
  const child = fork(resolve("e2e/lan-daemon.mjs"), [], {
    env,
  });
  try {
    await once(child, "message", { signal: AbortSignal.timeout(10_000) });
    return child;
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

/** 启动只模拟 Agent 的真实 daemon，device 是它的主机名。lead 发起交办，worker 执行。 */
export async function peerDaemon(home: string, device: string, role: "lead" | "worker", ...args: string[]) {
  const child = fork(resolve("e2e/peer-daemon.mjs"), [role, ...args], { env: { ...process.env, TENON_HOME: home, E2E_DEVICE: device } });
  try {
    await once(child, "message", { signal: AbortSignal.timeout(10_000) });
    return child;
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

export const git = (cwd: string, ...args: string[]) => execFileSync("git", [
  "-c", "user.name=E2E", "-c", "user.email=e2e@example.org", "-c", "commit.gpgSign=false", ...args,
], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

export async function stop(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, "exit");
  child.kill(signal);
  await done;
}

/** 把界面语言、浅色外观和走过引导写进 profile 的 settings.json。已有设置时保留，重启沿用上次的选择；默认中文，不受本机系统影响。 */
export function seedLanguage(profile: string, language: "zh" | "en" | "system" = "zh") {
  mkdirSync(profile, { recursive: true });
  const file = join(profile, "settings.json");
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ language, theme: { appearance: "light" }, onboarded: true }));
}

export async function shot(page: Page, name: string) {
  await page.screenshot({
    path: join(artifacts, name + ".png"), scale: "css",
    animations: "disabled", mask: [page.getByLabel("生成的配对链接"), page.getByLabel("配对二维码")], maskColor: "#dedede",
  });
}

/** 操作自定义 Select 下拉框：点开后选中当前打开弹层里的对应选项。 */
export async function chooseOption(page: Page, trigger: Locator, option: string | RegExp) {
  await trigger.click();
  await page.locator('[data-open] [role="listbox"]').getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

declare global {
  interface Window {
    received: SessionEvent[];
  }
}

// 等首屏实际连上后刷新一次，旁听渲染层收到的原始事件。这里不改帧、不代发协议请求。
export async function observe(page: Page, project = "sample") {
  await expect(page.getByRole("navigation").getByText(project)).toBeVisible();
  await page.addInitScript((tag) => {
    window.received = [];
    window.addEventListener("message", ({ data: marker, ports }) => {
      if (marker?.type !== tag) return;
      ports[0]?.addEventListener("message", ({ data }) => {
        if (typeof data !== "string") return;
        const frame: Message = JSON.parse(data);
        if (frame.type === "StreamData") window.received.push(frame.event);
      });
    });
  }, TRANSPORT_PORT_MESSAGE);
  await page.reload();
  await expect(page.getByRole("navigation").getByText(project)).toBeVisible();
}

/** 同一用例内的多个桌面端共用生命周期，各自使用独立的数据目录。 */
export async function launchDesktop(home: string, owner: string, env: Record<string, string | undefined> = {}, args: string[] = []) {
  seedLanguage(join(home, "profile"));
  const path = join(owner, "owner.sock");
  const desktop = await _electron.launch({
    args: ["--user-data-dir=" + join(home, "profile"), process.cwd(), "--background", ...args],
    env: { ...process.env, TENON_HOME: home, TENON_DAEMON_ENTRY: resolve("e2e/daemon-entry.mjs"),
      // 反馈只能发到用例自己的假服务，不碰官方地址。
      TENON_FEEDBACK_URL: process.env.TENON_FEEDBACK_URL ?? "http://127.0.0.1:1",
      TENON_E2E_OWNER: path, TENON_MOCK: "0", ...env } as Record<string, string>,
    // 深浅由应用自己的外观设置决定，不用 Playwright 的模拟值。
    colorScheme: null,
    timeout: 20_000,
  });
  // worker 异常退出后，桌面端也要退出，避免不断尝试重启 daemon。
  await desktop.evaluate(({ app }, ownerPath) => {
    const socket = process.getBuiltinModule("net").connect(ownerPath);
    socket.once("end", () => app.exit());
    socket.once("error", () => app.exit());
  }, path);
  return desktop;
}

export async function withDesktop(
  name: string,
  run: (start: () => Promise<Page>, home: string, electron: () => ElectronApplication) => Promise<void>,
  args: string[] = [],
) {
  const mock = name === "mock";
  if (!mock && !existsSync(entry)) {
    throw new Error(`找不到 ${entry}，请先构建 daemon：cd ../daemon && pnpm install && pnpm build`);
  }
  mkdirSync(artifacts, { recursive: true });
  // socket 路径不能超过 104 字节，数据目录不随检出位置变长。取真实路径，和 harness 上报的 cwd 一致。
  const home = realpathSync(mkdtempSync(join(tmpdir(), "tenon-e2e-")));
  const env = { PATH: process.env.PATH ?? "", TENON_MOCK: mock ? "1" : "0" };
  // 测试进程被中断时，即使来不及执行 finally，内核也会断开这些连接。
  const connections = new Set<Socket>();
  const owner = createServer(socket => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  let app: ElectronApplication | undefined;
  async function start() {
    await app?.close();
    app = await launchDesktop(home, home, env, args);
    return app.firstWindow();
  }
  try {
    owner.listen(join(home, "owner.sock"));
    await once(owner, "listening");
    // 本机的原生设置可能自动批准写入，审批就不会出现。只为本次真实进程指定需要审批的模式。
    const strict: Record<string, string> = {
      codex: `codex -c 'sandbox_mode="read-only"' -c 'approval_policy="on-request"'`,
      claude: "claude --permission-mode default",
    };
    if (strict[name]) {
      const bin = join(home, "bin");
      mkdirSync(bin);
      writeFileSync(join(bin, name), `#!/bin/sh
export PATH="\${PATH#*:}"
exec ${strict[name]} "$@"
`, { mode: 0o700 });
      env.PATH = bin + ":" + env.PATH;
    }
    await run(start, home, () => app!);
  } catch (error) {
    const page = app?.windows()[0];
    if (page) await shot(page, name + "-failure").catch(() => {});
    throw error;
  } finally {
    try {
      await app?.close();
    } finally {
      if (owner.listening) {
        const closed = once(owner, "close");
        owner.close();
        for (const socket of connections) socket.end();
        await closed;
      }
      rmSync(home, { recursive: true, force: true });
    }
  }
}

export function taskById(page: Page, sessionId: string) {
  return page.getByRole("navigation").locator(`[data-session-id="${sessionId}"]`);
}

export async function chooseRuntime(page: Page, name: string, account: string) {
  await page.locator("button[data-harness]").click();
  // 选项名后面跟着探测状态和 CLI 版本。
  const item = page.getByRole("menuitemradio", { name: new RegExp("^" + name + "/" + account) });
  await expect(item).toContainText("可用");
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
  await shot(page, account === "personal" ? "mock-runtimes" : name + "-runtimes");
  await item.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(page.locator(`button[data-harness="${name}"]`)).toBeVisible();
}

/** 点子菜单里的一项。先移过去：鼠标还在上一级菜单时，子菜单不接受点击。 */
export async function pickSub(page: Page, item: Locator) {
  await item.waitFor();
  const { x, y, height } = (await item.boundingBox())!;
  await page.mouse.move(x + 20, y + height / 2, { steps: 6 });
  await item.click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** 从 ⌘K 打开一个对话。Domo 派出的平时不在侧栏里。 */
export async function openFromSearch(page: Page, title: string) {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog");
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.type(title);
  await palette.getByRole("option").filter({ hasText: title }).first().click();
  await expect(palette).toHaveCount(0);
}

/** 换到状态视图，或换回按项目。 */
export async function showActivity(page: Page, on = true) {
  const button = page.getByRole("button", { name: on ? "按状态" : "按项目", exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

export const entries = (page: Page) => page.getByRole("group", { name: "主要入口" });

/** 图标栏下方的“远程连接”，打开后列出所有电脑。 */
export const remotes = (page: Page) => entries(page).getByRole("button", { name: /^远程连接 \d+\/\d+$/ });

/** 从“远程连接”的浮层打开“添加电脑”。 */
export async function openAddComputer(page: Page) {
  await remotes(page).click();
  await page.getByRole("menuitem", { name: "添加电脑", exact: true }).click();
}

/** 在“远程连接”的浮层里勾选或取消几台电脑，再关上。 */
export async function toggleComputers(page: Page, ...names: string[]) {
  await remotes(page).click();
  for (const name of names) await page.getByRole("menuitemcheckbox", { name: new RegExp("^" + name) }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** 从侧栏的加号打开新建 Domo 的弹窗。 */
export async function openNewAgent(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "新建 Domo", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "新建 Domo" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** 在弹窗里填好名字并创建，进入它的空对话。 */
export async function createAgent(page: Page, dialog: Locator, name: string) {
  await dialog.getByRole("textbox", { name: "名称" }).fill(name);
  await dialog.getByRole("button", { name: "创建", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("header")).toContainText(name);
  await expect(page.getByRole("textbox", { name: "消息" })).toBeFocused();
}

/** 在弹窗里勾选或取消负责的项目。 */
export async function pickManaged(page: Page, dialog: Locator, ...projects: string[]) {
  await dialog.getByRole("button", { name: "未选择" }).click();
  for (const name of projects) await page.getByRole("menuitemcheckbox", { name, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** 新建一个负责这些项目的 Domo。 */
export async function newAgent(page: Page, name: string, projects: string[] = []) {
  const dialog = await openNewAgent(page);
  if (projects.length) await pickManaged(page, dialog, ...projects);
  await createAgent(page, dialog, name);
}

/** 展开第一个项目里收起的任务。 */
export const showAll = (page: Page) => page.getByRole("navigation").getByRole("button", { name: /^(再显示 \d+ 个|Show \d+ more)$/ }).first().click();

/** 模拟一台其他电脑离线或恢复。 */
export async function mockOnline(page: Page, name: string, online: boolean) {
  await page.getByRole("button", { name: `${name} 的更多操作` }).click();
  await page.getByRole("menuitem", { name: online ? "恢复在线" : "模拟离线" }).click();
}

declare global {
  interface Window {
    agents: Record<string, string>;
  }
}

/** 让模拟 daemon 上能用的 Agent 都变成没安装，agents 另外指定各 Agent 的状态。改 window.agents 后，重新检测得到新状态。window.ready 设为真后恢复原样。 */
export async function withoutAssistants(page: Page, agents: Record<string, string> = {}) {
  await page.addInitScript((initial) => {
    window.agents = initial;
    const parse = JSON.parse;
    JSON.parse = (text: string, ...rest) => {
      const message = parse(text, ...rest);
      if ("ready" in window || typeof message !== "object") return message;
      for (const runtime of message?.result?.runtimes ?? [message?.runtime, message?.result]) {
        if (!runtime?.discoveryStatus) continue;
        const { discoveryStatus: status, harness } = runtime;
        runtime.discoveryStatus = window.agents[harness] ?? (["ready", "discovering"].includes(status) ? "not-installed" : status);
        if (runtime.discoveryStatus !== "failed") delete runtime.discoveryError;
        if (runtime.discoveryStatus === "ready") continue;
        runtime.models = [];
        delete runtime.defaultModelId;
        delete runtime.cliVersion;
        delete runtime.quota;
      }
      return message;
    };
  }, agents);
  await page.reload();
}

/**
 * 换掉主进程取环境变量用的登录 shell，只给出假的 curl 和 brew，没有 npm，安装不会碰到真的程序。
 * curl 记下收到的代理，等 release 之后按 curl 文件的内容运行。返回它们所在的目录。
 */
export async function fakeInstaller(app: ElectronApplication, home: string) {
  const bin = join(home, "installer");
  mkdirSync(bin);
  const script = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  script("shell", `unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy; export PATH='${bin}:/usr/bin:/bin'; exec /bin/sh -c "$2"`);
  script("curl", `echo "[$HTTPS_PROXY]" >> ${bin}/proxies; while [ ! -e ${bin}/release ]; do sleep 0.1; done; . ${bin}/outcome`);
  script("brew", "exit 0");
  await app.evaluate(({ session }, shell) => {
    process.env.SHELL = shell;
    session.defaultSession.resolveProxy = async () => "PROXY 127.0.0.1:7890";
  }, join(bin, "shell"));
  return bin;
}

export async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "消息" }).fill(text);
  await page.getByRole("button", { name: "发送" }).click();
}

/** 让这个窗口之后发出的某种命令晚一点到 daemon，留出等待回执的时间。 */
export function delayCommand(page: Page, type: string, ms: number) {
  return page.evaluate(([marker, delay]) => {
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: []) {
      if (typeof message === "string" && message.includes(marker)) setTimeout(() => post.call(this, message, ...rest), delay);
      else post.call(this, message, ...rest);
    };
  }, [`"type":"${type}"`, ms] as const);
}

export async function disconnected(page: Page, name: string) {
  const banner = page.getByRole("status").filter({ hasText: "正在重连" });
  await expect(banner).toBeVisible();
  await shot(page, name + "-disconnected");
  await expect(banner).toBeHidden();
}

/** 两个项目、只模拟模型的真实 daemon，委派和插件都是真的。 */
export async function collaboration(run: (page: Page, home: string, start: () => Promise<Page>) => Promise<void>) {
  await withDesktop("collaboration", async (start, home) => {
    for (const project of ["sample", "website"]) {
      const path = join(home, project);
      mkdirSync(path);
      tenon(home, "project", "add", path);
    }
    const daemon = fork(resolve("e2e/delegation-daemon.mjs"), ["--collaboration"], { env: { ...process.env, TENON_HOME: home } });
    try {
      await once(daemon, "message", { signal: AbortSignal.timeout(10_000) });
      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      await run(page, home, start);
    } finally {
      if (daemon.exitCode === null && daemon.signalCode === null) {
        const exit = once(daemon, "exit");
        daemon.kill("SIGTERM");
        await exit;
      }
    }
  });
}

export function sessions(home: string) {
  return (tenon(home, "session", "list") as ListSessionsResult).sessions;
}

/** 从标题栏打开当前总管的设置页。 */
export async function agentSettings(page: Page) {
  await page.locator("header").getByRole("button", { name: "Domo 设置" }).click();
  const view = page.getByRole("region", { name: "Domo 设置" });
  await expect(view).toBeVisible();
  return view;
}

/** 展开 Domo 设置页的“更多”和里面的附加内容明细，返回这一段。 */
export async function agentMore(view: Locator) {
  await view.getByRole("button", { name: "更多", exact: true }).click();
  const more = view.getByRole("region", { name: "更多", exact: true });
  await more.getByRole("button", { name: "Tenon 附加的内容" }).click();
  return more;
}

/** 从侧栏打开一个项目的设置。同一仓库有几个工作树时，菜单里写明是哪个。 */
export async function projectSettings(page: Page, name: string) {
  await page.getByRole("navigation").getByRole("button", { name: `项目 ${name}`, exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: new RegExp(`^(项目设置|${name} 的设置)$`) }).click();
  const dialog = page.getByRole("dialog", { name: "项目设置" });
  await expect(dialog).toBeVisible();
  return dialog;
}
