// 总管演示：两个总管各有自己的任务面板，任务分在两台电脑上，覆盖全部状态；第二个总管带交回摘要的委派卡片。
import { delegationItemStatus, type Delegation, type DelegationItem, type PluginViewContent, type PluginViewItem } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

const text = (zh: string, en: string) => ({ zh, en });

const STATUS = {
  you: { status: text("等你", "Needs you"), tone: "waiting" },
  agent: { status: text("等 Domo", "With Domo") },
  running: { status: text("进行中", "In progress"), tone: "running" },
  error: { status: text("出错", "Error"), tone: "error" },
  done: { status: text("完成", "Done"), tone: "success" },
  cancelled: { status: text("已取消", "Cancelled") },
} satisfies Record<string, Pick<PluginViewItem, "status" | "tone">>;

const list = (needs: PluginViewItem[], tasks: PluginViewItem[], finished: PluginViewItem[], todo: PluginViewItem[] = []): PluginViewContent => ({
  type: "list",
  groups: [
    { id: "needs", title: text("等你决定", "Needs your decision"), empty: text("没有需要你决定的事", "Nothing needs your decision") },
    { id: "todo", title: text("未开始", "Not started") },
    { id: "tasks", title: text("进行中", "In progress"), empty: text("没有正在进行的任务", "No tasks in progress") },
    { id: "finished", title: text("已结束", "Finished"), collapsed: true },
  ],
  items: [
    ...needs.map((item) => ({ ...item, group: "needs", tone: "waiting" as const })),
    ...todo.map((item) => ({ ...item, group: "todo", status: text("未开始", "Not started"), actions: ["cancel"] })),
    ...tasks.map((item) => ({ ...item, group: "tasks" })), ...finished.map((item) => ({ ...item, group: "finished" })),
  ],
  ...(needs.length ? { badge: String(needs.length) } : {}),
});

const at = (minutes: number) => ({ updatedAt: Date.now() - minutes * 60_000 });
const session = (sessionId: string, peerId?: string) => ({ link: { type: "session" as const, sessionId, peerId } });
const local = { projectId: "p-tenon", runtimeId: "rt-codex" };

/** 第一个总管：一项审批在 macbook 上等你，处理后面板跟着变。返回处理完时调用的函数。 */
export function seedBoard(d: MockDaemon, agent: string, review: string, device: { peerId: string; sessionId: string }): () => void {
  const there = { place: { peerId: device.peerId, projectId: "p-tenon", runtimeId: "rt-codex" } };
  const install = { id: "device", title: text("真机安装测试", "Test the install on a real phone"), ...there, ...session(device.sessionId, device.peerId) };
  const show = (waiting: boolean) => d.setPluginView("super-agent", "board", list(
    waiting ? [{ ...install, id: "need", title: text("是否批准：运行 pnpm device:install", "Approve: run pnpm device:install"), detail: install.title, ...at(3) }] : [],
    [
      { ...install, ...STATUS[waiting ? "you" : "running"], ...at(waiting ? 3 : 0) },
      { id: "migrate", title: text("运行数据库迁移", "Run the database migration"), ...STATUS.agent, place: local, ...at(8), ...session(review) },
      { id: "check", title: text("核对测试命令", "Check the test commands"), detail: text("README 已核对，正在跑测试。", "The README is checked. Tests are running."),
        ...STATUS.running, place: { projectId: "p-site", runtimeId: "rt-claude" }, ...at(12), ...session(agent) },
      { id: "package", title: text("构建安装包并检查签名、公证和自动更新", "Build the installer and check signing, notarization and automatic updates"),
        detail: text("额度用完了", "Usage limit reached"), ...STATUS.error, ...there, ...at(95), ...session(agent) },
    ],
    [
      { id: "changelog", title: text("整理更新日志", "Tidy up the changelog"), detail: text("按版本合并了 14 条。", "Merged 14 entries by version."), ...STATUS.done, place: local, ...at(200), ...session(agent) },
      { id: "compat", title: text("检查旧版兼容", "Check older versions"), ...STATUS.cancelled, ...there, ...at(1500), ...session(agent) },
    ],
    [
      { id: "task/album", title: text("相册选图偶尔花屏", "The photo picker sometimes glitches"), detail: text("先查是哪几款手机，再定怎么修。", "Find out which phones do it before choosing a fix."), ...at(20), ...session(agent) },
      { id: "task/gap", title: text("对话顶部有一块空白", "Blank space at the top of the chat"), detail: text("没有标题时不留空行。", "Leave no empty row when there is no title."), ...at(20), ...session(agent) },
    ],
  ), agent);
  show(true);
  return () => show(false);
}

/** 第二个总管：派出的三件都已交回，分别是有遗留和决定的、做完的、没有提交摘要的。 */
export function seedRelease(d: MockDaemon, deviceId: string, peer: { peerId: string; sessionId: string }): void {
  const agent = d.createAgent("rt-claude", ["p-tenon"], { title: "Domo：准备 1.0 发布" }).id;
  d.startRun(agent);
  const { turn } = d.startTurn(agent, "把 1.0 发布前的检查分下去", undefined, false);
  const card = (id: string, task: string, summary: NonNullable<DelegationItem["receipt"]>["summary"], reply: string, fields: Partial<Delegation> = {}) => {
    const child = fields.childSessionId ?? d.createSession("p-tenon", "rt-codex", {
      title: "受托：" + task, titleSource: "delegation", delegatedFrom: { sessionId: agent, delegationId: id },
    }).id;
    if (!fields.childSessionId) {
      d.startRun(child);
      const work = d.startTurn(child, task, undefined, false).turn;
      d.append(child, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: work.id, status: "completed", text: reply } });
      d.endTurn(child, work.id, "completed");
    }
    const delegation: Delegation = {
      type: "Delegation", id, rootSessionId: agent, parentSessionId: agent, childSessionId: child, depth: 1, deviceId, runtimeId: "rt-codex",
      projectId: "p-tenon", state: "completed", permissionMode: "auto", revision: 1, ...fields,
    };
    d.append(agent, { type: "ItemAdded", item: {
      type: "delegation", id: d.id("work"), turnId: turn.id, status: delegationItemStatus(delegation.state), task, notification: "steer", delegation,
      receipt: { turnId: "t1", revision: 1, status: "completed", text: reply, deliveredToTurnId: turn.id, ...(summary && { summary }) },
    } });
  };
  const decision = "从 0.9 升级后，任务和设置都保留了。还缺 0.8 的安装包，没法验证更早的版本。\n先给 0.9 用户发内测版，还是等补齐测试再一起发？";
  card("dl-upgrade", "检查从 0.9 升级是否丢数据", {
    submitted: true, outcome: "partial", text: "升级后任务和设置都在。0.8 及更早的版本没有测，手上没有旧安装包。",
    openIssues: ["0.8 升级没有验证", "升级时没有进度提示"], decision,
  }, "## 检查过程\n\n1. 装 0.9，建 20 个任务。\n2. 覆盖安装 1.0。\n3. 逐个打开核对，全部完整。");
  card("dl-phone", "在手机上过一遍主要流程", { submitted: true, outcome: "done", text: "登录、新建任务和通知都正常。" }, "主要流程都走了一遍，没有发现问题。",
    { deviceId: "MacBook", targetPeerId: peer.peerId, childSessionId: peer.sessionId, parentDeviceId: deviceId, rootDeviceId: deviceId });
  const reply = "官网下载页已经核对。".repeat(30);
  card("dl-site", "核对官网下载页", { submitted: false, text: reply.slice(0, 200) + "…" }, reply);
  d.append(agent, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: turn.id, status: "completed", text: "三项检查都回来了，发布方式要你定。" } });
  d.endTurn(agent, turn.id, "completed");
  const upgrade = text("检查从 0.9 升级", "Check the upgrade from 0.9");
  d.setPluginView("super-agent", "board", list(
    [{ id: "need", title: text(decision, "Upgrading from 0.9 kept all tasks and settings. We’re missing the 0.8 installer.\nSend a beta to 0.9 users now or wait until we finish testing older versions?"),
      detail: upgrade, actions: ["cancel"], place: local, ...at(5), ...session(agent) }],
    [{ id: "upgrade", title: upgrade, detail: text("升级后任务和设置都在。0.8 及更早的版本没有测。", "Tasks and settings survive the upgrade. 0.8 and earlier were not tested."), ...STATUS.you, place: local, ...at(5), ...session(agent) }],
    [{ id: "phone", title: text("在手机上过一遍主要流程", "Walk through the main flows on a phone"), detail: text("登录、新建任务和通知都正常。", "Sign-in, new tasks and notifications all work."),
      ...STATUS.done, place: { peerId: peer.peerId, ...local }, ...at(40), ...session(peer.sessionId, peer.peerId) }],
  ), agent);
}
