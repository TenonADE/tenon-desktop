// 远程更新的发起、轮询和恢复：对方是可控的模拟 daemon，重点是断线和重开 App 后不丢结果、不重复发起。
import type { StartUpdate, UpdateRecord, UpdateStatus } from "@tenonade/protocol";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Route } from "../../shared/bridge";
import { commandError, MockDaemon } from "../lib/mock/mock-daemon";
import type { OpenTransport, TransportHandlers } from "../lib/transport";

const daemons = vi.hoisted(() => ({ list: [] as { id: string; name: string; daemon: unknown }[] }));
/** 非演示模式的途径。各条途径可以晚点连上、丢掉回应或拒绝版本。 */
const ports = vi.hoisted(() => ({ open: undefined as unknown as OpenTransport }));
vi.mock("../lib/port-transport", () => ({
  openPortTransport: (id: string, handlers: TransportHandlers, route: Route) =>
    id === "a" ? ports.open(handlers, route) : (daemons.list[0]!.daemon as MockDaemon).open(handlers, route),
}));
vi.mock("../lib/mock/scenario", () => ({ createDemoHosts: () => daemons.list }));

const V1 = "0.2.0-alpha.1", V2 = "0.2.0-alpha.2";

/** 按协议的顺序判断和保存记录，进度由用例推进。 */
function computer(remoteUpdate = true) {
  const records = new Map<string, UpdateRecord>();
  const state = { busy: false, blockedReason: undefined as string | undefined, latest: undefined as UpdateRecord | undefined, started: [] as StartUpdate[] };
  const status = (update?: UpdateRecord): UpdateStatus => ({
    type: "UpdateStatus", daemon: { version: V1, ...(state.blockedReason && { blockedReason: state.blockedReason }) }, app: { version: V1, running: false }, ...(update && { update }),
  });
  const save = (record: Omit<UpdateRecord, "updatedAt">) => {
    state.latest = { ...record, updatedAt: 1 };
    records.set(record.updateId, state.latest);
    return status(state.latest);
  };
  const daemon = new MockDaemon({
    features: { sessionManagement: true, remoteUpdate }, daemon: { version: V1, install: "app" },
    commands: {
      GetUpdateStatus: ({ updateId }) => status(updateId ? records.get(updateId) : state.latest),
      StartUpdate: (command) => {
        const { updateId, component, targetVersion, interruptTasks } = command;
        const known = records.get(updateId);
        if (known) return status(known);
        if (state.latest?.phase) return status(state.latest);
        if (state.blockedReason) throw commandError("UpdateUnavailable", "blocked");
        state.started.push(command);
        return save({ updateId, component, targetVersion, ...(state.busy && !interruptTasks ? { result: "busy" } : { phase: "downloading" }) });
      },
    },
  });
  const step = (change: Pick<UpdateRecord, "phase" | "result" | "message">) => {
    const { updateId, component, targetVersion } = state.latest!;
    save({ updateId, component, targetVersion, ...change });
  };
  return { daemon, state, save, step, records };
}

let a: ReturnType<typeof computer>;
let b: ReturnType<typeof computer>;
let app: typeof import("./actions") & typeof import("./peer-updates") & typeof import("./store");

const updates = (id = "a") => app.useApp.getState().hosts[id]!.updates;
const sent = (type: string) => a.daemon.received.filter((message) => message.type === "Request" && message.command.type === type).length;
const online = () => vi.waitFor(() => {
  for (const id of ["a", "b"]) expect(app.useApp.getState().hosts[id]?.updates.status).toBeDefined();
});
const waitResult = (result: UpdateRecord["result"], component: "daemon" | "app" = "daemon", id = "a") =>
  vi.waitFor(() => expect(updates(id)[component]?.record?.result).toBe(result), { timeout: 4000 });

/** 打开 App。再次调用相当于重开：内存里的状态没了，本机存储还在。 */
async function launch(mock = true) {
  app?.stopClients();
  vi.resetModules();
  app = { ...await import("./store"), ...await import("./actions"), ...await import("./peer-updates") };
  app.startClients(mock);
}

beforeEach(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) });
  a = computer();
  b = computer();
  daemons.list = [{ id: "local", name: "本机", daemon: new MockDaemon() }, { id: "a", name: "a", daemon: a.daemon }, { id: "b", name: "b", daemon: b.daemon }];
  await launch();
  await online();
});
afterEach(() => {
  app.stopClients();
  vi.unstubAllGlobals();
});

it("更新中断线，连上后凭 updateId 查到结果，不重复发起", async () => {
  app.startUpdate("a", "daemon", V2);
  await vi.waitFor(() => expect(updates().daemon?.record?.phase).toBe("downloading"));
  // 进行中再点一次不会再发。
  app.startUpdate("a", "daemon", V2);
  a.step({ phase: "restarting" });
  a.daemon.setOnline(false);
  await vi.waitFor(() => expect(app.useApp.getState().hosts.a!.connection.status).toBe("reconnecting"));
  expect(app.activeComponent(updates())).toBe("daemon");
  a.step({ result: "succeeded" });
  a.daemon.setOnline(true);
  await waitResult("succeeded");
  expect(a.state.started).toHaveLength(1);
  expect(sent("StartUpdate")).toBe(1);
  // 有结果后不再轮询。
  const polls = sent("GetUpdateStatus");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  expect(sent("GetUpdateStatus")).toBe(polls);
});

it("没收到回应就断线时用原参数重发，对方已收下就接着看进度", async () => {
  a.daemon.setOnline(false);
  app.startUpdate("a", "app", V2);
  const id = updates().app!.request.updateId;
  // 对方收到了，回应丢在路上。
  a.save({ updateId: id, component: "app", targetVersion: V2, phase: "installing" });
  a.daemon.setOnline(true);
  await vi.waitFor(() => expect(updates().app?.record?.phase).toBe("installing"), { timeout: 4000 });
  expect(a.state.started).toHaveLength(0);
  expect(updates().app!.request.updateId).toBe(id);
});

it("重开 App 后接着显示进度和结果；上次没送到的不自动重发", async () => {
  app.startUpdate("a", "daemon", V2);
  await vi.waitFor(() => expect(updates().daemon?.record).toBeDefined());
  b.daemon.setOnline(false);
  app.startUpdate("b", "daemon", V2);
  b.daemon.setOnline(true);
  await launch();
  expect(app.activeComponent(updates())).toBe("daemon");
  a.step({ result: "rolledBack", message: "timeout" });
  await waitResult("rolledBack");
  await vi.waitFor(() => expect(updates("b").daemon?.error).toBe("missing"));
  expect([a.state.started.length, b.state.started.length]).toEqual([1, 0]);
  // 结果存在本机，再次重开仍在，重新检查更新才清掉。
  await launch();
  expect(updates().daemon?.record).toMatchObject({ result: "rolledBack", message: "timeout" });
  app.clearResults();
  expect(updates().daemon).toBeUndefined();
});

it("有任务在跑时先问，同意后换新的 updateId 并带 interruptTasks；重开 App 不再弹", async () => {
  a.state.busy = true;
  app.startUpdate("a", "app", V2);
  await waitResult("busy", "app");
  expect(updates().asking).toBe("app");
  await launch();
  await online();
  expect(updates().app?.record?.result).toBe("busy");
  expect(updates().asking).toBeUndefined();
  app.startUpdate("a", "app", V2);
  await vi.waitFor(() => expect(updates().asking).toBe("app"));
  app.stopAsking("a");
  expect(updates().asking).toBeUndefined();
  app.startUpdate("a", "app", V2, true);
  await vi.waitFor(() => expect(updates().app?.record?.phase).toBe("downloading"));
  const [first, , last] = a.state.started;
  expect(first).not.toHaveProperty("interruptTasks");
  expect(last).toMatchObject({ interruptTasks: true, targetVersion: V2 });
  expect(new Set(a.state.started.map(({ updateId }) => updateId)).size).toBe(3);
});

it("对方正在进行另一次更新时，显示那一次的进度，这次说明原因", async () => {
  a.save({ updateId: "other", component: "app", targetVersion: V2, phase: "installing" });
  app.startUpdate("a", "daemon", V2);
  await vi.waitFor(() => expect(updates().app?.record?.updateId).toBe("other"));
  expect(updates().daemon?.error).toBe("other");
  expect(app.activeComponent(updates())).toBe("app");
  a.step({ result: "succeeded" });
  await waitResult("succeeded", "app");
  // 同一组件被别人先更新，直接接着看它。
  a.save({ updateId: "third", component: "daemon", targetVersion: V2, phase: "installing" });
  app.startUpdate("a", "daemon", V2);
  await vi.waitFor(() => expect(updates().daemon?.record?.updateId).toBe("third"));
  expect(a.state.started).toHaveLength(0);
});

it("打开时发现别的设备发起的更新，也显示它的进度和结果", async () => {
  a.save({ updateId: "phone", component: "daemon", targetVersion: V2, phase: "downloading" });
  await launch();
  await vi.waitFor(() => expect(updates().daemon?.record?.phase).toBe("downloading"));
  a.step({ result: "succeeded" });
  await waitResult("succeeded");
});

it("不同的电脑可以同时更新，互不阻塞", async () => {
  app.startUpdate("a", "daemon", V2);
  app.startUpdate("b", "app", V2);
  await vi.waitFor(() => expect([updates().daemon?.record?.phase, updates("b").app?.record?.phase]).toEqual(["downloading", "downloading"]));
  b.step({ result: "succeeded" });
  await waitResult("succeeded", "app", "b");
  expect(app.activeComponent(updates())).toBe("daemon");
});

it("被拒绝时记下错误，并重读不能更新的原因", async () => {
  a.state.blockedReason = "notWritable";
  app.startUpdate("a", "daemon", V2);
  await vi.waitFor(() => expect(updates().status?.daemon.blockedReason).toBe("notWritable"));
  expect(updates().daemon?.error).toBe("UpdateUnavailable");
});

it("旧版对方不发更新命令，只记下安装方式", async () => {
  a = computer(false);
  daemons.list[1]!.daemon = a.daemon;
  await launch();
  await vi.waitFor(() => expect(updates().install).toBe("app"));
  expect(sent("GetUpdateStatus")).toBe(0);
});

/** 不用演示模式打开 App，a 有直连和 relay 两条途径。 */
async function launchRoutes() {
  vi.stubGlobal("window", { tenon: { onHostsChanged: () => () => {}, listHosts: async () => [{ id: "a", name: "a" }], takePendingPeer: async () => undefined } });
  const direct = Promise.withResolvers<void>();
  // muteOn：relay 从发出这个命令起丢掉所有回应。
  const relay = { muteOn: "", muted: false, drop: () => {} };
  const reject = { on: false };
  let failed = false;
  ports.open = async (handlers, route) => {
    if (reject.on) return {
      send: () => queueMicrotask(() => handlers.onLine(JSON.stringify({ type: "Reject", versions: { min: 98, max: 99 }, reason: "new" }))), close() {},
    };
    if (route === "direct") {
      if (!failed) { failed = true; throw new Error("打洞失败"); }
      await direct.promise;
      return a.daemon.open(handlers, route);
    }
    const inner = await a.daemon.open({ ...handlers, onLine: (line) => { if (!relay.muted) handlers.onLine(line); } }, route);
    relay.drop = () => { inner.close(); handlers.onClose("断开"); };
    return {
      send: (line) => {
        relay.muted ||= !!relay.muteOn && line.includes(relay.muteOn);
        inner.send(line);
      },
      close: () => inner.close(),
    };
  };
  await launch(false);
  const host = () => app.useApp.getState().hosts.a;
  await vi.waitFor(() => expect(host()?.route).toBe("relay"));
  await vi.waitFor(() => expect(updates().status).toBeDefined());
  return { direct, relay, reject, host };
}

/** 命令经 relay 发出后没收到回应，这时切到直连，旧连接随后断开。 */
async function switchRoute({ direct, relay, host }: Awaited<ReturnType<typeof launchRoutes>>, pending: "GetUpdateStatus" | "StartUpdate", act = () => {}) {
  relay.muteOn = pending;
  const before = sent(pending);
  act();
  await vi.waitFor(() => expect(sent(pending)).toBeGreaterThan(before), { timeout: 3000 });
  direct.resolve();
  await vi.waitFor(() => expect(host()?.route).toBe("direct"));
  // 切换期间一直是连着的，不会触发重新连上。
  expect(host()?.connection.status).toBe("open");
  relay.drop();
}

it.each(["GetUpdateStatus", "StartUpdate"] as const)("更新中从 relay 切到直连，在途的 %s 重发，进度继续，更新只发起一次", async (pending) => {
  const routes = await launchRoutes();
  const start = () => app.startUpdate("a", "daemon", V2);
  if (pending === "GetUpdateStatus") {
    start();
    await vi.waitUntil(() => updates().daemon?.record?.phase === "downloading");
  }
  await switchRoute(routes, pending, pending === "StartUpdate" ? start : undefined);
  await vi.waitFor(() => expect(updates().daemon?.record?.phase).toBe("downloading"));
  a.step({ phase: "installing" });
  await vi.waitFor(() => expect(updates().daemon?.record?.phase).toBe("installing"), { timeout: 3000 });
  a.step({ result: "succeeded" });
  await waitResult("succeeded");
  expect(a.state.started).toHaveLength(1);
});

it("更新后协议不兼容，提示更新这台的 App，恢复后接着查到结果", async () => {
  const { reject, host, direct } = await launchRoutes();
  app.startUpdate("a", "daemon", V2);
  await vi.waitFor(() => expect(updates().daemon?.record?.phase).toBe("downloading"));
  reject.on = true;
  a.daemon.dropConnections();
  await vi.waitFor(() => expect(host()?.connection).toMatchObject({ status: "rejected", detail: "后台服务的版本较新，请更新这台电脑上的 Tenon App" }), { timeout: 3000 });
  a.step({ result: "succeeded" });
  reject.on = false;
  direct.resolve();
  // 用户回到窗口时立即重试。
  await vi.waitFor(() => {
    app.retryClients();
    expect(host()?.connection.status).toBe("open");
  }, { timeout: 3000 });
  await waitResult("succeeded");
  expect(a.state.started).toHaveLength(1);
});
