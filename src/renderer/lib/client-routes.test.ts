// 多条途径的拨号、切换和重试。每条途径各自控制何时连上，背后是同一个模拟 daemon。
import type { HostRoutes, Message, Request, SessionEvent } from "@tenonade/protocol";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ROUTES, type Route } from "../../shared/bridge";
import { ProtocolClient, type ConnectionStatus } from "./client";
import { MockDaemon } from "./mock/mock-daemon";
import { OpenError, type Transport, type TransportHandlers } from "./transport";

interface Attempt {
  route: Route;
  /** 之后才交给 daemon 的消息，用来让请求停在途中。 */
  held?: string[];
  sent: Message[];
  closed: boolean;
  heartbeat: number;
  open(): Promise<void>;
  fail(error: OpenError): void;
  drop(): void;
  receive(message: Message): void;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const settle = () => vi.advanceTimersByTimeAsync(0);

function setup(features = {}) {
  const daemon = new MockDaemon({ features: { heartbeat: true, hostRoutes: true, pluginPanels: true, ...features } });
  const session = daemon.createSession("p", "rt");
  const attempts: Attempt[] = [];
  const statuses: [status: ConnectionStatus, detail?: string][] = [];
  const pushed: HostRoutes[] = [];
  const client = new ProtocolClient({
    hostId: "remote", routes: ROUTES, onStatus: (...status) => statuses.push(status), onRoutes: (routes) => pushed.push(routes),
    open: (handlers: TransportHandlers, route) => new Promise<Transport>((resolve, reject) => {
      const attempt: Attempt = {
        route, sent: [], closed: false, heartbeat: 0,
        async open() {
          const inner = await daemon.open({
            ...handlers, onLine: (line) => { if (!attempt.closed) handlers.onLine(line); },
          }, route);
          resolve({
            send(line) {
              attempt.sent.push(JSON.parse(line));
              if (attempt.held) attempt.held.push(line);
              else inner.send(line);
            },
            heartbeat: () => { attempt.heartbeat++; },
            close() { attempt.closed = true; inner.close(); },
          });
          attempt.drop = () => { inner.close(); handlers.onClose("断开"); };
          await settle();
        },
        fail: reject,
        drop() {},
        receive: (message) => handlers.onLine(JSON.stringify(message)),
      };
      attempts.push(attempt);
    }),
  });
  client.start();
  const last = (route: Route) => attempts.findLast((attempt) => attempt.route === route)!;
  const count = (route: Route) => attempts.filter((attempt) => attempt.route === route).length;
  const events: SessionEvent[] = [];
  const say = (text: string) => daemon.append(session.id, { type: "ItemAdded", item: { type: "notice", id: daemon.id("n"), status: "completed", text } });
  const requests = (attempt: Attempt, type: Request["command"]["type"]) =>
    attempt.sent.filter((message): message is Request => message.type === "Request" && message.command.type === type);
  const subscribe = () => client.subscribe(session.id, { onEvent: (event) => events.push(event), onSnapshot() {} });
  const openRelay = async () => {
    expect(attempts.map(({ route }) => route)).toEqual(["direct", "relay"]);
    await last("relay").open();
  };
  return { daemon, session, client, openRelay, attempts, statuses, pushed, last, count, events, say, requests, subscribe };
}

it("已知地址不通、打洞还没结果时立即用中继，打通后切过去，会话从处理到的位置接上，旧连接用完再关", async () => {
  const { client, openRelay, daemon, last, events, say, requests, subscribe, statuses, session } = setup();
  await openRelay();
  const relay = last("relay");
  expect(client.route).toBe("relay");
  expect(relay.heartbeat).toBe(1);
  subscribe();
  say("a");
  await settle();
  relay.held = [];
  const slow = client.request({ type: "ListSessions" });
  await last("direct").open();
  expect(client.route).toBe("direct");
  // 对上层一直是连着的。
  expect(statuses.map(([status]) => status)).toEqual(["connecting", "open", "open"]);
  say("b");
  say("c");
  await settle();
  expect(events.map((event) => event.seq)).toEqual([1, 2, 3, 4]);
  expect(requests(last("direct"), "Subscribe")).toMatchObject([{ command: { sessionId: session.id, cursor: 2 } }]);
  expect(relay.closed).toBe(false);
  // 在途的请求在旧连接上等到结果。
  relay.drop();
  await expect(slow).resolves.toMatchObject({ type: "ListSessionsResult" });
  // 旧连接断了就用同一个 ID 在新连接上重发。
  expect(requests(last("direct"), "ListSessions")[0]?.requestId).toBe(requests(relay, "ListSessions")[0]?.requestId);
  expect(client.route).toBe("direct");
  expect(daemon.received.filter((message) => message.type === "Hello")).toHaveLength(2);
  client.stop();
});

it("基础中继升级直连时等发送中的请求结清，不主动中断，也不重复发送", async () => {
  const { client, openRelay, last, session, requests } = setup({ relayService: true });
  await openRelay();
  const relay = last("relay");
  client.relayTier = "ordinary";
  relay.held = [];
  const task = client.request({ type: "SendTurn", sessionId: session.id, text: "你好" });
  const { requestId } = requests(relay, "SendTurn")[0]!;
  await last("direct").open();
  expect(client.route).toBe("direct");
  expect(relay.closed).toBe(false);
  relay.receive({ type: "Response", requestId, result: {
    type: "Turn", id: "t", runId: "r", text: "你好", status: "running", config: {},
  } });
  await expect(task).resolves.toMatchObject({ id: "t" });
  await settle();
  expect(requests(last("direct"), "SendTurn")).toEqual([]);
  expect(relay.closed).toBe(true);
  client.stop();
});

it("旧连接断开时，插件动作等重复执行会有影响的命令不重发，报连接断开", async () => {
  const { client, openRelay, last, requests } = setup({ plugins: true, builtinPlugins: true, projectRemoval: true });
  await openRelay();
  const relay = last("relay");
  relay.held = [];
  const lost = [
    client.request({ type: "InvokePluginAction", pluginId: "p", viewId: "v", actionId: "a", values: {} }),
    client.request({ type: "SetPluginEnabled", pluginId: "p", enabled: true }),
    client.request({ type: "RemoveProject", projectId: "p" }),
  ].map((request) => expect(request).rejects.toThrow("断开"));
  const read = client.request({ type: "GetGlobalDelegationTools" });
  await last("direct").open();
  relay.drop();
  await Promise.all(lost);
  await expect(read).resolves.toMatchObject({ type: "GlobalDelegationTools" });
  for (const type of ["InvokePluginAction", "SetPluginEnabled", "RemoveProject"] as const) {
    expect(requests(relay, type)).toHaveLength(1);
    expect(requests(last("direct"), type)).toEqual([]);
  }
  expect(client.route).toBe("direct");
  client.stop();
});

it("旧连接没有在途请求时立即关闭；直连先连上就放弃中继，迟到的中继不参与协商", async () => {
  const first = setup();
  await first.openRelay();
  await first.last("direct").open();
  expect(first.last("relay").closed).toBe(true);
  first.client.stop();

  const second = setup();
  await second.last("direct").open();
  const late = second.last("relay");
  await late.open();
  expect(late.closed).toBe(true);
  expect(late.sent).toEqual([]);
  expect(second.client.route).toBe("direct");

  await vi.advanceTimersByTimeAsync(600_000);
  expect(second.attempts).toHaveLength(2);
  second.client.stop();
});

it("断线后直连和中继各按间隔重拨，中继接上后补齐内容，后台继续尝试直连", async () => {
  const { client, last, count, events, say, subscribe, statuses } = setup();
  await last("direct").open();
  subscribe();
  say("a");
  await settle();
  last("direct").drop();
  say("b");
  expect(statuses.at(-1)).toEqual(["reconnecting", "断开"]);
  await vi.advanceTimersByTimeAsync(250);
  expect([count("direct"), count("relay")]).toEqual([2, 1]);
  await vi.advanceTimersByTimeAsync(750);
  expect([count("direct"), count("relay")]).toEqual([2, 2]);
  await last("relay").open();
  expect(client.route).toBe("relay");
  expect(events.map((event) => event.seq)).toEqual([1, 2, 3]);
  await vi.advanceTimersByTimeAsync(1000);
  const before = count("direct");
  last("direct").fail(new OpenError("连不上", "unreachable"));
  await vi.advanceTimersByTimeAsync(29_000);
  expect(count("direct")).toBe(before);
  await vi.advanceTimersByTimeAsync(1000);
  expect(count("direct")).toBe(before + 1);
  await last("direct").open();
  expect(client.route).toBe("direct");
  client.stop();
});

it("直连已握手但尚未协商好时可以先用中继，原直连协商好后接替", async () => {
  const { client, last, count } = setup();
  const direct = last("direct");
  direct.held = [];
  await direct.open();
  await last("relay").open();
  expect(client.route).toBe("relay");
  expect(direct.closed).toBe(false);
  direct.receive({ type: "Welcome", versions: { min: 4, max: 4 }, version: 4 });
  expect(client.route).toBe("direct");
  expect(count("direct")).toBe(1);
  client.stop();
});

it("未连上时反复回到窗口，中继立即重试，打洞继续，旧定时器不重复拨号", async () => {
  const { client, last, count } = setup();
  for (let i = 1; i <= 3; i++) {
    last("relay").fail(new OpenError("连不上中继", "relayUnreachable"));
    await settle();
    client.retry();
    expect(count("relay")).toBe(i + 1);
  }
  await last("relay").open();
  await vi.advanceTimersByTimeAsync(60_000);
  expect([client.route, count("direct"), count("relay")]).toEqual(["relay", 1, 4]);
  await last("direct").open();
  expect(client.route).toBe("direct");
  client.stop();
});

it.each(["unavailable", "relayUnreachable", "relayLimited", "relayUnsupported"] as const)(
  "中继返回 %s 时，进行中的打洞仍能连上，之后不再拨中继", async (failure) => {
    const { client, last, count, statuses } = setup();
    last("relay").fail(new OpenError("中继不可用", failure));
    await settle();
    await last("direct").open();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([client.route, count("relay")]).toEqual(["direct", 1]);
    expect(statuses.at(-1)).toEqual(["open", undefined]);
    client.stop();
  },
);

it("限流后强制重试和短暂接通直连都不提前重拨中继", async () => {
  const { client, last, count } = setup();
  last("relay").fail(new OpenError("太频繁", "relayLimited"));
  await settle();
  client.retry(true);
  expect(count("relay")).toBe(1);
  await last("direct").open();
  last("direct").drop();
  await vi.advanceTimersByTimeAsync(59_999);
  expect(count("relay")).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(count("relay")).toBe(2);
  client.stop();
});

it("信令限流后中继可用，地址更新和中继断线都不提前重试信令", async () => {
  const { client, last, count } = setup();
  last("direct").fail(new OpenError("太频繁", "relayLimited"));
  await settle();
  await last("relay").open();
  client.retry(true);
  last("relay").drop();
  await vi.advanceTimersByTimeAsync(59_999);
  expect(count("direct")).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(count("direct")).toBe(2);
  client.stop();
});

it("收到新地址后交给上层保存，force 立即重拨更优的途径", async () => {
  const { client, daemon, last, count, pushed } = setup();
  last("direct").fail(new OpenError("没有", "unavailable"));
  await settle();
  await last("relay").open();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(count("direct")).toBe(1);
  const routes: HostRoutes = { type: "HostRoutes", addresses: ["10.0.0.1:1"] };
  daemon.broadcast(routes);
  await settle();
  expect(pushed).toEqual([routes]);
  client.retry();
  expect(count("direct")).toBe(1);
  client.retry(true);
  expect([count("direct"), count("relay")]).toEqual([2, 1]);
  await last("direct").open();
  client.retry(true);
  expect(count("direct")).toBe(2);
  client.stop();
});

it("中继先确认电脑离线时，之后的直连失败不覆盖原因", async () => {
  const { client, last, statuses } = setup();
  last("relay").fail(new OpenError("不在线", "offline"));
  await settle();
  last("direct").fail(new OpenError("连不上", "unreachable"));
  await settle();
  expect(statuses.at(-1)).toEqual(["connecting", "不在线"]);
  client.stop();
});

it("连不上时以中继的原因为准，限流隔 1 分钟，版本不支持不再重试", async () => {
  const { client, last, count, statuses } = setup();
  last("direct").fail(new OpenError("连不上", "unreachable"));
  await settle();
  last("relay").fail(new OpenError("太频繁", "relayLimited"));
  await settle();
  expect(statuses.at(-1)).toEqual(["connecting", "太频繁"]);
  client.retry();
  expect([count("direct"), count("relay")]).toEqual([2, 1]);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(count("relay")).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(count("relay")).toBe(2);
  last("relay").fail(new OpenError("版本不兼容", "relayUnsupported"));
  await vi.advanceTimersByTimeAsync(600_000);
  expect(count("relay")).toBe(2);
  expect(statuses.at(-1)).toEqual(["connecting", "版本不兼容"]);
  client.stop();
});

it("对方明确拒绝时全部停下，重新配对后再连；已有连接在用时不受影响", async () => {
  const { client, last, attempts, statuses } = setup();
  last("direct").fail(new OpenError("打洞失败", "unreachable"));
  await settle();
  last("relay").fail(new OpenError("不再信任", "rejected"));
  await vi.advanceTimersByTimeAsync(600_000);
  expect(statuses.at(-1)).toEqual(["rejected", "不再信任"]);
  expect(client.revoked).toBe(true);
  expect(attempts).toHaveLength(2);
  client.retry();
  expect(attempts).toHaveLength(2);
  client.retry(true);
  expect(client.revoked).toBe(false);
  expect(attempts.map(({ route }) => route)).toEqual([...ROUTES, ...ROUTES]);
  last("direct").fail(new OpenError("打洞失败", "unreachable"));
  await settle();
  await last("relay").open();
  client.retry();
  last("direct").fail(new OpenError("不再信任", "rejected"));
  await settle();
  expect(statuses.at(-1)).toEqual(["open", undefined]);
  client.stop();
});

it("版本不兼容时隔较长时间再试，窗口获得焦点时立即试，更新后恢复", async () => {
  const { client, last, count, statuses } = setup();
  last("direct").fail(new OpenError("版本不兼容", "incompatible"));
  await settle();
  last("relay").fail(new OpenError("不在线", "offline"));
  await settle();
  // 直连已经问到了原因，不被 relay 的盖掉。
  expect(statuses.at(-1)).toEqual(["rejected", "版本不兼容"]);
  expect(client.revoked).toBe(false);
  await vi.advanceTimersByTimeAsync(29_000);
  expect(count("direct")).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(count("direct")).toBe(2);
  last("direct").fail(new OpenError("版本不兼容", "incompatible"));
  await settle();
  client.retry();
  expect(count("direct")).toBe(3);
  await last("direct").open();
  expect(statuses.at(-1)).toEqual(["open", undefined]);
  expect(client.route).toBe("direct");
  client.stop();
});

it("业务握手被拒绝也按版本不兼容重试", async () => {
  const { client, last, count, statuses } = setup();
  last("direct").held = [];
  await last("direct").open();
  last("direct").receive({ type: "Reject", versions: { min: 98, max: 99 }, reason: "no-common-version" });
  expect(statuses.at(-1)?.[0]).toBe("rejected");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(count("direct")).toBe(2);
  await last("direct").open();
  expect(statuses.at(-1)?.[0]).toBe("open");
  client.stop();
});

it("对方只支持更新的协议时提示更新这台的 App，两条途径都一样", async () => {
  const { client, last, statuses } = setup();
  for (const route of ROUTES) {
    last(route).held = [];
    await last(route).open();
    last(route).receive({ type: "Reject", versions: { min: 98, max: 99 }, reason: "no-common-version" });
    expect(statuses.at(-1)).toEqual(["rejected", "后台服务的版本较新，请更新这台电脑上的 Tenon App"]);
  }
  client.stop();
});

it("连上后 10 秒没有完成协商就换下一次", async () => {
  const { client, last, count, statuses } = setup();
  last("direct").held = [];
  await last("direct").open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(last("direct").closed).toBe(true);
  expect(statuses.at(-1)).toEqual(["connecting", "电脑没有应答"]);
  await vi.advanceTimersByTimeAsync(250);
  expect(count("direct")).toBe(2);
  client.stop();
});

it("打开着的面板留在原来的连接上，那条断开时通知重新打开", async () => {
  const { client, last, openRelay } = setup();
  await openRelay();
  const relay = last("relay");
  relay.held = [];
  const onMessage = vi.fn<(payload: unknown) => void>();
  const onEnd = vi.fn<(reason?: string, lost?: boolean) => void>();
  const opening = client.openPanel({ type: "OpenPluginPanel", pluginId: "x", viewId: "y", locale: "zh" }, { onMessage, onEnd });
  const { requestId } = relay.sent.at(-1) as Request;
  await last("direct").open();
  relay.receive({ type: "Response", requestId, result: { type: "PluginPanelOpened", streamId: "panel", context: { locale: "zh" } } });
  const panel = await opening;
  await settle();
  expect(relay.closed).toBe(false);
  panel.credit(1);
  expect(relay.sent.at(-1)).toEqual({ type: "Credit", streamId: "panel", credit: 1 });
  relay.receive({ type: "PluginPanelData", streamId: "panel", payload: "hi" });
  expect(onMessage).toHaveBeenCalledWith("hi");
  relay.drop();
  expect(onEnd).toHaveBeenCalledWith(undefined, true);
  expect(client.route).toBe("direct");
  client.stop();
});

it("后台服务正在更新时没拨通，不算没能启动", async () => {
  const client = new ProtocolClient({ open: async () => { throw new OpenError("正在更新", failure); } });
  let failure: OpenError["failure"] = "updating";
  client.start();
  await settle();
  expect(client.failed).toBe(false);
  failure = undefined;
  client.retry();
  await settle();
  expect(client.failed).toBe(true);
  client.stop();
});
