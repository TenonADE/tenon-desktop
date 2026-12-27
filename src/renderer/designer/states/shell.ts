// 外壳：通知提示、顶栏与导航、连接状态。配对和电脑管理的画面在 computers.ts。
import { agentPlugin } from "../../components/use-super-agent";
import { moveDraft } from "../../components/composer/place";
import { toastError } from "../../components/ui/toast";
import { CHUNK } from "../../lib/attachments";
import { attachFiles } from "../../state/attachments";
import { MACBOOK } from "../../lib/mock/scenario";
import { OpenError } from "../../lib/transport";
import type { MockDaemon } from "../../lib/mock/mock-daemon";
import {
  cancelDelegation, createSuperAgent, handoff, handUpdateFailureToAgent, loadSession, newDraft, openSession,
  selectSession, setAgentApproval, setDraft, setGlobalDelegationTools, setPluginEnabled, setUnattended,
} from "../../state/actions";
import { updateOutbox } from "../../state/outbox";
import { useShell } from "../../state/shell";
import { refreshContext } from "../../state/usage";
import { LOCAL_HOST, useApp } from "../../state/store";
import type { OpenFailure } from "../../../shared/bridge";
import type { Stage } from "./kit/stage";
import type { Talk } from "./kit/talk";
import type { DesignState, StateGroup } from "./kit/types";

// —— 常用的准备 ——

/** 一个已经回复完的对话。 */
const done = ({ talk }: Stage, title: string, more: (it: Talk) => void = () => {}) =>
  talk(title, (it) => { it.say("好了，改动在工作区里，测试也跑过了。"); more(it); it.end(); });
/** 一个正在回复的对话。 */
const running = ({ talk }: Stage, title: string) => talk(title, (it) => void it.say("我先看一下现有的实现，再动手改。"));

const box = ({ find, t }: Stage) => find("textbox", t("composer.messageLabel"));
const write = async ({ fill, t }: Stage, text: string) => fill(t("composer.messageLabel"), text);
/** 在当前输入框写一句并发出去。 */
async function send(s: Stage, text: string): Promise<void> {
  await write(s, text);
  await s.click("button", s.t("composer.send"));
}
/** 打开一个说完的对话，发一句。 */
async function sendIn(s: Stage, title = "给导出功能加进度条"): Promise<void> {
  await s.chat(done(s, title));
  await send(s, "再跑一遍测试");
}
/** 正在回复时插一句话。 */
async function steer(s: Stage): Promise<void> {
  await s.chat(running(s, "给导出功能加进度条"));
  await write(s, "进度条放在按钮下面");
  await s.click("button", s.t("input.steer"));
}

const textFile = (name: string, size = 2_400) => new File(["演".repeat(size / 3)], name, { type: "text/plain" });
const addFiles = async (s: Stage, ...files: File[]) => s.drag(await box(s), files, true);
/** 打开一个对话并拖进这些文件。 */
async function attach(s: Stage, ...files: File[]): Promise<void> {
  await s.chat(done(s, "分析线上日志"));
  await addFiles(s, ...files);
}

/** 本机 Domo 插件的 ID。 */
const domoPlugin = async ({ until }: Stage) => (await until(() => agentPlugin(useApp.getState().hosts[LOCAL_HOST]!), "Domo 插件")).manifest.id;
async function enableDomo(s: Stage): Promise<void> {
  await setPluginEnabled(LOCAL_HOST, await domoPlugin(s), false);
  await s.click("button", s.t("app.newMore"));
  await s.click("menuitem", s.t("app.enableAgent"));
}

const sessionId = async ({ local, until }: Stage, title: string) =>
  until(() => [...local.sessions.values()].find(({ session }) => session.title === title)?.session.id, `对话“${title}”`);

/** 模拟 daemon 的拨号函数连上时就取走了，要在 setup 里先包一层，之后才能让它按指定原因失败。 */
const refusals = new Map<MockDaemon, OpenError>();
function arm(daemon: MockDaemon): void {
  const { open } = daemon;
  daemon.open = async (handlers, route) => {
    const error = refusals.get(daemon);
    if (error) throw error;
    return open(handlers, route);
  };
}
/** 以后拨号按这个原因失败。已经连着的随即断开。 */
function refuse(daemon: MockDaemon, text: string, failure: OpenFailure = "unreachable"): void {
  refusals.set(daemon, new OpenError(text, failure));
  daemon.dropConnections();
}
const armRemote = ({ host }: Stage) => arm(host());
/** 打开另一台电脑的对话，连上以后断开。 */
async function dropRemote(s: Stage, text: string, failure?: OpenFailure): Promise<void> {
  await s.chat("检查移动端构建");
  await box(s);
  refuse(s.host(), text, failure);
}
const reconnecting = ({ t }: Stage) => t("connection.reconnecting", { name: "MacBook" });

/** 重连条后面跟着一种连不上的原因。 */
const dialError = (id: string, title: string, look: string, key: Parameters<Stage["t"]>[0], failure?: OpenFailure): DesignState => ({
  id, title, look, setup: armRemote,
  async open(s) {
    await dropRemote(s, s.t(key), failure);
    await s.see(s.t(key));
  },
});

/** 本机后台服务一直没能启动。 */
const notStarted = ({ local, t }: Stage) => {
  arm(local);
  refuse(local, t("main.daemonExit", { code: 1, detail: "无法打开数据库" }));
};

/** 换 Domo 的 Agent 到另一台电脑时失败。 */
const remoteRun = (id: string, title: string, look: string, code: string): DesignState => ({
  id, title, look,
  setup: ({ on }) => on("Handoff", { fail: code, message: "进程启动后立即退出" }),
  async open(s) {
    const domo = await sessionId(s, "Domo：官网改版");
    await s.chat(domo);
    const remote = await s.until(() => useApp.getState().hosts[LOCAL_HOST]!.remoteRuntimes.find(({ peerId }) => peerId === MACBOOK), "其他电脑的 Agent");
    await handoff(domo, remote.runtime.id, { peerId: MACBOOK });
    await s.see(s.t("error.handoff"));
  },
});

/** 取消交办时对方给出一种原因。 */
const peerError = (id: string, title: string, look: string, code: string): DesignState => ({
  id, title, look,
  setup: ({ on }) => on("CancelDelegation", { fail: code }),
  async open(s) {
    const chat = await sessionId(s, "跨机委派（卡片状态）");
    await s.chat(chat);
    await box(s);
    await cancelDelegation(chat, "demo");
    await s.see(s.t("error.cancelDelegation"));
  },
});

/** 停在“停止失败”上，reason 是下面那行原因。 */
const stopFailed = (id: string, title: string, look: string, reason: (s: Stage) => string): DesignState => ({
  id, title, look,
  setup: (s) => s.on("CancelTurn", { fail: "Internal", message: reason(s) }),
  async open(s) {
    await s.chat(running(s, "生成更新说明"));
    await s.click("button", s.t("composer.stop"));
    await s.see(s.t("error.stop"));
  },
});

/** 有 count 件事等处理，侧栏收起。 */
const badge = (id: string, title: string, look: string, count: number): DesignState => ({
  id, title, look,
  setup({ talk }) {
    for (let i = 1; i <= count; i++) talk(`清理缓存 ${i}`, (it) => it.approve({ tool: { command: "rm -rf dist" } }));
  },
  async open({ find, t, until }) {
    useShell.setState({ open: false });
    const tasks = await find("button", t("sidebar.tasks"));
    await until(() => tasks.querySelector("[data-badge]"), "角标");
  },
});

// —— 通知 Toast ——

const toasts: DesignState[] = [
  {
    id: "input-toast-generic", title: "错误提示的样子", look: "两条红边提示叠在一起，带关闭，一条能展开详情",
    setup: ({ on }) => on("SteerTurn", { fail: "SteerUnconfirmed", message: "Agent 没有确认收到" }),
    async open(s) {
      await steer(s);
      await s.see(s.t("error.steerUnconfirmed"));
      toastError(s.t("error.listSessions"), "读取超时");
    },
  },
  {
    id: "input-toast-generic-detail", title: "错误提示展开详情", look: "提示里展开一块等宽字的原因，超高可以滚动",
    setup: ({ on }) => on("SteerTurn", { fail: "SteerUnconfirmed", message: "Agent 进程没有应答。\n已等待 30 秒。\n进程编号 4821，退出码未知。\n日志：~/.tenon/logs/runtime.log" }),
    async open(s) {
      await steer(s);
      await s.click("button", s.t("common.details"));
    },
  },
  {
    id: "input-toast-send", title: "发送失败", look: "右上提示发送失败，写的内容还在输入框里",
    setup: ({ on }) => on("SendTurn", { delay: 300, fail: "RuntimeFailed", message: "Agent 没有响应" }),
    async open(s) {
      await s.chat("核对开发流程");
      await send(s, "再跑一遍测试");
      await s.see(s.t("error.send"));
    },
  },
  {
    id: "input-queue-steer-failed", title: "插话失败改排队", look: "提示没能插话，那句话排进输入框上方的队列",
    setup: ({ on }) => on("SteerTurn", { fail: "RuntimeFailed", message: "Agent 现在不接收插话" }),
    async open(s) {
      await steer(s);
      await s.see(s.t("queue.steerFailed"));
    },
  },
  {
    id: "input-queue-steer-unconfirmed", title: "插话不知送没送到", look: "提示让你核对，内容放回输入框，带详情",
    setup: ({ on }) => on("SteerTurn", { fail: "SteerUnconfirmed", message: "Agent 没有确认收到" }),
    async open(s) {
      await steer(s);
      await s.see(s.t("error.steerUnconfirmed"));
    },
  },
  {
    id: "input-queue-send-failed", title: "排队内容没发出", look: "提示没能发出，内容仍在队列里并暂停",
    setup: ({ on }) => on("SendTurn", { fail: "RuntimeFailed", message: "Agent 没有响应" }),
    async open(s) {
      const id = done(s, "给导出功能加进度条");
      await s.chat(id);
      await box(s);
      updateOutbox(id, () => ({ items: [{ id: crypto.randomUUID(), text: "做完后跑一遍测试", mentions: [] }], paused: true }));
      await s.click("button", s.t("queue.resume"));
      await s.see(s.t("queue.sendFailed"));
    },
  },
  {
    id: "input-toast-stop", title: "停止失败", look: "右上提示没能停下，对话还在进行",
    setup: ({ on }) => on("CancelTurn", { fail: "Internal", message: "Agent 进程没有应答" }),
    async open(s) {
      await s.chat(running(s, "生成更新说明"));
      await s.click("button", s.t("composer.stop"));
      await s.see(s.t("error.stop"));
    },
  },
  {
    id: "input-toast-permission", title: "权限不足", look: "发送失败的提示里写权限不足和原因",
    setup: ({ on }) => on("SendTurn", { fail: "PermissionDenied", message: "这台设备只能查看" }),
    async open(s) {
      await sendIn(s);
      await s.see(s.t("error.send"));
    },
  },
  {
    id: "input-attach-missing", title: "发送时附件找不到", look: "提示移除失效的附件或重新添加",
    setup: ({ on }) => on("SendTurn", { fail: "AttachmentNotFound" }),
    async open(s) {
      await attach(s, textFile("线上日志.txt"));
      await s.sleep(500);
      await send(s, "看看这份日志里的报错");
      await s.see(s.t("file.missing"));
    },
  },
  {
    id: "input-attach-rejected", title: "文件被拒绝添加", look: "空文件、过大、读不了各弹一条提示",
    async open(s) {
      class Unreadable extends File {
        override slice(): Blob {
          return { arrayBuffer: () => Promise.reject(new Error("unreadable")) } as Blob;
        }
      }
      await attach(s, new File([], "空白记录.txt"), new File([new Uint8Array(21 * 1024 * 1024)], "完整录屏.mov"), new Unreadable(["目录"], "素材文件夹"));
      await s.see(s.t("file.unreadable"));
    },
  },
  {
    id: "input-attach-rejected-count", title: "附件超过上限", look: "放了 20 个之后，多出的提示超过数量",
    async open(s) {
      await attach(s, ...Array.from({ length: 21 }, (_, i) => textFile(`日志 ${i + 1}.txt`, 300 + i * 3)));
      await s.see(s.t("file.count"));
    },
  },
  {
    id: "input-attach-repeated", title: "重复的附件", look: "提示已添加过，同名和同内容的都列出来",
    async open(s) {
      await attach(s, textFile("改动说明.txt"));
      await s.sleep(500);
      await addFiles(s, textFile("改动说明.txt"), textFile("改动说明（副本）.txt"));
      await s.see(s.t("file.repeated"));
    },
  },
  {
    id: "input-attach-process-fail", title: "附件数据不完整", look: "附件变红并带重试，写着数据不完整",
    setup: ({ on }) => on("UploadAttachment", { result: { type: "AttachmentUpload", received: 0 } as never }),
    async open(s) {
      await attach(s, textFile("线上日志.txt", CHUNK));
      await s.see(s.t("file.invalidData"));
    },
  },
  {
    id: "input-attach-old-daemon", title: "旧版本不支持附件", look: "粘贴文件后提示要先更新",
    setup: ({ local }) => { local["options"].features!.attachments = false; },
    async open(s) {
      // 这时添加按钮是灰的，走粘贴进来的那条路。
      await s.chat(done(s, "分析线上日志"));
      await box(s);
      attachFiles(useApp.getState().selectedId!, [textFile("线上日志.txt")]);
      await s.see(s.t("client.upgrade"));
    },
  },
  {
    id: "input-place-attach-stayed", title: "附件没带过来", look: "换了电脑，提示附件还留在原来的草稿里",
    async open(s) {
      newDraft();
      await addFiles(s, textFile("改动说明.txt"));
      await write(s, "照这份说明改");
      await s.sleep(500);
      moveDraft(s.hostId(s.host()));
      await s.see(s.t("attach.stayed"));
    },
  },
  {
    id: "input-assistant-refresh-fail", title: "刷新 Agent 失败", look: "Agent 浮层里点刷新后，右上提示刷新失败",
    setup: ({ on }) => on("RefreshRuntime", { fail: "RuntimeFailed", message: "启动超时：10 秒内没有响应" }),
    async open(s) {
      newDraft();
      (await s.until(() => document.querySelector<HTMLElement>("button[data-harness]"), "Agent 按钮")).click();
      await s.click("menuitemradio", "grok/personal");
      await s.click("button", s.t("common.refresh"), { nth: 0 });
      await s.see(s.t("common.refreshFailed"));
    },
  },
  {
    id: "input-context-failed", title: "整理对话失败", look: "右上提示没能整理对话，下面是原因",
    setup: ({ on }) => on("RefreshContext", { fail: "RuntimeFailed", message: "Agent 没有响应" }),
    async open(s) {
      await s.chat("Domo：跟进导出功能");
      await s.click("button", s.t("context.refresh"));
      await s.see(s.t("context.failed"));
    },
  },
  {
    id: "input-context-failed-busy", title: "Domo 忙，没能整理", look: "提示 Domo 还在忙，停下来再试",
    setup: ({ on }) => on("RefreshContext", { fail: "SessionBusy" }),
    async open(s) {
      await s.chat("Domo：跟进导出功能");
      await s.click("button", s.t("context.refresh"));
      await s.see(s.t("context.busy"));
    },
  },
  {
    id: "input-toast-handoff", title: "换 Agent 失败", look: "右上提示没能换 Agent，下面是原因",
    setup: ({ on }) => on("Handoff", { fail: "RuntimeFailed", message: "新的 Agent 启动失败" }),
    async open(s) {
      const domo = await sessionId(s, "Domo：官网改版");
      await s.chat(domo);
      await box(s);
      await handoff(domo, "rt-codex");
      await s.see(s.t("error.handoff"));
    },
  },
  remoteRun("input-remote-run-errors", "远程 Agent 没开启", "换到另一台电脑的 Agent 失败，提示还没开启", "RemoteExecutionDisabled"),
  remoteRun("input-remote-run-errors-login", "远程 Agent 未登录", "提示要去那台电脑上登录", "RuntimeNotLoggedIn"),
  remoteRun("input-remote-run-errors-start", "远程 Agent 启动失败", "提示那台电脑上启动失败，带原因", "CodexRemoteFailed"),
  {
    id: "input-toast-unattended", title: "自动放行开关失败", look: "右上提示没能开启自动放行",
    setup: ({ on }) => on("SetUnattended", { fail: "Internal", message: "写入对话记录时出错" }),
    async open(s) {
      const id = done(s, "给导出功能加进度条");
      await s.chat(id);
      await box(s);
      await setUnattended(id, true);
      await s.see(s.t("error.unattendedOn"));
    },
  },
  {
    id: "input-toast-delegation", title: "交办和审批设置失败", look: "取消交办、改交办工具、改审批各弹一条",
    setup({ on }) {
      for (const command of ["CancelDelegation", "SetGlobalDelegationTools", "SetAgentApproval"] as const) on(command, { fail: "Internal", message: "磁盘空间不足，没能保存" });
    },
    async open(s) {
      const chat = await sessionId(s, "跨机委派（卡片状态）");
      await s.chat(chat);
      await box(s);
      await cancelDelegation(chat, "demo");
      await setGlobalDelegationTools(LOCAL_HOST, false);
      await setAgentApproval(LOCAL_HOST, { sessions: true });
      await s.see(s.t("error.setAgentApproval"));
    },
  },
  peerError("input-net-peer-errors", "对方电脑离线", "取消交办失败，提示那台电脑不在线", "TargetOffline"),
  peerError("input-net-peer-errors-project", "对方没有这个项目", "取消交办失败，提示要在那台电脑上添加项目", "RemoteProjectMissing"),
  {
    id: "input-shell-enable-domo-toast", title: "Domo 已启用", look: "成功提示引导起名，新建 Domo 弹窗已打开",
    async open(s) {
      await enableDomo(s);
      await s.find("dialog", s.t("app.newSuperAgent"));
      await s.see(s.t("app.agentEnabled"));
    },
  },
  {
    id: "input-shell-enable-domo-fail", title: "启用 Domo 失败", look: "右上提示插件没启用成功",
    setup: ({ on }) => on("SetPluginEnabled", { fail: "Internal", message: "插件进程启动失败" }, { enabled: true }),
    async open(s) {
      await enableDomo(s);
      await s.see(s.t("plugin.enableFailed"));
    },
  },
  {
    id: "input-toast-agent-create", title: "Domo 只建好一部分", look: "进了新 Domo 的对话，提示角色说明没保存",
    setup: ({ on }) => on("SetSuperAgentSettings", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
    async open(s) {
      const pluginId = await domoPlugin(s);
      await createSuperAgent(LOCAL_HOST, { runtimeId: "rt-claude", title: "发布管家", plugins: [{ pluginId }] }, { roleInstructions: "负责每周的版本发布。" });
      await s.see(s.t("agent.createPartial"));
    },
  },
  {
    id: "input-toast-hand-to-agent", title: "交给 Agent 失败", look: "进了新对话，右上提示没能交给 Agent",
    setup: ({ on }) => on("SendTurn", { fail: "RuntimeFailed", message: "Agent 没有响应" }),
    async open(s) {
      await s.until(() => useApp.getState().hosts[LOCAL_HOST]!.runtimes.length, "Agent 列表");
      await handUpdateFailureToAgent(LOCAL_HOST, s.local.runtime("rt-codex"), "rt-claude", "npm error code EACCES");
      await s.see(s.t("error.handToAgent"));
    },
  },
  {
    id: "input-toast-draft-gone", title: "草稿的项目被移除", look: "提示项目已不存在，草稿换到了别的项目",
    async open(s) {
      newDraft();
      await box(s);
      setDraft({ projectId: "p-tenon-ui" });
      await write(s, "调整按钮的间距");
      useShell.setState({ removingProject: { hostId: LOCAL_HOST, projectId: "p-tenon-ui" } });
      await s.click("button", s.t("project.remove"));
      await s.see(s.t("composer.draftProjectGone"));
    },
  },
  {
    id: "input-toast-list-fail", title: "启动时读取失败", look: "打开应用后叠着几条读取失败的提示",
    setup({ local, on }) {
      local["options"].features!.peerBinding = true;
      for (const command of ["ListPlugins", "ListRemoteRuntimes", "ListPeers", "GetPeerIdentity"] as const) on(command, { fail: "Internal", message: "读取超时" }, {}, local);
    },
    open: ({ see, t }) => see(t("error.readPeers")),
  },
  {
    id: "input-conn-hosts-failed", title: "读不出已配对电脑", look: "打开应用后提示读不到已配对的电脑",
    async open(s) {
      // 演示数据不经过这条读取，直接弹同一条提示。
      await box(s);
      toastError(s.t("connection.hostsFailed"));
      await s.see(s.t("connection.hostsFailed"));
    },
  },
  {
    id: "input-sidebar-peer-needs-upgrade", title: "暂时不能向它交办", look: "连上了另一台电脑，提示要升级才能交办",
    async open(s) {
      // 演示时不走配对后的登记，直接弹同一条提示。
      await box(s);
      toastError(s.t("host.peerUpgrade", { name: "MacBook" }), s.t("host.peerUpgradeDetail"));
      await s.see(s.t("host.peerUpgradeDetail"));
    },
  },
  {
    id: "input-sidebar-peer-needs-upgrade-bind", title: "交办登记失败", look: "提示没能和另一台电脑建立交办，带原因",
    async open(s) {
      await box(s);
      toastError(s.t("host.bindFailed", { name: "MacBook" }), s.t("peerError.PeerIdentityMismatch"));
      await s.see(s.t("peerError.PeerIdentityMismatch"));
    },
  },
  {
    id: "input-sidebar-duplicate", title: "两台电脑对话撞号", look: "打开对话时提示无法安全打开",
    async open(s) {
      const id = done(s, "给导出功能加进度条");
      await s.chat(id);
      await box(s);
      loadSession(id, s.hostId(s.host()));
      await s.see(s.t("host.duplicateSession"));
    },
  },
  {
    id: "input-pair-offer-copy-fail", title: "复制邀请失败", look: "右上提示复制失败，让你手动选中复制",
    setup({ local }) {
      local["lanEnabled"] = true;
      navigator.clipboard.writeText = () => Promise.reject(new Error("denied"));
    },
    async open(s) {
      s.settings("computers");
      await s.click("button", s.t("network.generate"));
      await s.click("button", s.t("host.copyLink"));
      await s.see(s.t("host.copyManually"));
    },
  },
  {
    id: "input-net-errors", title: "局域网状态查不到", look: "打开应用后提示局域网状态读取失败",
    setup: ({ on }) => on("GetLanStatus", { fail: "Internal", message: "读取局域网设置时出错" }),
    open: ({ see, t }) => see(t("error.lanStatus")),
  },
  {
    id: "input-net-errors-routes", title: "新地址没存下来", look: "提示另一台电脑的新地址保存失败",
    async open(s) {
      // 演示连接不会推送新地址，直接弹同一条提示。
      await box(s);
      toastError(s.t("error.saveRoutes"), "磁盘空间不足");
      await s.see(s.t("error.saveRoutes"));
    },
  },
  stopFailed("input-conn-client-errors", "失败原因：连接断了", "停止失败，原因写连接已断开和具体缘由", ({ t }) => t("client.lost", { reason: t("main.daemonClosed") })),
  stopFailed("input-conn-client-errors-large", "失败原因：内容过大", "停止失败，原因写内容超过上限", ({ t }) => t("client.tooLarge")),
  {
    id: "input-conn-client-errors-none", title: "还没连上就操作", look: "提示还没连上后台服务",
    async open(s) {
      await box(s);
      openSession("missing");
      await s.see(s.t("error.noClient"));
    },
  },
  {
    id: "input-conn-old-peer", title: "对方版本过旧", look: "另一台电脑上做操作，提示去“设置 → 更新”",
    setup: ({ host }) => { host()["options"].features!.contextRefresh = false; },
    async open(s) {
      await s.chat("检查移动端构建");
      await box(s);
      const id = useApp.getState().selectedId!;
      await refreshContext(id);
      await s.see(s.t("client.upgrade"));
    },
  },
];

// —— 顶栏与导航 ——

let blankId = "";

const nav: DesignState[] = [
  {
    id: "input-shell-new-menu", title: "更多新建方式", look: "左栏新建下的小箭头展开：新对话和 Domo",
    async open({ click, find, t }) {
      await click("button", t("app.newMore"));
      await find("menu");
    },
  },
  badge("input-shell-needs-badge", "待处理数量角标", "侧栏收起后，任务按钮上带橙色数字", 3),
  badge("input-shell-needs-badge-max", "角标超过 99", "侧栏收起后，任务按钮上写 99+", 100),
  {
    id: "input-shell-unattended", title: "自动放行标记", look: "对话顶栏出现“自动放行”胶囊",
    async open({ chat, see, t }) {
      await chat("导出报告（MCP 表单与网址）");
      await see(t("app.unattended"));
    },
  },
  {
    id: "input-shell-remote-pill", title: "用另一台电脑的登录", look: "顶栏胶囊写着在 MacBook 上运行",
    async open({ chat, see, t }) {
      await chat("在 MacBook 上修复登录页暗色样式");
      await see(t("remote.runningOn", { where: "MacBook" }));
    },
  },
  {
    id: "input-shell-topic-bar", title: "话题顶栏", look: "标题前面是所属 Domo 的链接，点了回到主对话",
    async open(s) {
      await s.chat("图标风格");
      await s.find("button", "Domo：官网改版", { in: await s.until(() => document.querySelector<HTMLElement>("h1[title='图标风格']")?.parentElement, "话题标题") });
    },
  },
  {
    id: "input-unnamed-session", title: "未命名对话", look: "顶栏和左栏的标题位置写着“未命名对话”",
    setup: ({ talk }) => { blankId = talk("帮我看看这个项目", undefined, { session: { title: undefined } }); },
    async open(s) {
      await s.chat(blankId);
      await s.see(s.t("common.unnamedSession"));
    },
  },
  {
    id: "input-cli-update-task", title: "让 Agent 排查更新失败", look: "新对话里已经发出带报错内容的分析请求",
    async open(s) {
      await s.until(() => useApp.getState().hosts[LOCAL_HOST]!.runtimes.length, "Agent 列表");
      await handUpdateFailureToAgent(LOCAL_HOST, s.local.runtime("rt-codex"), "rt-claude", "npm error code EACCES\nnpm error path /usr/local/lib/node_modules");
      selectSession(useApp.getState().selectedId);
      await s.see("EACCES");
    },
  },
];

// —— 连接状态 ——

const connection: DesignState[] = [
  {
    id: "input-conn-connecting", title: "正在连接电脑", look: "顶部条带转圈",
    setup: ({ link, host }) => link(host(), "connecting"),
    async open({ hostId, host, see, t }) {
      newDraft({ hostId: hostId(host()) });
      await see(t("connection.connecting", { name: "MacBook" }));
    },
  },
  {
    id: "input-conn-reconnecting", title: "断线重连中", look: "顶部条带写与 MacBook 断开、正在重连，可看详情", setup: armRemote,
    async open(s) {
      await dropRemote(s, s.t("main.dial.unreachable"));
      await s.see(reconnecting(s));
    },
  },
  {
    id: "input-conn-details", title: "连接详情弹窗", look: "弹窗里用等宽字写着底层原因", setup: armRemote,
    async open(s) {
      await dropRemote(s, s.t("main.dial.unreachable"));
      await s.click("button", s.t("connection.details"));
      await s.find("dialog", s.t("connection.detailsTitle"));
    },
  },
  {
    id: "input-conn-not-started", title: "后台服务没能启动", look: "红条带“重试”和“查看原因”，页面没有内容",
    setup: notStarted,
    open: ({ see, t }) => see(t("connection.notStarted")),
  },
  {
    id: "input-conn-not-started-why", title: "查看没启动的原因", look: "弹窗里写后台服务退出和退出码",
    setup: notStarted,
    async open(s) {
      await s.click("button", s.t("connection.why"));
      await s.find("dialog", s.t("connection.detailsTitle"));
    },
  },
  {
    id: "input-conn-rejected", title: "版本不兼容", look: "红条说明后台服务和 App 的版本对不上",
    setup: ({ link, local }) => link(local, "incompatible"),
    open: ({ see, t }) => see(t("client.versionMismatch")),
  },
  {
    id: "input-conn-rejected-revoked", title: "对方拒绝连接", look: "红条说明 MacBook 拒绝了连接和原因", setup: armRemote,
    async open(s) {
      await dropRemote(s, s.t("main.unknownClient"), "rejected");
      await s.see(s.t("connection.rejected", { name: "MacBook" }));
    },
  },
  dialError("input-conn-dial-errors", "连不上那台电脑", "重连条后面写连不上的原因，长了会截断", "main.dial.unreachable"),
  dialError("input-conn-dial-errors-offline", "那台电脑不在线", "重连条写电脑不在线", "main.dial.offline", "offline"),
  dialError("input-conn-dial-errors-relay", "连不上 relay", "重连条写连不上中转服务器", "main.dial.relayUnreachable", "relayUnreachable"),
  dialError("input-conn-dial-errors-limited", "relay 限流", "重连条写中转服务器限制了连接次数", "main.dial.relayLimited", "relayLimited"),
  dialError("input-conn-dial-errors-version", "relay 版本不合", "重连条写中转服务器版本不兼容", "main.dial.relayUnsupported", "relayUnsupported"),
  dialError("input-conn-dial-errors-handshake", "握手失败", "重连条写没能完成连接验证", "main.dial.handshake", "handshake"),
  dialError("input-conn-transport-errors", "对方服务更新中", "重连条写那台电脑的后台服务正在更新", "main.daemonUpdating", "updating"),
];

export default [
  { title: "通知 Toast", states: toasts },
  { title: "顶栏与导航", states: nav },
  { title: "连接状态", states: connection },
] satisfies StateGroup[];
