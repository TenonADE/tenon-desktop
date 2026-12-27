import type { InputCommand, RemoteComputer, RemoteRuntime, SteerTurn, UsageRequest } from "@tenonade/protocol";
import { CHUNK } from "../../lib/attachments";
import { loadRemoteRuntimes, newDraft, setDraft } from "../../state/actions";
import { setInput, updateOutbox, type Queued } from "../../state/outbox";
import { useShell } from "../../state/shell";
import type { Stage } from "./kit/stage";
import type { Talk, TalkOptions } from "./kit/talk";
import type { StateGroup } from "./kit/types";

// —— 常用的准备 ——

/** 消息输入框。 */
const box = ({ find, t }: Stage) => find("textbox", t("composer.messageLabel"));
/** 输入框连同上下两排按钮和提示。 */
const bar = async (s: Stage) => (await box(s)).closest<HTMLElement>(".tn-lane")!;
const write = async ({ fill, t }: Stage, text: string) => fill(t("composer.messageLabel"), text);

/** 一个已经回复完的对话。 */
const done = ({ talk }: Stage, title: string, options?: TalkOptions, more: (it: Talk) => void = () => {}) =>
  talk(title, (it) => { it.say("好了，改动在工作区里，测试也跑过了。"); more(it); it.end(); }, options);
/** 一个正在回复的对话。 */
const running = ({ talk }: Stage, title: string, options?: TalkOptions) => talk(title, (it) => void it.say("我先看一下现有的实现，再动手改。"), options);

/** 首页，草稿换成指定的内容。 */
function home(change?: Parameters<typeof setDraft>[0]): void {
  newDraft();
  if (change) setDraft(change);
}

/** 打开输入框右下角的 Agent 选择器。 */
async function openPicker({ until }: Stage): Promise<HTMLElement> {
  (await until(() => document.querySelector<HTMLElement>("button[data-harness]"), "Agent 按钮")).click();
  return until(() => document.querySelector<HTMLElement>('[role="menu"], [role="dialog"]'), "Agent 浮层");
}

/** 画一张截图大小的图片。 */
async function picture(name: string): Promise<File> {
  const canvas = new OffscreenCanvas(960, 600);
  const context = canvas.getContext("2d")!;
  const fill = context.createLinearGradient(0, 0, 960, 600);
  // 名字不同颜色也不同，内容一样的附件会被合并。
  fill.addColorStop(0, `hsl(${name.length * 67} 70% 62%)`);
  fill.addColorStop(1, "#e08f62");
  context.fillStyle = fill;
  context.fillRect(0, 0, 960, 600);
  return new File([await canvas.convertToBlob()], name, { type: "image/png" });
}

const textFile = (name: string, size = 2_400) => new File(["演".repeat(size / 3)], name, { type: "text/plain" });

/** 把文件拖进输入框。 */
const addFiles = async (s: Stage, ...files: File[]) => s.drag(await box(s), files, true);

/** Agent 能直接看图，不另外提示。 */
function seesImages({ local, runtime }: Stage): void {
  runtime("rt-claude", { capabilities: { ...local.runtime("rt-claude").capabilities, imageInput: true } });
}

/** 超过发送上限的一段话。 */
const LONG = "导出时要分批读取，不能一次把整张表放进内存，失败后从断点继续。\n".repeat(1_800);

/** 排队里的一条，sent 表示已经发出、还没确认。 */
const queued = (text: string, sent?: "SteerTurn" | "SendTurn", more: Partial<Queued> = {}): Queued => ({
  id: crypto.randomUUID(), text, mentions: [], ...(sent && { sent: { type: sent, sessionId: "", turnId: "", text } as SteerTurn }), ...more,
});
const queue = (id: string, items: Queued[], paused?: boolean) => updateOutbox(id, () => ({ items, paused }));

/** 给对话记一次上下文占用和请求。 */
function usage(it: Talk, used: number, request?: Omit<UsageRequest, "at">): void {
  const { run } = it.daemon.sessions.get(it.id)!;
  it.daemon.append(it.id, {
    type: "UsageUpdated", runId: run!.id, inputTokens: used, outputTokens: 900, contextUsedTokens: used, contextLimitTokens: 200_000,
    ...(request && { lastRequestAt: Date.now(), request: { at: Date.now(), ...request } }),
  });
}

/** 打开输入框右下角的用量明细。 */
async function openUsage(s: Stage, label: "usage.context" | "usage.title"): Promise<void> {
  const name = label === "usage.title" ? s.t(label) : new RegExp("^" + s.t(label));
  await s.click("button", name, { in: await bar(s) });
  await s.find("dialog");
}

/** Agent 给出的斜杠命令，四种来源都有。 */
const COMMANDS: InputCommand[] = [
  { source: "plugin", name: "checks:run", text: "/checks:run", description: "按项目规则检查这次改动", pluginId: "checks" },
  { source: "runtime", name: "compact", text: "/compact", description: "Summarize the conversation", argumentHint: "[指示]" },
  { source: "skill", name: "release-notes", text: "/release-notes", description: "根据最近的提交写发布说明", argumentHint: "<版本>" },
];

/** 输入 / 打开命令菜单。 */
async function slash(s: Stage): Promise<void> {
  await s.chat(done(s, "整理发布说明"));
  await write(s, "/");
}

/** @ 菜单要用的几个对话：本机两个重名的，另一台电脑一个。 */
function mentionTasks(s: Stage): string[] {
  const at = Date.now() - 3 * 86_400_000;
  const first = done(s, "重写 client 重连", { session: { createdAt: at, updatedAt: at + 1 } });
  const second = done(s, "重写 client 重连", { session: { createdAt: at + 5_400_000, updatedAt: at } });
  const remote = done(s, "核对 client 版本号", { on: s.host() });
  return [first, second, remote];
}

async function mention(s: Stage, query: string): Promise<void> {
  await s.chat(done(s, "对照两边的改动"));
  await write(s, "@" + query);
}

/** 多编一台电脑的标识，格式要和真的一样。 */
const STUDIO = "S".repeat(42) + "A";
const MINI = "B".repeat(42) + "A";
const SERVER = "C".repeat(42) + "A";

/** 其他电脑上的 Agent 清单，可以改其中几项。 */
const catalog = ({ local }: Stage): RemoteRuntime[] => local["remoteRuntimes"]();

async function pickRemote(s: Stage, name: string): Promise<void> {
  await openPicker(s);
  await s.click("menuitemradio", name);
}

/** 项目下拉。 */
async function openProjects(s: Stage, label: string): Promise<void> {
  await s.click("button", label, { in: await bar(s) });
  await s.find("dialog", s.t("composer.project"));
}

/** 放行方式菜单。 */
async function openModes(s: Stage, mode: "mode.approval-required" | "mode.native" | "mode.auto-accept-edits"): Promise<void> {
  await s.click("button", s.t(mode), { in: await bar(s) });
  await s.find("menu");
}

/** 在新建 Domo 的弹窗里打开“负责项目”。 */
async function openManaged({ click, find, t }: Stage): Promise<void> {
  useShell.setState({ newAgent: "local" });
  const dialog = await find("dialog", t("app.newSuperAgent"));
  await click("button", t("common.unselected"), { in: dialog });
  await find("menu");
}

/** 没有可用的 Agent。 */
const noAssistant = { mode: "fresh", switches: { loggedOut: true } } as const;

export default [
  {
    title: "首页",
    states: [
      {
        id: "input-home-greeting", title: "按时段的问候语", look: "大标题随时间变化，这里是凌晨的“夜深了”",
        // 只在这个状态里把钟点固定到凌晨，离开时整个界面重新载入。
        // oxlint-disable-next-line no-extend-native
        setup() { Date.prototype.getHours = () => 2; },
        async open({ page, see, sleep, t }) {
          // 首页可能已经画好了，离开再回来让它重新取时间。
          page("plugins");
          await sleep(100);
          newDraft();
          await see(t("greeting.night"));
        },
      },
      {
        id: "input-home-continue", title: "首页接着做", look: "输入框下列出等你、在跑或未读的对话",
        async open({ see, t }) {
          newDraft();
          await see(t("home.continue"));
        },
      },
      {
        id: "input-home-continue-empty", title: "首页没有接着做的", look: "只有问候语和输入框", mode: "fresh",
        setup: ({ local }) => void local.createAgent("rt-claude", [], { title: "Domo：日常杂事" }),
        async open(s) {
          newDraft();
          await box(s);
        },
      },
      {
        id: "input-home-meet-domo", title: "首页引导启用 Domo", look: "输入框下多一张“交给 Domo”的引导卡", mode: "fresh",
        async open({ see, t }) {
          newDraft();
          await see(t("app.meetAgent"));
        },
      },
      {
        id: "input-home-no-assistant", title: "没有可用的 Agent", look: "输入框换成安装和登录引导卡", ...noAssistant,
        open: ({ see, t }) => see(t("setup.title")),
      },
      {
        id: "input-home-no-assistant-failed", title: "引导卡：探测失败", look: "引导卡里有一行写着探测失败的原因", ...noAssistant,
        setup: ({ runtime }) => runtime("rt-grok", { discoveryStatus: "failed", discoveryError: "启动超时：10 秒内没有响应" }),
        open: ({ see }) => see("启动超时"),
      },
      {
        id: "input-home-no-assistant-login-then", title: "引导卡：登录分两步", look: "某个 Agent 登录后还要再输入一条命令", ...noAssistant,
        setup: ({ runtime }) => runtime("rt-pi", { discoveryStatus: "not-logged-in" }),
        open: ({ see }) => see("/login"),
      },
      {
        id: "input-home-no-assistant-checking", title: "引导卡：正在检查", look: "按钮转圈，写着检查中", ...noAssistant,
        setup: ({ on }) => on("RefreshRuntime", { hang: true }),
        async open({ click, see, t }) {
          await click("button", t("setup.check"));
          await see(t("setup.checking"));
        },
      },
      {
        id: "input-home-no-assistant-check-failed", title: "引导卡：检查失败", look: "右上提示刷新失败", ...noAssistant,
        setup: ({ on }) => on("RefreshRuntime", { fail: "RuntimeFailed", message: "Agent 没有响应" }),
        async open({ click, see, t }) {
          await click("button", t("setup.check"));
          await see(t("common.refreshFailed"));
        },
      },
      {
        id: "input-home-no-assistant-elsewhere", title: "别的电脑上有 Agent", look: "引导卡底部可以改用另一台电脑的 Agent",
        switches: { loggedOut: true },
        setup: ({ runtime }) => runtime("rt-claude-work", { discoveryStatus: "not-logged-in" }),
        async open({ see, t }) {
          newDraft();
          await loadRemoteRuntimes("local");
          await see(t("setup.elsewhere"));
        },
      },
      {
        id: "input-home-draft-moved", title: "草稿自动换电脑", look: "原电脑被隐藏，话挪到本机，提示附件留在原处",
        async open(s) {
          const { host, hostId, click, see, sleep, t } = s;
          newDraft({ hostId: hostId(host()) });
          await write(s, "照这张图把首页改一下");
          await addFiles(s, await picture("首页.png"));
          await sleep(600);
          useShell.setState({ hiddenHosts: [hostId(host())] });
          await see(t("attach.stayed"));
          await click("textbox", t("composer.messageLabel"));
        },
      },
    ],
  },
  {
    title: "输入框",
    states: [
      {
        id: "input-composer-placeholder", title: "续聊时的占位语", look: "空输入框里的灰字提示随场景变化",
        setup: ({ on }) => on("SuggestInput", { result: { type: "InputSuggestion" } }),
        async open(s) {
          await s.chat(done(s, "调整设置页间距"));
          await s.find("textbox", s.t("composer.messageLabel"));
        },
      },
      {
        id: "input-composer-suggestion", title: "下一句建议", look: "输入框里灰字建议，按 Tab 填入",
        async open(s) {
          await s.chat(done(s, "调整设置页间距"));
          await s.see("跑一下测试，确认改动生效");
        },
      },
      {
        id: "input-composer-stop", title: "回复中：停止按钮", look: "输入框空着时发送按钮变成停止",
        async open(s) {
          await s.chat(running(s, "给导出功能加进度条"));
          await s.find("button", s.t("composer.stop"));
        },
      },
      {
        id: "input-composer-steer", title: "回复中：插话", look: "写了字后按钮是插话，发给正在进行的这一轮",
        async open(s) {
          await s.chat(running(s, "给导出功能加进度条"));
          await write(s, "进度条放在按钮下面，别用弹窗");
          await s.find("button", s.t("input.steer"));
        },
      },
      {
        id: "input-composer-queue-mode", title: "回复中：只能排队", look: "占位语提示回车排到这一轮之后",
        setup: ({ local, runtime }) => runtime("rt-claude", { capabilities: { ...local.runtime("rt-claude").capabilities, steer: false } }),
        async open(s) {
          await s.chat(running(s, "给导出功能加进度条"));
          await s.until(async () => (await box(s)).getAttribute("placeholder") === s.t("input.placeholderQueue"), "排队占位语");
        },
      },
      {
        id: "input-composer-sending", title: "发送中", look: "发送按钮转圈，电脑和项目暂时不能换",
        setup: ({ on }) => on("CreateSession", { hang: true }),
        async open(s) {
          home({ projectId: "p-tenon" });
          await write(s, "检查一下登录页的报错提示");
          await s.click("button", s.t("composer.send"));
          await s.sleep(300);
        },
      },
      {
        id: "input-composer-disabled-offline", title: "断线时不能发送", look: "占位语说明连接已断开，发送按钮灰掉",
        async open(s) {
          await s.chat("检查移动端构建");
          s.link(s.host(), "unreachable");
          await s.until(async () => (await box(s)).getAttribute("placeholder") === s.t("composer.placeholderOffline"), "断线占位语");
        },
      },
      {
        id: "input-composer-disabled-offline-new", title: "新对话：电脑未连上", look: "占位语说连上后就能开始",
        setup: ({ link, host }) => link(host(), "unreachable"),
        async open(s) {
          newDraft({ hostId: s.hostId(s.host()) });
          await s.until(async () => (await box(s)).getAttribute("placeholder") === s.t("composer.placeholderWaiting"), "等待占位语");
        },
      },
      {
        id: "input-composer-readonly", title: "只读对话", look: "占位语说明只读，附件和放行按钮收起",
        async open(s) {
          await s.chat("子 agent：检查测试命令");
          await s.until(async () => (await box(s)).getAttribute("placeholder") === s.t("composer.placeholderReadOnly"), "只读占位语");
        },
      },
      {
        id: "input-composer-probe-failed", title: "所选 Agent 探测失败", look: "输入框上方写明原因，可以刷新",
        async open({ see }) {
          home({ runtimeId: "rt-grok" });
          await see("启动超时");
        },
      },
      {
        id: "input-composer-probe-failed-login", title: "所选 Agent 未登录", look: "输入框上方提示去登录，不能发送",
        async open(s) {
          home({ runtimeId: "rt-agy" });
          await write(s, "检查一下登录页的报错提示");
          await s.find("button", s.t("common.refresh"));
        },
      },
      {
        id: "input-composer-remote-not-ready", title: "远端 Agent 没准备好", look: "提示那台电脑上的 Agent 还没登录",
        setup(s) {
          const runtimes = catalog(s).map((item) => item.runtime.harness === "claude"
            ? { ...item, runtime: { ...item.runtime, models: [], discoveryStatus: "not-logged-in" as const } } : item);
          s.on("ListRemoteRuntimes", { result: { type: "RemoteRuntimes", runtimes } });
        },
        async open(s) {
          home({ runtimeId: "MacBook:claude:personal", remote: { peerId: s.hostId(s.host()) } });
          await loadRemoteRuntimes("local");
          await s.find("note");
        },
      },
      {
        id: "input-composer-remote-gone", title: "远端 Agent 已不可用", look: "输入框上方提示换一个 Agent",
        async open(s) {
          home({ runtimeId: "MacBook:pi:personal", remote: { peerId: s.hostId(s.host()) } });
          await loadRemoteRuntimes("local");
          await s.find("note");
        },
      },
      {
        id: "input-composer-shortcut-mention", title: "引用按钮", look: "悬停输入框下的 @ 按钮出现说明",
        async open(s) {
          await s.chat(done(s, "调整设置页间距"));
          await s.hover("button", s.t("composer.mention"));
          await s.sleep(900);
        },
      },
      {
        id: "input-menu-commands", title: "斜杠命令菜单", look: "输入 / 后按来源分组列出命令",
        setup: ({ on }) => on("ListCommands", { result: { type: "CommandList", commands: COMMANDS } }),
        async open(s) {
          await slash(s);
          await s.find("option", /^\/compact/);
        },
      },
      {
        id: "input-menu-commands-loading", title: "正在读取命令", look: "菜单底部写着正在读取",
        setup: ({ on }) => on("ListCommands", { hang: true }),
        async open(s) {
          await slash(s);
          await s.see(s.t("command.loading"));
        },
      },
      {
        id: "input-menu-commands-incomplete", title: "命令没读全", look: "菜单底部提示 Agent 的命令暂时没读到",
        setup: ({ on }) => on("ListCommands", { fail: "Internal" }),
        async open(s) {
          await slash(s);
          await s.see(s.t("command.incomplete"));
        },
      },
      {
        id: "input-menu-commands-none", title: "没有可用的命令", look: "新对话里 Agent 没有任何命令时",
        setup: ({ on }) => on("ListCommands", { result: { type: "CommandList", commands: [] } }),
        async open(s) {
          home();
          await write(s, "/");
          await s.see(s.t("command.none"));
        },
      },
      {
        id: "input-menu-mentions", title: "@ 引用菜单", look: "分组列出对话、另一台电脑的对话和文件",
        async open(s) {
          mentionTasks(s);
          await mention(s, "client");
          await s.find("option", /client\.test\.ts/);
        },
      },
      {
        id: "input-menu-mentions-finding", title: "正在查找引用", look: "菜单底部写着正在查找",
        setup: ({ on }) => on("SearchFiles", { hang: true }),
        async open(s) {
          await mention(s, "xyz");
          await s.see(s.t("composer.finding"));
        },
      },
      {
        id: "input-menu-mentions-empty", title: "没有匹配的引用", look: "菜单里写着没有匹配的对话或文件",
        async open(s) {
          await mention(s, "zzzz");
          await s.see(s.t("composer.noMatches"));
        },
      },
      {
        id: "input-menu-mention-chips", title: "已引用的对话", look: "输入框上方有引用标签，可以移除",
        async open(s) {
          const [local, , remote] = mentionTasks(s);
          const id = done(s, "对照两边的改动");
          await s.chat(id);
          await box(s);
          setInput(id, {
            text: "对照 @重写 client 重连 和 @核对 client 版本号 的结论", mentions: [
              { id: local!, title: "重写 client 重连" }, { id: remote!, title: "核对 client 版本号", peerId: s.hostId(s.host()) },
            ],
          });
          await s.find("button", s.t("composer.forgetLink", { title: "核对 client 版本号" }));
        },
      },
      {
        id: "input-composer-long-attached", title: "长文字自动转附件", look: "粘贴超长文字后变成附件，右上有提示",
        async open(s) {
          await s.chat(done(s, "整理接口文档"));
          const data = new DataTransfer();
          data.setData("text/plain", LONG);
          (await box(s)).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
          await s.see(s.t("long.attached"));
        },
      },
      {
        id: "input-composer-long-convert", title: "文字太长", look: "提示超出上限，给“转成附件”按钮",
        async open(s) {
          await s.chat(done(s, "整理接口文档"));
          await write(s, LONG);
          await s.find("button", s.t("long.convert"));
        },
      },
      {
        id: "input-composer-long-stuck", title: "太长且转不了附件", look: "提示写明现在为什么转不了",
        async open(s) {
          await s.chat("检查移动端构建");
          await write(s, LONG);
          s.link(s.host(), "unreachable");
          await s.see(s.t("long.stuck", { reason: s.t("attach.offline") }));
        },
      },
      {
        id: "input-composer-no-images", title: "Agent 不能直接看图", look: "图片下方说明会按路径读图，仍可发送",
        async open(s) {
          await s.chat(done(s, "调整设置页间距"));
          await addFiles(s, await picture("设置页.png"));
          await write(s, "照这张图调整");
          await s.see(s.t("attach.noImages", { name: "Claude" }));
        },
      },
      {
        id: "input-context-full", title: "上下文快满了", look: "输入框上方提醒，可以整理对话",
        async open({ chat, see, t }) {
          await chat("Domo：跟进导出功能");
          await see(t("context.full"));
        },
      },
      {
        id: "input-place-computer", title: "选电脑", look: "下拉列出电脑，离线的灰掉",
        setup: ({ link, host }) => link(host(), "unreachable"),
        async open({ click, see, t }) {
          newDraft();
          await click("button", t("input.computer", { name: "本机" }));
          await see(t("peer.state.offline"));
        },
      },
      {
        id: "input-place-project", title: "选项目", look: "可搜索的项目列表，含无项目和添加项目",
        async open(s) {
          newDraft({ projectId: "p-tenon" });
          await openProjects(s, "tenon");
        },
      },
      {
        id: "input-place-project-nomatch", title: "没有匹配的项目", look: "搜不到时下拉里写明没有匹配",
        async open(s) {
          newDraft({ projectId: "p-tenon" });
          await openProjects(s, "tenon");
          await s.fill(s.t("input.searchProject"), "zzz");
          await s.see(s.t("input.noProjectMatches"));
        },
      },
      {
        id: "input-place-project-empty", title: "还没有项目", look: "下拉里只有无项目和添加项目", mode: "fresh",
        async open(s) {
          newDraft({ projectId: null });
          await openProjects(s, s.t("sessions.noProject"));
        },
      },
      {
        id: "input-place-managed", title: "Domo 负责的项目", look: "输入框下写着负责的项目和数量",
        async open(s) {
          await s.chat("Domo：官网改版");
          await s.find("group", s.t("composer.managed"), { in: await bar(s) });
        },
      },
      {
        id: "input-place-managed-empty", title: "Domo 没有可选项目", look: "新建 Domo 时项目下拉提示还没有项目", mode: "fresh",
        async open(s) {
          await openManaged(s);
          await s.see(s.t("agent.noProjects"));
        },
      },
      {
        id: "input-place-managed-unavailable", title: "负责项目暂时不可用", look: "别的电脑的项目选不了，旁边写原因",
        setup({ on, hostId, host }) {
          const computers: RemoteComputer[] = [
            { peerId: hostId(host()), name: "MacBook", state: "online", projects: [{ id: "landing", name: "landing", unavailable: "removed" }] },
            { peerId: STUDIO, name: "studio", state: "disabled", projects: [{ id: "video", name: "video-tools", unavailable: "revoked" }] },
            { peerId: MINI, name: "mini", state: "online", error: "PeerUnsupported", projects: [{ id: "api", name: "api", unavailable: "unsupported" }] },
            { peerId: SERVER, name: "build-server", state: "offline", projects: [{ id: "ci", name: "ci-scripts", unavailable: "offline" }] },
          ];
          on("ListRemoteProjects", { result: { type: "RemoteProjects", computers } });
        },
        async open(s) {
          await openManaged(s);
          await s.see("build-server");
        },
      },
      {
        id: "input-place-plugins", title: "绑定插件", look: "下拉勾选插件，按钮显示数量，停用的有标记",
        async open(s) {
          newDraft();
          await s.click("button", s.t("composer.plugins"), { in: await bar(s) });
          await s.click("menuitemcheckbox", /^Memory/);
          await s.see(s.t("composer.pluginsBound", { count: 1 }));
        },
      },
    ],
  },
  {
    title: "输入框 · Agent 与模型",
    states: [
      {
        id: "input-assistant-picker", title: "Agent 与模型选择", look: "左边选 Agent，右边选模型和深度，不可用的半透明",
        async open(s) {
          home({ runtimeId: "rt-claude", config: { modelId: "opus" } });
          await openPicker(s);
          await s.find("menuitemradio", /^MacBook/, { nth: 0 });
        },
      },
      {
        id: "input-assistant-option-dropdown", title: "深度档位用下拉", look: "档位多时深度是下拉框，速度是分段按钮",
        async open(s) {
          home({ runtimeId: "rt-codex", config: { modelId: "gpt-6.3-astra" } });
          await openPicker(s);
          await s.see("速度");
        },
      },
      {
        id: "input-assistant-status-detail", title: "选中不可用的 Agent", look: "右边写明原因，可以刷新",
        async open(s) {
          home();
          await openPicker(s);
          await s.click("menuitemradio", "grok/personal");
          await s.find("button", s.t("common.refresh"), { nth: 0 });
        },
      },
      {
        id: "input-assistant-no-models", title: "Agent 没给模型清单", look: "右边说明会用默认模型",
        setup: ({ runtime }) => runtime("rt-claude-work", { discoveryStatus: "ready", models: [] }),
        async open(s) {
          home({ runtimeId: "rt-claude-work" });
          await openPicker(s);
          await s.see(s.t("assistant.noModels"));
        },
      },
      {
        id: "input-assistant-search-empty", title: "没有匹配的模型", look: "搜不到时模型列表写明没有匹配",
        async open(s) {
          home({ runtimeId: "rt-claude" });
          await openPicker(s);
          await s.fill(s.t("assistant.searchModel"), "zzzz");
          await s.see(s.t("assistant.noModelMatches"));
        },
      },
      {
        id: "input-assistant-switch-note", title: "续聊里换模型", look: "浮层底部说明下一轮生效",
        async open(s) {
          await s.chat("Domo：官网改版");
          await openPicker(s);
          await s.see(s.t("assistant.switchHint"));
        },
      },
      {
        id: "input-assistant-remote-enable", title: "远端 Agent 要先开启", look: "右边说明开启的效果，给开启按钮",
        async open(s) {
          home();
          await pickRemote(s, "MacBook · grok/personal");
          await s.find("button", s.t("remote.enable"));
        },
      },
      {
        id: "input-assistant-remote-enable-elsewhere", title: "要到那台电脑开启", look: "只写去项目所在电脑开启，没有按钮",
        setup(s) {
          const daemon = s.host();
          daemon["options"].features!.remoteRun = true;
          const [, grok] = catalog(s);
          s.on("ListRemoteRuntimes", { result: { type: "RemoteRuntimes", runtimes: [{ ...grok!, peerId: STUDIO, name: "studio" }] } }, {}, daemon);
        },
        async open(s) {
          newDraft({ hostId: s.hostId(s.host()) });
          await pickRemote(s, "studio · grok/personal");
          await s.see(s.t("remote.enableElsewhere", { host: "MacBook" }));
        },
      },
      {
        id: "input-assistant-remote-enable-busy", title: "远端 Agent 开启中", look: "开启按钮转圈",
        setup: ({ on }) => on("SetRemoteExecution", { hang: true }),
        async open(s) {
          home();
          await pickRemote(s, "MacBook · grok/personal");
          await s.click("button", s.t("remote.enable"));
          await s.sleep(300);
        },
      },
      {
        id: "input-assistant-remote-enable-failed", title: "远端 Agent 开启失败", look: "右上提示修改失败",
        setup: ({ on }) => on("SetRemoteExecution", { fail: "RuntimeFailed", message: "MacBook 没有响应" }),
        async open(s) {
          home();
          await pickRemote(s, "MacBook · grok/personal");
          await s.click("button", s.t("remote.enable"));
          await s.see("MacBook 没有响应");
        },
      },
      {
        id: "input-assistant-remote-blocked", title: "远端 Agent 权限不够", look: "列表底部的灰色项写着缺什么权限",
        setup(s) {
          const list = catalog(s);
          const needsFull = { ...list[3]!, peerId: STUDIO, name: "studio", access: "collaborate" as const };
          s.on("ListRemoteRuntimes", { result: { type: "RemoteRuntimes", runtimes: [...list, needsFull] } });
        },
        async open(s) {
          home();
          await openPicker(s);
          (await s.find("menuitemradio", "studio · codex/personal")).scrollIntoView({ block: "end" });
        },
      },
    ],
  },
  {
    title: "输入框 · 放行方式",
    states: [
      {
        id: "input-mode-menu", title: "放行方式菜单", look: "列出各种放行方式，顶部提示快捷键",
        async open(s) {
          home({ runtimeId: "rt-claude", config: {} });
          await openModes(s, "mode.native");
        },
      },
      {
        id: "input-mode-next", title: "回复中改放行方式", look: "菜单底部说明下一轮生效",
        async open(s) {
          await s.chat(running(s, "给导出功能加进度条", { session: { config: { permissionMode: "auto-accept-edits" } } }));
          await openModes(s, "mode.auto-accept-edits");
          await s.see(s.t("mode.next"));
        },
      },
      {
        id: "input-mode-plan", title: "只看不改", look: "按钮和菜单里的“只看不改”高亮",
        async open(s) {
          await s.chat(done(s, "评估换一套图表库", { session: { config: { planMode: true } } }));
          await s.click("button", s.t("mode.plan"), { in: await bar(s) });
          await s.find("menu");
        },
      },
      {
        id: "input-mode-confirm", title: "完全放手确认框", look: "第一次选完全放手时列出风险",
        async open(s) {
          await s.chat("核对开发流程");
          await s.click("button", s.t("mode.plan"));
          await s.click("menuitemradio", new RegExp("^" + s.t("mode.full-access")));
          await s.find("dialog", s.t("mode.confirmTitle"));
        },
      },
      {
        id: "input-mode-full-access", title: "完全放手标红", look: "放行按钮是红色",
        async open(s) {
          await s.chat(done(s, "批量改文件名", { session: { config: { permissionMode: "full-access" } } }));
          await s.find("button", s.t("mode.full-access"));
        },
      },
    ],
  },
  {
    title: "输入框 · 排队",
    states: [
      {
        id: "input-queue-list", title: "排队列表", look: "输入框上方列出排队的话，多了可以滚动",
        async open(s) {
          const id = running(s, "给导出功能加进度条");
          await s.chat(id);
          await box(s);
          queue(id, [
            queued("做完后跑一遍测试"), queued("进度条的颜色用主题色"),
            queued("照这张图对一下间距", undefined, { attachments: [{ id: "a", name: "间距.png", size: 82_000, mimeType: "image/png" }] }),
            queued("顺便更新说明文档"), queued("提交前先给我看一下改动"), queued("发布说明里记一条"),
          ]);
          await s.find("button", s.t("queue.edit"), { nth: 0 });
        },
      },
      {
        id: "input-queue-states", title: "排队项正在发出", look: "条目右侧标出正在插话或正在发送",
        async open(s) {
          const id = running(s, "给导出功能加进度条");
          await s.chat(id);
          await box(s);
          queue(id, [queued("进度条放在按钮下面", "SteerTurn"), queued("做完后跑一遍测试", "SendTurn"), queued("顺便更新说明文档")]);
          await s.see(s.t("queue.steering"));
        },
      },
      {
        id: "input-queue-offline", title: "断线时的排队", look: "写着连上后继续发送，发送按钮灰掉",
        async open(s) {
          const id = running(s, "检查安装脚本", { on: s.host() });
          await s.chat(id);
          await box(s);
          queue(id, [queued("先确认版本号", "SteerTurn"), queued("做完后跑一遍测试"), queued("顺便更新说明文档")]);
          s.link(s.host(), "unreachable");
          await s.see(s.t("queue.unconfirmed"));
        },
      },
      {
        id: "input-queue-paused", title: "排队暂停", look: "横条说明上一轮没做完，可以继续发送",
        async open(s) {
          const id = s.talk("给导出功能加进度条", (it) => { it.say("改到一半，测试还没跑。"); it.end("cancelled", "用户停止"); });
          await s.chat(id);
          await box(s);
          queue(id, [queued("做完后跑一遍测试"), queued("顺便更新说明文档")], true);
          await s.see(s.t("queue.paused"));
        },
      },
    ],
  },
  {
    title: "输入框 · 用量",
    states: [
      {
        id: "input-usage-button", title: "上下文快用完", look: "圆环和百分比变红",
        async open(s) {
          await s.chat(done(s, "重构订单模块", {}, (it) => usage(it, 194_000)));
          await s.find("button", new RegExp("^" + s.t("usage.context")));
        },
      },
      {
        id: "input-usage-button-icon", title: "只有用量图标", look: "Agent 不报上下文时显示图表图标",
        async open(s) {
          await s.chat("补导出功能的测试（Grok 用量）");
          await s.find("button", s.t("usage.title"), { in: await bar(s) });
        },
      },
      {
        id: "input-usage-quota", title: "额度按钮偏高", look: "输入框下显示 5 小时额度并变色",
        setup({ runtime }) {
          const window = { id: "5h", label: "5 小时", durationMinutes: 300, resetsAt: Date.now() + 80 * 60_000, source: "response" as const, updatedAt: Date.now() };
          runtime("rt-claude", { quota: { windows: [{ ...window, usedRatio: 0.83 }] } });
        },
        async open(s) {
          await s.chat("补导出功能的测试（Claude 用量）");
          await s.find("button", new RegExp("^" + s.t("usage.window5h")));
        },
      },
      {
        id: "input-usage-details", title: "用量明细", look: "弹层里有上下文构成、用量、费用和最近请求", size: [1280, 1040],
        async open(s) {
          await s.chat("补导出功能的测试（Claude 用量）");
          await openUsage(s, "usage.context");
          await s.see(s.t("usage.requests"));
        },
      },
      {
        id: "input-usage-details-grok", title: "用量明细：只有次数", look: "没有上下文构成，请求里写调用次数",
        async open(s) {
          await s.chat("补导出功能的测试（Grok 用量）");
          await openUsage(s, "usage.title");
          await s.see(s.t("usage.requests"));
        },
      },
      {
        id: "input-usage-cost-scope", title: "费用只算本次运行", look: "费用那一行写明统计范围",
        async open(s) {
          await s.chat("补导出功能的测试（Pi 用量）");
          await openUsage(s, "usage.context");
          await s.see(s.t("usage.costRun"));
        },
      },
      {
        id: "input-usage-cache", title: "缓存已过期", look: "明细里写缓存已过期，费用从整理后算起", size: [1280, 1040],
        async open(s) {
          await s.chat("Domo：跟进导出功能");
          await openUsage(s, "usage.context");
          await s.see(s.t("usage.cacheExpired"));
        },
      },
      {
        id: "input-usage-partial", title: "用量数据不完整", look: "脚注说输出不全、只统计最近若干次",
        setup: ({ talk }) => void talk("长期维护脚本", (it) => {
          for (let i = 0; i < 2_000; i++) {
            usage(it, 61_000, { model: "claude-opus-5-6", inputTokens: 40, cacheReadTokens: 9_000, ...(i % 7 ? { outputTokens: 300 } : {}) });
          }
          it.say("跑完了。");
          it.end();
          it.daemon.compact(it.id, it.daemon.sessions.get(it.id)!.log.length);
        }),
        async open(s) {
          await s.chat("长期维护脚本");
          await openUsage(s, "usage.context");
          await s.see(s.t("usage.kept", { count: 2_000 }));
          (await s.find("region", s.t("usage.tokens"))).scrollIntoView({ block: "center" });
        },
      },
      {
        id: "input-usage-empty", title: "没有任何用量", look: "新开的对话下面没有用量按钮",
        async open(s) {
          await s.chat(done(s, "看一下构建脚本", { runtimeId: "rt-codex" }));
          await box(s);
        },
      },
      {
        id: "input-context-refreshing", title: "正在整理对话", look: "提醒条上的按钮转圈",
        setup: ({ on }) => on("RefreshContext", { hang: true }),
        async open({ chat, click, see, t }) {
          await chat("Domo：跟进导出功能");
          await click("button", t("context.refresh"));
          await see(t("context.refreshing"));
        },
      },
      {
        id: "input-context-blocked", title: "现在不能整理", look: "整理按钮灰掉并写明原因",
        setup({ local }) {
          const [id] = [...local.sessions].find(([, { session }]) => session.title === "Domo：跟进导出功能")!;
          local.startTurn(id, "现在进展到哪了？", undefined, false);
        },
        async open({ chat, see, t }) {
          await chat("Domo：跟进导出功能");
          await see(t("context.replying"));
        },
      },
    ],
  },
  {
    title: "输入框 · 附件",
    states: [
      {
        id: "input-attach-add", title: "已添加附件", look: "输入框里有缩略图和文件条，可移除",
        setup: seesImages,
        async open(s) {
          await s.chat(done(s, "调整设置页间距"));
          await addFiles(s, await picture("设置页.png"), await picture("确认弹窗.png"), textFile("改动说明.txt"));
          await s.find("button", s.t("attach.remove", { name: "改动说明.txt" }));
          await s.sleep(800);
        },
      },
      {
        id: "input-attach-drop", title: "拖放中", look: "整块覆盖层提示松开即可添加",
        async open(s) {
          await s.chat("核对开发流程");
          s.drag(await box(s), [textFile("说明.txt")]);
          await s.see(s.t("attach.drop"));
        },
      },
      {
        id: "input-attach-drop-blocked", title: "现在不能拖放添加", look: "覆盖层写明连接断开，不能添加",
        async open(s) {
          await s.chat("检查移动端构建");
          const input = await box(s);
          s.link(s.host(), "unreachable");
          await s.sleep(300);
          s.drag(input, [textFile("说明.txt")]);
          await s.see(s.t("attach.offline"));
        },
      },
      {
        id: "input-attach-uploading", title: "附件上传中", look: "附件带进度条，提示传完后才能发送",
        // 收下第一段后不再回应，进度停在中间。
        setup: ({ on }) => on("UploadAttachment", ({ offset }) => offset ? new Promise<never>(() => {}) : undefined),
        async open(s) {
          await s.chat(done(s, "分析线上日志"));
          await addFiles(s, textFile("线上日志.txt", CHUNK * 2.4));
          await write(s, "看看这份日志里的报错");
          await s.see(s.t("attach.wait"));
          await s.sleep(500);
        },
      },
      {
        id: "input-attach-failed", title: "附件上传失败", look: "附件变红带重试，不能发送",
        setup: ({ on }) => on("UploadAttachment", { fail: "RuntimeFailed", message: "磁盘空间不足" }),
        async open(s) {
          await s.chat(done(s, "分析线上日志"));
          await addFiles(s, textFile("线上日志.txt"));
          await write(s, "看看这份日志里的报错");
          await s.see(s.t("attach.failed"));
        },
      },
      {
        id: "input-attach-broken", title: "缩略图读不出来", look: "损坏的图片显示成文件图标",
        setup: seesImages,
        async open(s) {
          await s.chat(done(s, "调整设置页间距"));
          await addFiles(s, new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])], "损坏的截图.png", { type: "image/png" }));
          await s.see("损坏的截图.png");
        },
      },
    ],
  },
] satisfies StateGroup[];
