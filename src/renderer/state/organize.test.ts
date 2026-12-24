// 三种置顶、稍后提醒和分组连两台模拟 daemon：命令发给谁、旧 daemon 怎么降级、到期后怎么变。
import type { Command, PeerFeatures, Session } from "@tenonade/protocol";
import { afterEach, expect, it, vi } from "vitest";
import type { Route } from "../../shared/bridge";
import { MockDaemon } from "../lib/mock/mock-daemon";
import type { TransportHandlers } from "../lib/transport";
import { archiveSessions, groupMembers, newDraft, openSession, sendInput, setChatGroup, setDraft, setPage, setPin, setProjectGroup, snooze, startClients, stopClients, updateGroup } from "./actions";
import { setInput } from "./outbox";
import { startClock } from "./reminders";
import { canGroup, LOCAL_HOST, reminderOf, selectRowStatus, updateHost, useApp } from "./store";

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

function machine(name: string, features: PeerFeatures) {
  return new MockDaemon({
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
async function start(mine: Partial<Session>[], theirs: Partial<Session>[] = [], features: PeerFeatures = { sessionOrganization: true }) {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
  local = machine("A", { sessionOrganization: true });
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
  vi.advanceTimersByTime(60_000);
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
  await updateGroup("sessions", LOCAL_HOST, "g", "上线");
  await vi.waitFor(() => expect([mine, theirs].map((id) => sessionOf(id!)?.group?.name)).toEqual(["上线", "上线"]));
  await updateGroup("sessions", LOCAL_HOST, "g", null);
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
  await updateGroup("sessions", LOCAL_HOST, "g", "上线");
  expect(requests(local, "UpdateGroup")).toHaveLength(1);
  expect(requests(remote, "UpdateGroup")).toEqual([]);
});

it("项目分组只改所在的电脑", async () => {
  await start([]);
  await setProjectGroup(LOCAL_HOST, ["p", "q"], { id: "g", name: "网站" });
  await vi.waitFor(() => expect(state().hosts.local.projects.map(({ group }) => group?.name)).toEqual(["网站", "网站"]));
  await updateGroup("projects", LOCAL_HOST, "g", null);
  await vi.waitFor(() => expect(state().hosts.local.projects.map(({ group }) => group)).toEqual([undefined, undefined]));
  expect(requests(remote, "UpdateGroup")).toEqual([]);
});

it("从分组标题新建的对话，建好后加入分组；换电脑也保留", async () => {
  await start([]);
  newDraft({ hostId: LOCAL_HOST, projectId: "p", group: { id: "g", name: "发布" } });
  setDraft({ hostId: B });
  expect(state().draft.group?.id).toBe("g");
  setInput("$draft", { text: "发个版本", mentions: [] });
  await sendInput("$draft");
  const id = state().selectedId!;
  await vi.waitFor(() => expect(sessionOf(id)?.group).toMatchObject({ id: "g", name: "发布" }));
  expect(state().sessions[id]!.hostId).toBe(B);
  expect(state().draft.group).toBeUndefined();
});

it("总管、话题、总管派出的和其他电脑派来的不能加入分组，总管和话题没有提醒", async () => {
  const past = { snoozedUntil: 1 };
  const [boss] = await start([{ plugins: [{ pluginId: "super-agent" }], ...past }]);
  const add = (extra: Partial<Session>) => local.createSession("p", "r", extra).id;
  const topic = add({ topicOf: boss!, canDelegate: false, ...past });
  const sent = add({ delegatedFrom: { sessionId: boss!, delegationId: "d1" }, ...past });
  const far = add({ delegatedFrom: { sessionId: crypto.randomUUID(), delegationId: "d2", deviceId: crypto.randomUUID(), peerId: B } });
  const plain = add({});
  const kid = add({ delegatedFrom: { sessionId: plain, delegationId: "d3" } });
  await vi.waitFor(() => expect(sessionOf(kid)).toBeDefined());
  updateHost(LOCAL_HOST, { plugins: [{
    type: "PluginInfo", enabled: true, peer: false, status: "running",
    manifest: { id: "super-agent", name: "总管", version: "1.0.0", api: 1, entry: "main.mjs", contributes: { coordinator: true } },
  }] });
  expect([boss!, topic, sent, far, plain, kid].map((id) => canGroup(state(), id))).toEqual([false, false, false, false, true, true]);
  expect([boss!, topic, sent].map((id) => reminderOf(state(), id))).toEqual([undefined, undefined, "due"]);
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
