// 三种置顶、稍后提醒和分组连两台模拟 daemon：命令发给谁、旧 daemon 怎么降级、到期后怎么变。
import type { Command, PeerFeatures, Session } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import type { Route } from "../../shared/bridge";
import { continueIds } from "../components/home";
import { toastManager } from "../components/ui/toast";
import { byActivity } from "../lib/sidebar-groups";
import { commandError, MockDaemon, type CommandHandlers } from "../lib/mock/mock-daemon";
import type { TransportHandlers } from "../lib/transport";
import { archiveSessions, restoreSession, confirmArchiveSessions, tryArchiveSessions, chatsLeaving, groupMembers, markSessionsRead, moveProjects, newDraft, openSession, sendInput, setChatGroup, setDraft, setPage, setPin, snooze, startClients, stopClients, updateGroup } from "./actions";
import { setInput } from "./outbox";
import { startClock } from "./reminders";
import { useShell } from "./shell";
import { agentBehind, dispatchedBy, dispatcherOf, draftGroup, hasUnreadReply, joinableGroups, LOCAL_HOST, markRead, reminderOf, selectNeed, selectRowStatus, updateHost, updateSlice, useApp } from "./store";

const B = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
let local: MockDaemon;
let remote: MockDaemon;
const state = useApp.getState;

vi.mock("../lib/mock/scenario", () => ({
  createDemoHosts: () => [{ id: LOCAL_HOST, name: "本机", daemon: local }, { id: B, name: "B", daemon: remote }],
}));
vi.mock("../lib/port-transport", () => ({
  openPortTransport: async (hostId: string, handlers: TransportHandlers, route: Route) => (hostId === LOCAL_HOST ? local : remote).open(handlers, route),
}));

function machine(name: string, features: PeerFeatures, commands?: CommandHandlers) {
  return new MockDaemon({
    commands,
    projects: ["p", "q"].map((id) => ({ type: "Project", id, deviceId: name, name: id, path: `/${name}/${id}` })),
    runtimes: [{
      type: "Runtime", id: "r", deviceId: name, harness: "claude", accountId: "a", models: [],
      capabilities: {
        resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
        subSessions: false, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: false, fork: false,
        contextCompaction: false, imageInput: false, permissionModes: ["auto"],
      },
    }],
    device: { type: "Device", id: name, name },
    features: { sessionManagement: true, displaySettings: true, plugins: true, ...features },
  });
}

const requests = (daemon: MockDaemon, type: Command["type"]) => daemon.received.flatMap((message) =>
  message.type === "Request" && message.command.type === type ? [message.command] : []);
const sessionOf = (id: string) => state().sessions[id]?.session;

/** 两台电脑各有几个任务，返回它们的 ID，本机的在前。 */
async function start(mine: Partial<Session>[], theirs: Partial<Session>[] = [], features: PeerFeatures = { sessionOrganization: true }, commands?: CommandHandlers) {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  local = machine("A", { sessionOrganization: true, readSync: true }, commands);
  remote = machine("B", features);
  const ids = [...mine.map((extra) => local.createSession("p", "r", extra).id), ...theirs.map((extra) => remote.createSession("p", "r", extra).id)];
  startClients(true);
  await vi.waitFor(() => {
    expect(state().hosts[B]?.connection.status).toBe("open");
    expect(ids.every((id) => state().sessions[id])).toBe(true);
    expect(state().hosts.local.projects).toHaveLength(2);
  });
  return ids;
}

afterEach(() => {
  stopClients();
  useApp.setState({ now: Date.now(), selectedId: null, page: undefined });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function finish(daemon: MockDaemon, id: string, status: "completed" | "failed" = "completed") {
  daemon.startRun(id);
  daemon.endTurn(id, daemon.startTurn(id, "测试", undefined, false).turn.id, status);
  const seq = daemon.sessions.get(id)!.log.at(-1)!.seq;
  await vi.waitFor(() => expect(state().sessions[id]).toMatchObject({ stream: "live", lastTurn: { seq } }));
  return seq;
}

it("共享已读位置优先，缺省回落到本机；其他设备读过后回复和出错都不再待看", async () => {
  const [reply, failed] = await start([{}, {}]) as [string, string];
  const seq = await finish(local, reply);
  const errorSeq = await finish(local, failed, "failed");
  updateHost(LOCAL_HOST, { readSeq: { [reply]: seq } });
  expect(hasUnreadReply(state(), reply)).toBe(false);
  local.update(reply, { ...sessionOf(reply)!, readSeq: seq - 1 });
  await vi.waitFor(() => expect(hasUnreadReply(state(), reply)).toBe(true));
  expect(selectRowStatus(state(), reply)).toBe("unread");
  expect(selectNeed(state(), failed)).toBe("error");
  local.update(reply, { ...sessionOf(reply)!, readSeq: seq });
  local.update(failed, { ...sessionOf(failed)!, readSeq: errorSeq });
  await vi.waitFor(() => {
    expect(hasUnreadReply(state(), reply)).toBe(false);
    expect(selectRowStatus(state(), reply)).toBe("idle");
    expect(selectNeed(state(), failed)).toBeUndefined();
  });
  expect(state().reviewing).toBeUndefined();
});

it("自动已读用轮次结束序号，在途不重复，切走才离开待查看，也不覆盖较新记录", async () => {
  const [id, old] = await start([{}], [{}]) as [string, string];
  const seq = await finish(local, id);
  local.update(id, { ...sessionOf(id)!, title: "已改名" });
  await vi.waitFor(() => expect(state().sessions[id]!.cursor).toBeGreaterThan(seq));
  openSession(id);
  await Promise.all([markRead(id), markRead(id)]);
  await vi.waitFor(() => expect(sessionOf(id)?.readSeq).toBe(seq));
  expect(state().hosts.local.readSeq).toEqual({});
  expect(state().reviewing).toBe(id);
  await markRead(id);
  local.update(id, { ...sessionOf(id)!, readSeq: seq + 1 });
  await vi.waitFor(() => expect(sessionOf(id)?.readSeq).toBe(seq + 1));
  await markRead(id);
  expect(requests(local, "UpdateSession")).toEqual([{ type: "UpdateSession", sessionId: id, readSeq: seq }]);

  openSession(old);
  expect(state().reviewing).toBeUndefined();
  await finish(remote, old);
  await markRead(old);
  expect(state().hosts[B]!.readSeq[old]).toBe(state().sessions[old]!.cursor);
  expect(requests(remote, "UpdateSession")).toEqual([]);
});

it("断线和补推期间不标已读，追平同一轮后补发，即使本机有旧记录", async () => {
  const [id] = await start([{}]) as [string];
  const seq = await finish(local, id);
  openSession(id);
  updateHost(LOCAL_HOST, { readSeq: { [id]: seq } });
  local.setOnline(false);
  await vi.waitFor(() => expect(state().hosts.local.connection.status).toBe("reconnecting"));
  await markRead(id);
  local.setOnline(true);
  await vi.waitFor(() => expect(state().sessions[id]?.stream).toBe("live"));
  updateSlice(id, slice => ({ ...slice, stream: "listed" }));
  await markRead(id);
  expect(requests(local, "UpdateSession")).toEqual([]);
  updateSlice(id, slice => ({ ...slice, stream: "live" }));
  await markRead(id);
  expect(requests(local, "UpdateSession")).toMatchObject([{ sessionId: id, readSeq: seq }]);
  expect(state().reviewing).toBeUndefined();
});

it("自动写入失败静默保留未读，再看时重试", async () => {
  const [id] = await start([{}], [], {}, {
    UpdateSession: () => { throw commandError("Internal", "失败"); },
  }) as [string];
  await finish(local, id);
  openSession(id);
  const toast = vi.spyOn(toastManager, "add");
  await markRead(id);
  expect(hasUnreadReply(state(), id)).toBe(true);
  expect(state().reviewing).toBeUndefined();
  await markRead(id);
  expect(requests(local, "UpdateSession")).toHaveLength(2);
  expect(toast).not.toHaveBeenCalled();
  toast.mockRestore();
});

it("全部已读只取待查看顶层，清掉到期提醒和正在查看的行；跳过离线，部分失败只撤销成功项", async () => {
  const due = Date.now() - 60_000;
  const [opened, reminder, failed, pinned, waiting, child, offline] = await start([
    { readSeq: 1 }, { snoozedUntil: due }, {}, {}, {}, {},
  ], [{}]) as [string, string, string, string, string, string, string];
  const seq = await finish(local, opened);
  const next = await finish(local, reminder);
  await Promise.all([failed, pinned, waiting, child].map(id => finish(local, id)));
  await finish(remote, offline);
  remote.setOnline(false);
  await vi.waitFor(() => expect(state().hosts[B]?.connection.status).toBe("reconnecting"));
  openSession(opened);
  useApp.setState({ reviewing: opened });
  const node = (id: string) => ({ id, children: [] });
  const { review } = byActivity({
    pinned: [node(pinned)], tasks: [{ id: opened, children: [node(child)] }, ...[reminder, failed, waiting, offline].map(node)],
  }, {
    needs: [waiting], due: new Set([reminder]), unread: new Set([opened, pinned, failed, waiting, child, offline]),
    busy: new Set(), since: 0, activeAt: () => 0,
  });
  expect(review.map(row => row.id)).toEqual([opened, reminder, failed, offline]);
  const toast = vi.spyOn(toastManager, "add");
  const update = local.update.bind(local);
  vi.spyOn(local, "update").mockImplementation((id, session) => {
    if (id === failed) throw commandError("Internal", "写入失败");
    return update(id, session);
  });
  await markSessionsRead(review);
  expect(requests(local, "UpdateSession")).toMatchObject([
    { sessionId: opened, readSeq: seq }, { sessionId: reminder, readSeq: next, snoozedUntil: null }, { sessionId: failed },
  ]);
  expect(requests(remote, "UpdateSession")).toEqual([]);
  expect(state().reviewing).toBeUndefined();
  expect(sessionOf(reminder)?.snoozedUntil).toBeUndefined();
  expect(hasUnreadReply(state(), failed)).toBe(true);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ type: "error", title: "修改对话失败" }));
  const done = toast.mock.lastCall![0];
  expect(done.title).toBe("已将 2 个对话标为已读");
  done.actionProps!.onClick!({} as never);
  await vi.waitFor(() => expect(sessionOf(reminder)?.snoozedUntil).toBe(due));
  expect(requests(local, "UpdateSession").slice(3)).toMatchObject([
    { sessionId: opened, readSeq: 1 }, { sessionId: reminder, readSeq: null, snoozedUntil: due },
  ]);
  expect(sessionOf(opened)?.readSeq).toBe(1);
  expect(sessionOf(reminder)?.readSeq).toBeUndefined();
  expect(hasUnreadReply(state(), opened)).toBe(true);
  toast.mockRestore();
});

it("撤销已读逐项保留后来的已读位置和新提醒，跳过已移出列表的对话", async () => {
  const due = Date.now() - 60_000;
  const later = Date.now() + 60_000;
  const ids = await start(Array(4).fill({ snoozedUntil: due }), [{}]);
  const [both, read, reminder, removed, legacy] = ids as [string, string, string, string, string];
  await Promise.all(ids.map(id => finish(id === legacy ? remote : local, id)));
  const toast = vi.spyOn(toastManager, "add");
  await markSessionsRead(ids.map(id => ({ id })));
  const undo = toast.mock.lastCall![0].actionProps!.onClick!;
  toast.mockRestore();

  const [nextBoth, nextRead, nextLocal] = await Promise.all([finish(local, both), finish(local, read), finish(remote, legacy)]);
  local.update(both, { ...sessionOf(both)!, readSeq: nextBoth, snoozedUntil: later });
  local.update(read, { ...sessionOf(read)!, readSeq: nextRead });
  local.update(reminder, { ...sessionOf(reminder)!, snoozedUntil: later });
  local.update(removed, { ...sessionOf(removed)!, archived: true });
  updateHost(B, { readSeq: { [legacy]: nextLocal } });
  await vi.waitFor(() => {
    expect(sessionOf(both)?.readSeq).toBe(nextBoth);
    expect(sessionOf(read)?.readSeq).toBe(nextRead);
    expect(sessionOf(reminder)?.snoozedUntil).toBe(later);
    expect(state().sessionOrder).not.toContain(removed);
  });

  undo({} as never);
  await vi.waitFor(() => expect(sessionOf(read)?.snoozedUntil).toBe(due));
  expect(requests(local, "UpdateSession").slice(4)).toEqual([
    { type: "UpdateSession", sessionId: read, snoozedUntil: due },
    { type: "UpdateSession", sessionId: reminder, readSeq: null },
  ]);
  expect(sessionOf(both)).toMatchObject({ readSeq: nextBoth, snoozedUntil: later });
  expect(sessionOf(read)?.readSeq).toBe(nextRead);
  expect(sessionOf(reminder)?.snoozedUntil).toBe(later);
  expect(sessionOf(reminder)?.readSeq).toBeUndefined();
  expect(state().hosts[B]!.readSeq[legacy]).toBe(nextLocal);
});

it("当前对话已经自动读过，全部已读立即移走，撤销只恢复待查看，不重复写入", async () => {
  const [id] = await start([{}]) as [string];
  const seq = await finish(local, id);
  openSession(id);
  await markRead(id);
  await vi.waitFor(() => expect(sessionOf(id)?.readSeq).toBe(seq));
  const toast = vi.spyOn(toastManager, "add");
  await markSessionsRead([{ id }]);
  expect(state().reviewing).toBeUndefined();
  toast.mock.lastCall![0].actionProps!.onClick!({} as never);
  expect(state().reviewing).toBe(id);
  expect(requests(local, "UpdateSession")).toHaveLength(1);
  toast.mockRestore();
});

it("基础中继尚未打开的对话使用摘要序号，标为已读后不再提示", async () => {
  const [id] = await start([{}]) as [string];
  updateSlice(id, slice => ({ ...slice, stream: "listed" }));
  updateHost(LOCAL_HOST, { relayTier: "ordinary", relayActivities: {
    [id]: { sessionId: id, status: "completed", endedSeq: 9, waitingCount: 0 },
  } });
  expect(hasUnreadReply(state(), id)).toBe(true);
  expect(selectRowStatus(state(), id)).toBe("unread");
  await markSessionsRead([{ id }]);
  expect(requests(local, "UpdateSession")).toMatchObject([{ sessionId: id, readSeq: 9 }]);
  expect(hasUnreadReply(state(), id)).toBe(false);
});

it("旧电脑手动已读只同步提醒，撤销恢复本机位置和提醒时间", async () => {
  const due = Date.now() - 60_000;
  const [id] = await start([], [{ snoozedUntil: due }]) as [string];
  const seq = await finish(remote, id);
  updateHost(B, { readSeq: { [id]: 1 } });
  const toast = vi.spyOn(toastManager, "add");
  await markSessionsRead([{ id }]);
  expect(state().hosts[B]!.readSeq[id]).toBe(seq);
  expect(toast.mock.lastCall![0].title).toBe("已将 1 个对话标为已读");
  toast.mock.lastCall![0].actionProps!.onClick!({} as never);
  await vi.waitFor(() => expect(state().hosts[B]!.readSeq[id]).toBe(1));
  expect(requests(remote, "UpdateSession")).toEqual([null, due].map(snoozedUntil => ({ type: "UpdateSession", sessionId: id, snoozedUntil })));
  toast.mockRestore();
});

it("三种置顶互斥；旧 daemon 用 pinned 读写，不发 pin", async () => {
  const [mine, theirs] = await start([{}], [{}], {});
  await setPin([mine!], "device");
  expect(sessionOf(mine!)).toMatchObject({ pinned: false, pin: { scope: "device" } });
  await setPin([mine!, theirs!], "global");
  expect(sessionOf(mine!)).toMatchObject({ pinned: true, pin: { scope: "global" } });
  await setPin([mine!, theirs!], null);
  expect(sessionOf(mine!)?.pin).toBeUndefined();
  expect(requests(local, "UpdateSession")).toMatchObject([{ pin: "device" }, { pin: "global" }, { pin: null }]);
  expect(requests(remote, "UpdateSession")).toEqual([
    { type: "UpdateSession", sessionId: theirs, pinned: true }, { type: "UpdateSession", sessionId: theirs, pinned: false },
  ]);
});

it("提醒到时间后变成未读；看过并切走才清除，停在设置页不算看着", async () => {
  const [id, other] = await start([{}, {}]);
  local.startRun(id!);
  const until = Date.now() + 90_000;
  await snooze([id!], until);
  expect(reminderOf(state(), id!)).toBe("later");
  expect(selectRowStatus(state(), id!)).toBe("idle");

  vi.useFakeTimers({ now: until - 1000 });
  const stop = startClock();
  expect(reminderOf(state(), id!)).toBe("later");
  // 时钟在整分钟更新，多推 1 秒，提醒刚过整分时也能赶上下一次。
  vi.advanceTimersByTime(61_000);
  expect(reminderOf(state(), id!)).toBe("due");
  expect(selectRowStatus(state(), id!)).toBe("unread");
  stop();
  vi.useRealTimers();

  openSession(id!);
  expect(sessionOf(id!)?.snoozedUntil).toBe(until);
  openSession(other!);
  await vi.waitFor(() => expect(sessionOf(id!)?.snoozedUntil).toBeUndefined());
  expect(requests(local, "UpdateSession")).toMatchObject([{ snoozedUntil: until }, { sessionId: id, snoozedUntil: null }]);
});

it("没到时间的打开再离开仍留着提醒；打开时到期的，离开后清除", async () => {
  const [id] = await start([{}]);
  const until = Date.now() + 90_000;
  await snooze([id!], until);
  openSession(id!);
  newDraft();
  expect(requests(local, "UpdateSession")).toHaveLength(1);
  openSession(id!);
  useApp.setState({ now: until });
  setPage("settings");
  await vi.waitFor(() => expect(sessionOf(id!)?.snoozedUntil).toBeUndefined());
});

it("对话分组改名和解散发给每一台已连接的新 daemon", async () => {
  const [mine, theirs] = await start([{}], [{}]);
  const group = { id: "g", name: "发布" };
  await setChatGroup(mine!, group);
  await setChatGroup(theirs!, group);
  expect(groupMembers(state(), "g").toSorted()).toEqual([mine, theirs].toSorted());
  await updateGroup("sessions", "g", "上线");
  await vi.waitFor(() => expect([mine, theirs].map((id) => sessionOf(id!)?.group?.name)).toEqual(["上线", "上线"]));
  await updateGroup("sessions", "g", null);
  await vi.waitFor(() => expect([mine, theirs].map((id) => sessionOf(id!)?.group)).toEqual([undefined, undefined]));
  for (const daemon of [local, remote]) expect(requests(daemon, "UpdateGroup")).toMatchObject([{ groupId: "g", name: "上线" }, { groupId: "g", name: null }]);
});

it("改名时离线的电脑连上后，名字按最后改的改正", async () => {
  const [, theirs] = await start([{ group: { id: "g", name: "新名字", updatedAt: 2 } }], [{ group: { id: "g", name: "旧名字", updatedAt: 1 } }]);
  await vi.waitFor(() => expect(sessionOf(theirs!)?.group?.name).toBe("新名字"));
  expect(requests(remote, "UpdateGroup")).toMatchObject([{ list: "sessions", groupId: "g", name: "新名字" }]);
  expect(requests(local, "UpdateGroup")).toEqual([]);
});

it("旧 daemon 收不到分组命令", async () => {
  await start([{ group: { id: "g", name: "发布", updatedAt: 1 } }], [{}], {});
  await updateGroup("sessions", "g", "上线");
  expect(requests(local, "UpdateGroup")).toHaveLength(1);
  expect(requests(remote, "UpdateGroup")).toEqual([]);
});

const projectsOf = (hostId: string) => state().hosts[hostId]!.projects;
const web = { id: "web", name: "网站" };

/** 两台电脑的项目 p 都在“网站”分组里。 */
async function startGrouped(mine: Partial<Session>[], theirs: Partial<Session>[] = []) {
  const ids = await start(mine, theirs);
  await vi.waitFor(() => expect(projectsOf(B)).toHaveLength(2));
  for (const hostId of [LOCAL_HOST, B]) await moveProjects({ hostId, projectIds: ["p"], group: web });
  return ids;
}

it("项目分组可以跨电脑，改名和解散发给每一台已连接的电脑", async () => {
  await startGrouped([]);
  const names = () => [LOCAL_HOST, B].map((id) => projectsOf(id).map(({ group }) => group?.name));
  expect(names()).toEqual([["网站", undefined], ["网站", undefined]]);
  await updateGroup("projects", "web", "官网");
  await vi.waitFor(() => expect(names()).toEqual([["官网", undefined], ["官网", undefined]]));
  await moveProjects({ dissolve: "web" });
  await vi.waitFor(() => expect(names()).toEqual([[undefined, undefined], [undefined, undefined]]));
  // 先收到一台的新名字时，会给另一台再发一次，结果相同。
  for (const daemon of [local, remote]) expect([...new Set(requests(daemon, "UpdateGroup").map((command) => command.type === "UpdateGroup" && command.name))]).toEqual(["官网", null]);
});

it("项目分组在离线时改的名字，连上后按最后改的改正", async () => {
  await startGrouped([]);
  remote.setOnline(false);
  await vi.waitFor(() => expect(state().hosts[B]?.connection.status).not.toBe("open"));
  await updateGroup("projects", "web", "官网");
  expect(requests(remote, "UpdateGroup")).toEqual([]);
  remote.setOnline(true);
  await vi.waitFor(() => expect(projectsOf(B)[0]!.group?.name).toBe("官网"), { timeout: 5000 });
});

it("对话只能进同一个项目，或同一个项目分组里的分组", async () => {
  const [mine, theirs] = await start([{}], [{}]);
  await setChatGroup(mine!, { id: "g", name: "发布" });
  const other = local.createSession("p", "r", {}).id;
  await vi.waitFor(() => expect(sessionOf(other)).toBeDefined());
  expect(joinableGroups(state(), other)).toMatchObject([{ id: "g", name: "发布" }]);
  expect(joinableGroups(state(), mine!)).toEqual([]);
  expect(joinableGroups(state(), theirs!)).toEqual([]);
  for (const hostId of [LOCAL_HOST, B]) await moveProjects({ hostId, projectIds: ["p"], group: web });
  expect(joinableGroups(state(), theirs!)).toMatchObject([{ id: "g" }]);
});

it("项目移出、换分组和解散时，只有跨项目分组里的对话退出，离线的保持原样", async () => {
  const solo = { group: { id: "solo", name: "只在 p", updatedAt: 1 } };
  const both = { group: { id: "both", name: "两边", updatedAt: 1 } };
  const [mine, only, theirs] = await startGrouped([both, solo], [both]);
  const leaving = (move: Parameters<typeof chatsLeaving>[1]) => chatsLeaving(state(), move).map(({ id }) => id);
  const move = { hostId: LOCAL_HOST, projectIds: ["p"] };
  expect(leaving({ ...move, group: null })).toEqual([mine]);
  expect(leaving({ ...move, group: { id: "other", name: "工具" } })).toEqual([mine]);
  expect(leaving({ ...move, group: web })).toEqual([]);
  expect(leaving({ hostId: LOCAL_HOST, projectIds: ["q"], group: web })).toEqual([]);
  expect(leaving({ dissolve: "web" }).toSorted()).toEqual([mine, theirs].toSorted());

  await moveProjects({ ...move, group: null });
  expect(projectsOf(LOCAL_HOST)[0]!.group).toBeUndefined();
  expect([mine, only, theirs].map((id) => sessionOf(id!)?.group?.id)).toEqual([undefined, "solo", "both"]);

  await moveProjects({ ...move, group: web });
  await setChatGroup(mine!, { id: "both", name: "两边" });
  remote.setOnline(false);
  await vi.waitFor(() => expect(state().hosts[B]?.connection.status).not.toBe("open"));
  expect(leaving({ dissolve: "web" })).toEqual([mine]);
});

it("从分组标题新建的对话，建好后加入分组；换到分组范围外的项目就不加入，换回来仍加入", async () => {
  await startGrouped([{ group: { id: "g", name: "发布", updatedAt: 1 } }]);
  newDraft({ hostId: LOCAL_HOST, projectId: "p", group: { id: "g", name: "发布" } });
  expect(draftGroup(state())?.id).toBe("g");
  setDraft({ projectId: "q" });
  expect(draftGroup(state())).toBeUndefined();
  setDraft({ hostId: B, projectId: "p" });
  expect(draftGroup(state())?.id).toBe("g");
  setInput("$draft", { text: "发个版本", mentions: [] });
  await sendInput("$draft");
  const id = state().selectedId!;
  await vi.waitFor(() => expect(sessionOf(id)?.group).toMatchObject({ id: "g", name: "发布" }));
  expect(state().sessions[id]!.hostId).toBe(B);
  expect(state().draft.group).toBeUndefined();
});

it("Domo 派出的和其他电脑派来的可以进对话分组；Domo 和话题的归属忽略，也没有提醒", async () => {
  const past = { snoozedUntil: 1, group: { id: "g", name: "发布", updatedAt: 1 } };
  const [boss] = await start([{ plugins: [{ pluginId: "super-agent" }], ...past }]);
  const add = (extra: Partial<Session>) => local.createSession("p", "r", extra).id;
  const topic = add({ topicOf: boss!, canDelegate: false, ...past });
  const sent = add({ delegatedFrom: { sessionId: boss!, delegationId: "d1" }, ...past });
  const far = add({ delegatedFrom: { sessionId: crypto.randomUUID(), delegationId: "d2", deviceId: crypto.randomUUID(), peerId: B } });
  await vi.waitFor(() => expect(sessionOf(far)).toBeDefined());
  updateHost(LOCAL_HOST, { plugins: [{
    type: "PluginInfo", enabled: true, status: "running",
    manifest: { id: "super-agent", name: "Domo", version: "1.0.0", api: 1, entry: "main.mjs", contributes: { coordinator: true } },
  }] });
  expect(groupMembers(state(), "g")).toEqual([sent]);
  expect(joinableGroups(state(), far)).toMatchObject([{ id: "g" }]);
  expect([boss!, topic, sent].map((id) => reminderOf(state(), id))).toEqual([undefined, undefined, "due"]);
});

it("其他电脑派来的写明电脑和对话，公钥对不上时不认", async () => {
  const [near, far] = await start([{ title: "本机的对话" }], [{ title: "整理发布" }]);
  const add = (sessionId: string, peerId?: string) => local.createSession("p", "r", { delegatedFrom: { sessionId, delegationId: "d", ...(peerId && { peerId, deviceId: crypto.randomUUID() }) } }).id;
  const [same, across, wrong] = [add(near!), add(far!, B), add(near!, B)];
  await vi.waitFor(() => expect(sessionOf(wrong)).toBeDefined());
  expect(dispatchedBy(state(), same, dispatcherOf(state(), same)!.id)).toBe("由 本机的对话 委派");
  expect(dispatchedBy(state(), across, dispatcherOf(state(), across)!.id)).toBe("由 B 上的 整理发布 委派");
  expect(dispatcherOf(state(), wrong)).toBeUndefined();
});

it("首页的接着做不列 Domo 派出的，等用户处理时才列", async () => {
  const [boss, own] = await start([{ plugins: [{ pluginId: "super-agent" }] }, { background: true }]);
  const sent = local.createSession("p", "r", { delegatedFrom: { sessionId: boss!, delegationId: "d1" } }).id;
  await vi.waitFor(() => expect(sessionOf(sent)).toBeDefined());
  updateHost(LOCAL_HOST, { plugins: [{
    type: "PluginInfo", enabled: true, status: "running",
    manifest: { id: "super-agent", name: "Domo", version: "1.0.0", api: 1, entry: "main.mjs", contributes: { coordinator: true } },
  }] });
  local.startRun(sent);
  const { turn } = local.startTurn(sent, "跑测试", undefined, false);
  await vi.waitFor(() => expect(selectRowStatus(state(), sent)).toBe("running"));
  expect(continueIds(state(), [LOCAL_HOST])).toEqual([own]);
  void local.request(sent, { type: "question", id: "q", turnId: turn.id, parentItemId: "none", status: "pending", prompt: "用哪个环境？", options: [], multiSelect: false, allowFreeText: true, secret: false });
  await vi.waitFor(() => expect(continueIds(state(), [LOCAL_HOST])).toEqual([sent, own]));

  // 派出方归档后没有别的入口，任务回到普通列表。
  expect(agentBehind(state(), sent)).toBe(boss);
  local.append(boss!, { type: "SessionUpdated", session: { ...sessionOf(boss!)!, archived: true } });
  await vi.waitFor(() => expect(agentBehind(state(), sent)).toBeUndefined());
});

it("列表和实时会话变化共用后台状态，进行中的轮次优先", async () => {
  const [id] = await start([{ background: true }]);
  expect(selectRowStatus(state(), id!)).toBe("background");
  local.startRun(id!);
  local.startTurn(id!, "继续", undefined, false);
  await vi.waitFor(() => expect(selectRowStatus(state(), id!)).toBe("running"));
  local.endTurn(id!, local.sessions.get(id!)!.activeTurn!.id, "completed");
  await vi.waitFor(() => expect(selectRowStatus(state(), id!)).toBe("background"));
  local.append(id!, { type: "SessionUpdated", session: { ...sessionOf(id!)!, background: undefined } });
  await vi.waitFor(() => expect(selectRowStatus(state(), id!)).toBe("unread"));
});

it("批量归档只重试需确认的目标，原入口打开确认弹窗", async () => {
  const ids = await start([{ title: "busy" }, { title: "one" }, { title: "two" }], [{}], {}, {
    UpdateSession: ({ sessionId, stopBackground }) => {
      const session = sessionOf(sessionId)!;
      if (session.title === "busy") throw commandError("SessionBusy", "busy");
      if (!stopBackground) throw commandError("BackgroundRunning", "running", "child");
      return { ...session, archived: true };
    },
  });
  await archiveSessions(ids);
  expect(useShell.getState().archiving).toEqual(ids.slice(1, 3));
  const pending = await tryArchiveSessions(ids.slice(0, 3));
  expect(pending).toEqual(ids.slice(1, 3));
  expect(requests(local, "UpdateSession").every((command) => !("stopBackground" in command))).toBe(true);
  await confirmArchiveSessions(pending);
  expect(requests(local, "UpdateSession").slice(6)).toEqual(pending.map((sessionId) => ({
    type: "UpdateSession", sessionId, archived: true, stopBackground: true,
  })));
  expect(requests(remote, "UpdateSession")).toEqual([{ type: "UpdateSession", sessionId: ids[3], archived: true }]);
  useShell.setState({ archiving: undefined });
});

it("归档提示工作区保留原因，撤销时提示目录已不存在", async () => {
  const toast = vi.spyOn(toastManager, "add");
  const [id] = await start([{}], [], {}, {
    UpdateSession: ({ sessionId, archived }) => ({
      ...sessionOf(sessionId)!, archived, workspaceNotices: [{ path: "/work", reason: archived ? "changes" : "missing" }],
    }),
  });
  await archiveSessions([id!]);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("已保留"), description: "/work" }));
  await restoreSession(id!);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("已不存在") }));
  toast.mockRestore();
});

it("整组归档：在运行的留下，其余从列表消失", async () => {
  const [busy, idle] = await start([{}, {}]);
  local.startRun(busy!);
  local.startTurn(busy!, "跑测试", undefined, false);
  await vi.waitFor(() => expect(state().sessions[busy!]?.activeTurnId).toBeDefined());
  await archiveSessions([busy!, idle!]);
  await vi.waitFor(() => expect(state().sessionOrder).not.toContain(idle));
  expect(state().sessionOrder).toContain(busy);
});
