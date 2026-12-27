// 布置一个状态能用的手段：造数据、拦命令、控制连接、走到画面、操作界面。用法见 ../README.md。
import type { Command, CommandResult, commandResultTypes, Runtime } from "@tenonade/protocol";
import type { OpenFailure } from "../../../../shared/bridge";
import type { Reply } from "../../../../shared/design";
import type { MessageKey } from "../../../../shared/i18n";
import { t } from "../../../i18n";
import { commandError, type MockDaemon } from "../../../lib/mock/mock-daemon";
import { OpenError } from "../../../lib/transport";
import { openSession, setPage } from "../../../state/actions";
import { openPanel } from "../../../state/panels";
import { useShell, type SettingsDetail, type SettingsSection } from "../../../state/shell";
import { composerHost, titleOf, useApp, type AppState } from "../../../state/store";
import { locate, pressOn, sleep, typeIn, until, type Name } from "./dom";
import { talk as makeTalk, type Talk, type TalkOptions } from "./talk";

type CommandOf<T extends Command["type"]> = Extract<Command, { type: T }>;
type ResultOf<T extends Command["type"]> = Extract<CommandResult, { type: (typeof commandResultTypes)[T] }>;

interface Rule {
  type: Command["type"];
  reply: Reply | ((command: never) => unknown);
  when: Record<string, unknown>;
  daemon?: MockDaemon;
}

/** connecting 是一直在拨号，其余是拨号失败的原因。 */
export type LinkState = "connecting" | Exclude<OpenFailure, "unavailable">;

const LINK_TEXT: Record<Exclude<LinkState, "connecting">, MessageKey> = {
  unreachable: "main.dial.unreachable", relayUnreachable: "main.dial.relayUnreachable", relayLimited: "main.dial.relayLimited",
  relayUnsupported: "main.dial.relayUnsupported", offline: "main.dial.offline", handshake: "main.dial.handshake",
  rejected: "main.unknownClient", incompatible: "main.versionIncompatible", updating: "main.daemonUpdating",
};

export interface FindOptions {
  /** 只在这个元素里找。 */
  in?: ParentNode;
  /** 有几个同名的时取第几个，从 0 开始。 */
  nth?: number;
}

export type Stage = ReturnType<typeof createStage>["stage"];

/** 用函数而不用类，状态里才能只取要用的：open: ({ chat, click }) => …。 */
export function createStage(hosts: { id: string; name: string; daemon: MockDaemon }[]) {
  const rules: Rule[] = [];
  const links = new Map<MockDaemon, LinkState>();
  /** 本机。 */
  const local = hosts[0]!.daemon;
  for (const { daemon } of hosts) {
    const { open } = daemon;
    daemon.open = async (handlers, route) => {
      const state = links.get(daemon);
      if (!state) return open(handlers, route);
      if (state === "connecting") return new Promise(() => {});
      throw new OpenError(t(daemon === local && state === "incompatible" ? "client.versionMismatch" : LINK_TEXT[state]), state);
    };
  }

  // —— 数据 ——

  /** 按名称取另一台电脑。“日常使用”里有 MacBook，“数据很多”里还有 studio 和 build-server。 */
  function host(name = "MacBook"): MockDaemon {
    const found = hosts.find((item) => item.name === name);
    if (!found) throw new Error(`这一档数据里没有电脑“${name}”`);
    return found.daemon;
  }

  /** 电脑在界面里的 ID，本机是 local。 */
  const hostId = (daemon = local): string => hosts.find((item) => item.daemon === daemon)!.id;

  /** 造一个对话，返回它的 id。 */
  const talk = (title: string, fill: (talk: Talk) => void = () => {}, options?: TalkOptions): string => makeTalk(local, title, fill, options);

  /** 改一个 Agent 的状态、版本、额度等。 */
  function runtime(id: string, change: Partial<Runtime>, daemon = local): void {
    daemon.setRuntime({ ...daemon.runtime(id), ...change });
  }

  // —— 命令和连接 ——

  /**
   * 换掉一种命令的回应，后写的优先。reply 也可以是函数，返回 undefined 时照常处理。
   * when 只管字段对得上的命令，daemon 只管某一台电脑。
   */
  function on<T extends Command["type"]>(
    command: T, reply: Reply<ResultOf<T>> | ((command: CommandOf<T>) => CommandResult | Promise<CommandResult> | undefined),
    when: Partial<CommandOf<T>> = {}, daemon?: MockDaemon,
  ): void {
    rules.push({ type: command, reply, when, daemon });
  }

  /** 由模拟 daemon 调用，见 designer/hosts.ts。 */
  function handle(daemon: MockDaemon, command: Command, next: () => CommandResult | Promise<CommandResult>): CommandResult | Promise<CommandResult> {
    const rule = rules.findLast((item) => item.type === command.type && (!item.daemon || item.daemon === daemon)
      && Object.entries(item.when).every(([key, value]) => (command as unknown as Record<string, unknown>)[key] === value));
    if (!rule) return next();
    if (typeof rule.reply === "function") return (rule.reply(command as never) as CommandResult | undefined) ?? next();
    const { hang, delay, fail, message, result } = rule.reply;
    if (hang) return new Promise(() => {});
    const answer = () => {
      if (fail !== undefined) throw commandError(fail, message ?? fail);
      return result as CommandResult | undefined ?? next();
    };
    return delay ? sleep(delay).then(answer) : answer();
  }

  /** 连接状态。在 setup 里是从启动就这样，在 open 里会先断开。省略 state 时恢复。 */
  function link(daemon: MockDaemon, state?: LinkState): void {
    if (state) links.set(daemon, state);
    else links.delete(daemon);
    daemon.dropConnections();
  }

  // —— 走到画面 ——

  /** 打开一个对话，写标题或 id。 */
  async function chat(key: string): Promise<void> {
    const found = ({ sessions }: AppState) => sessions[key] ?? Object.values(sessions).find(({ session }) => session && titleOf(session) === key);
    const slice = await until(() => found(useApp.getState()), `对话“${key}”`);
    openSession(slice.id, slice.hostId);
  }

  /** 设置的一个分类，detail 是里面的二级页，daemon 选中哪台电脑。 */
  function settings(section: SettingsSection, detail?: SettingsDetail, daemon = local): void {
    useShell.setState({ settings: section, settingsDetail: detail, settingsHost: hostId(daemon) });
    setPage("settings");
  }

  /** 在当前对话的右侧边栏打开一个插件的面板，例如 git。 */
  async function panel(pluginId: string): Promise<void> {
    const plugin = () => composerHost(useApp.getState()).plugins.find(({ manifest }) => manifest.id === pluginId);
    const { manifest } = await until(plugin, `插件 ${pluginId}`);
    openPanel(pluginId, manifest.contributes.panels![0]!.id);
  }

  // —— 操作界面 ——

  // 真的点开弹窗和菜单时没有焦点框，用键盘时才有。脚本点的分不出来，在这里说明。
  let byMouse = false;
  const { focus } = HTMLElement.prototype;
  HTMLElement.prototype.focus = function (options) {
    focus.call(this, byMouse && !this.matches("input, textarea") ? { ...options, focusVisible: false } as FocusOptions : options);
  };
  window.addEventListener("keydown", () => { byMouse = false; }, true);
  const pressMouse = (node: HTMLElement, button: 0 | 2) => {
    byMouse = true;
    pressOn(node, button);
  };

  /** 等到正好有一个对得上的元素。有弹窗时只找弹窗里的。 */
  async function find(role: string, name?: Name, { in: root = document, nth }: FindOptions = {}): Promise<HTMLElement> {
    let count = 0;
    try {
      return await until(() => {
        const found = locate(root, role, name);
        count = found.length;
        return nth === undefined ? count === 1 && found[0] : found[nth];
      }, `${role} ${name ?? ""}`);
    } catch (error) {
      throw count > 1 ? new Error(`有 ${count} 个 ${role} ${name ?? ""}，用 in 或 nth 指明是哪个`, { cause: error }) : error;
    }
  }

  async function enabled(role: string, name?: Name, options?: FindOptions): Promise<HTMLElement> {
    const node = await find(role, name, options);
    return until(() => !node.matches(':disabled, [aria-disabled="true"], [data-disabled]') && node, `${role} ${name ?? ""} 变成可用`);
  }

  /** 等元素可用后点一下。 */
  const click = async (role: string, name?: Name, options?: FindOptions) => pressMouse(await enabled(role, name, options), 0);
  const rightClick = async (role: string, name?: Name, options?: FindOptions) => pressMouse(await find(role, name, options), 2);
  /** 换掉输入框里的内容，name 是输入框的名称。 */
  const fill = async (name: Name, text: string, options?: FindOptions) => typeIn(await enabled("textbox", name, options), text);

  /** 按键，发给有焦点的元素。例如 "Enter"、"ArrowDown"、"Mod+k"，Mod 在 Mac 上是 ⌘。 */
  function press(keys: string): void {
    const parts = keys.split("+");
    const key = parts.pop()!;
    const mac = window.tenon?.platform === "darwin";
    const mod = parts.includes("Mod");
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", {
      key, code: /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key, bubbles: true, cancelable: true, composed: true,
      metaKey: mod && mac, ctrlKey: mod && !mac, shiftKey: parts.includes("Shift"), altKey: parts.includes("Alt"),
    }));
  }

  /** 把鼠标移上去，悬停样式和提示都会出来。真的鼠标一动就消失。 */
  async function hover(role: string, name?: Name, options?: FindOptions): Promise<void> {
    const node = await find(role, name, options);
    // 刚连上时列表还在插入内容，等它停住再移过去。
    for (let last = NaN; last !== node.getBoundingClientRect().y; await sleep(300)) {
      node.scrollIntoView({ block: "nearest" });
      last = node.getBoundingClientRect().y;
    }
    const { x, y, width, height } = node.getBoundingClientRect();
    await window.tenonDesign!.hover(x + width / 2, y + height / 2);
  }

  /** 把文件拖到窗口里的一个元素上，停在拖着的样子。drop 为 true 时松手。 */
  function drag(target: Element, files: File[], drop = false): void {
    const dataTransfer = new DataTransfer();
    for (const file of files) dataTransfer.items.add(file);
    for (const kind of ["dragenter", "dragover", ...(drop ? ["drop"] : [])]) {
      target.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, composed: true, dataTransfer }));
    }
  }

  /** 等到界面上出现这段文字。写在最后，可以确认画面真的到了。 */
  async function see(text: Name): Promise<void> {
    await until(() => typeof text === "string" ? document.body.innerText.includes(text) : text.test(document.body.innerText), `文字 ${text}`);
  }

  /** 收起的面板宽度是 0，不在里面运行。 */
  async function runInPanel(code: string, what: string): Promise<void> {
    await until(() => window.tenonDesign!.inPanel(`!!document.body && innerWidth > 0 && ${code}`), `面板里的 ${what}`);
  }
  const actInPanel = (role: string, name: Name | undefined, nth: number, act: string) => runInPanel(
    `(() => { const node = (${locate})(document, ${JSON.stringify(role)}, ${name instanceof RegExp ? name : JSON.stringify(name)})[${nth}]; if (!node) return false; ${act}; return true; })()`,
    `${role} ${name ?? ""}`,
  );
  /** 面板的网页是隔开的，在里面找和操作用这组。文案不在 t 里，按中文写。 */
  const inPanel = {
    /** 按钮名称说不清时直接在面板里运行一段代码，返回真值算完成。 */
    run: (code: string) => runInPanel(code, code),
    see: (text: string) => runInPanel(`document.body.innerText.includes(${JSON.stringify(text)})`, `文字 ${text}`),
    click: (role: string, name?: Name, nth = 0) => actInPanel(role, name, nth, `(${pressOn})(node, 0)`),
    fill: (name: Name, text: string, nth = 0) => actInPanel("textbox", name, nth, `(${typeIn})(node, ${JSON.stringify(text)})`),
  };

  return {
    handle,
    stage: {
      local, host, hostId, talk, runtime, on, link,
      chat, settings, page: setPage, panel,
      t, find, click, rightClick, fill, press, hover, drag, see, inPanel, until, sleep,
    },
  };
}
