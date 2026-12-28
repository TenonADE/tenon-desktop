// 对话页的演示，在任意对话里发出对应的话就能看到。
import { delegationItemStatus, type Delegation, type DelegationItem, type ReasoningItem, type Session, type ToolItem, type Turn } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

/** 回复里的对话链接：派出的任务各是一种状态，其中一件在另一台电脑上，一件过一会儿做完。 */
function linkDemo(d: MockDaemon, parent: string, turn: Turn, macbook: MockDaemon, peerId: string): void {
  const { projectId, runtimeId } = d.sessions.get(parent)!.session;
  const create = (title: string, extra: Partial<Session> = {}) => {
    const { id } = d.createSession(projectId, runtimeId, { title, ...extra });
    d.startRun(id);
    return id;
  };
  const card = (id: string, task: string, state: Delegation["state"], fields: Partial<Delegation> = {}, extra: Partial<DelegationItem> = {}) => {
    const childSessionId = fields.childSessionId ?? create(task, { titleSource: "delegation", delegatedFrom: { sessionId: parent, delegationId: id } });
    const delegation: Delegation = {
      type: "Delegation", id, rootSessionId: parent, parentSessionId: parent, childSessionId, depth: 1, deviceId: "dev-local", runtimeId,
      projectId, state, permissionMode: "auto", revision: 0, ...fields,
    };
    const item: DelegationItem = {
      type: "delegation", id: d.id("work"), turnId: turn.id, status: delegationItemStatus(state), task, notification: "after_turn", delegation, ...extra,
    };
    d.append(parent, { type: "ItemAdded", item });
    return item;
  };
  const running = card("link-tests", "核对测试命令", "running");
  card("link-migrate", "运行数据库迁移", "awaiting_input");
  const receipt = (text: string): Partial<DelegationItem> => ({ receipt: { turnId: "t1", revision: 1, status: "completed", text } });
  card("link-docs", "核对安装步骤", "completed", { revision: 1 }, receipt("安装步骤和 package.json 一致。"));
  card("link-package", "构建安装包并检查签名、公证和自动更新，再把结果整理成一份说明", "failed");
  const phone = [...macbook.sessions.values()].find(({ session }) => session.title === "受托：真机安装测试")!.session.id;
  card("link-phone", "真机安装测试", "running", { targetPeerId: peerId, deviceId: "MacBook", runtimeId: "rt-codex", childSessionId: phone });
  const other = create("整理更新日志");
  d.endTurn(other, d.startTurn(other, "按版本整理更新日志", undefined, false).turn.id, "completed");
  d.append(parent, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: turn.id, status: "completed", text: [
    "五件事都派出去了，做完我来汇总：",
    "- [核对测试命令](tenon://delegation/link-tests) 跑完就能合并。\n- [运行数据库迁移](tenon://delegation/link-migrate) 要你先点头。\n" +
      "- [核对安装步骤](tenon://delegation/link-docs) 没有发现问题。\n- [构建安装包并检查签名、公证和自动更新，再把结果整理成一份说明](tenon://delegation/link-package) 额度用完了。\n" +
      "- [真机安装测试](tenon://delegation/link-phone) 在 MacBook 上。",
    `之前的 [整理更新日志](tenon://session/${other}) 也可以参考，[已经删掉的对话](tenon://session/gone) 打不开了。`,
  ].join("\n\n") } });
  d.endTurn(parent, turn.id, "completed");
  setTimeout(() => d.append(parent, { type: "ItemUpdated", item: {
    ...running, ...receipt("测试命令都能跑通。"), status: "completed", delegation: { ...running.delegation, state: "completed", revision: 1 },
  } }), 5000);
}

/** 回复结束后后台命令还在跑，过一会儿结束。 */
function backgroundDemo(d: MockDaemon, sessionId: string, turn: Turn): void {
  d.append(sessionId, { type: "ItemAdded", item: {
    type: "agentMessage", id: d.id("msg"), turnId: turn.id, status: "completed", text: "完整构建放到后台跑了，大约要几分钟，跑完我再说结果。",
  } });
  d.update(sessionId, { ...d.sessions.get(sessionId)!.session, background: true });
  d.endTurn(sessionId, turn.id, "completed");
  setTimeout(() => {
    const { background: _, ...session } = d.sessions.get(sessionId)!.session;
    d.update(sessionId, session);
  }, 5000);
}

/** 新建一个空对话，和一个第一次加载失败的对话。 */
function blankDemo(d: MockDaemon, sessionId: string, turn: Turn): void {
  const { projectId, runtimeId } = d.sessions.get(sessionId)!.session;
  const empty = d.createSession(projectId, runtimeId, { title: "空对话", updatedAt: Date.now() }).id;
  d.startRun(empty);
  const broken = d.createSession(projectId, runtimeId, { title: "加载失败的对话", updatedAt: Date.now() }).id;
  d.startRun(broken);
  d.loadFailures.set(broken, "读取会话日志失败：database is locked");
  const { id } = d.startTurn(broken, "看一下日志", undefined, false).turn;
  d.append(broken, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: id, status: "completed", text: "日志里没有报错。" } });
  d.endTurn(broken, id, "completed");
  d.endTurn(sessionId, turn.id, "completed");
}

/** 过程行：带 shell 外壳的长命令、有标题和正文的思考、一条失败的命令，最后是单独一步思考。 */
function stepsDemo(d: MockDaemon, sessionId: string, { id: turnId }: Turn): void {
  let at = Date.now() - 90_000;
  const add = (seconds: number, item: Omit<ToolItem, "id" | "turnId"> | Omit<ReasoningItem, "id" | "turnId">) => {
    d.append(sessionId, { type: "ItemAdded", item: { ...item, id: d.id("step"), turnId, startedAt: at, endedAt: at += seconds * 1000 } });
  };
  const think = (seconds: number, text: string) => add(seconds, { type: "reasoning", status: "completed", text });
  const run = (seconds: number, command: string, output: string, exitCode = 0, cwd?: string) => add(seconds, {
    type: "tool", kind: "execute", title: command, command, output, exitCode, status: exitCode ? "failed" : "completed",
    rawInput: null, locations: [], content: [], ...(cwd && { cwd }),
  });
  const say = (text: string) => d.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId, status: "completed", text } });
  think(3, "**Managing local branch integration**");
  run(7, "/opt/homebrew/bin/zsh -lc 'set -e -o pipefail\nexport PATH=\"$HOME/bin:$PATH\"\nT=$HOME/tasks\nfor d in . desktop; do git -C \"$d\" status --short; done\n\"$T/task.sh\" new'",
    "$ tsc -p ts/tsconfig.json\n~/tasks/feat-steps\n", 0, "/tmp/tasks");
  think(6, "**Fitting the time label**\n\n时间和名称挤在同一行，放不下时把**时间**换到下一行。");
  run(41, "flutter test", "00:38 +11 -1: Some tests failed.\n", 1);
  say("窄屏菜单已经改好。");
  think(4, "**核对测试改动**");
  say("两处都核对过了。");
  d.endTurn(sessionId, turnId, "completed");
}

const DEMOS = { 演示对话链接: linkDemo, 演示后台命令: backgroundDemo, 演示空白对话: blankDemo, 演示过程行: stepsDemo };

/** 这句话对应一段演示时播放它，返回 true。新建的对话要先等 Agent 启动。 */
export function playChatDemo(d: MockDaemon, sessionId: string, turn: Turn, macbook: MockDaemon, peerId: string): boolean {
  const demo = Object.entries(DEMOS).find(([name]) => turn.text.includes(name))?.[1];
  if (demo) setTimeout(() => demo(d, sessionId, turn, macbook, peerId), 1000);
  return !!demo;
}
