import { PROTOCOL_VERSIONS, type Credit, type Request, type SessionEvent, type Snapshot, type Subscribe } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { ProtocolClient, type ConnectionStatus } from "./client";
import { MockDaemon } from "./mock/mock-daemon";

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function setup(options: { creditWindow?: number } = {}) {
  const daemon = new MockDaemon();
  const statuses: ConnectionStatus[] = [];
  const client = new ProtocolClient({
    open: daemon.open,
    onStatus: (status) => statuses.push(status),
    creditWindow: options.creditWindow ?? 8,
    reconnectDelaysMs: [0],
  });
  const session = daemon.createSession("p", "rt");
  const events: SessionEvent[] = [];
  const snapshots: Snapshot[] = [];
  const handlers = { onEvent: (e: SessionEvent) => events.push(e), onSnapshot: (s: Snapshot) => snapshots.push(s) };
  const say = (text: string) =>
    daemon.append(session.id, { type: "ItemAdded", item: { type: "notice", id: daemon.id("n"), status: "completed", text } });
  const commands = <T extends Request["command"]["type"]>(type: T) =>
    daemon.received
      .filter((m): m is Request => m.type === "Request" && m.command.type === type)
      .map((m) => m.command as Extract<Request["command"], { type: T }>);
  const credits = () => daemon.received.filter((m): m is Credit => m.type === "Credit").map((m) => m.credit);
  return { daemon, client, session, events, snapshots, handlers, say, commands, credits, statuses };
}

describe("ProtocolClient", () => {
  it("握手后才发请求，并按 requestId 关联响应", async () => {
    const { client, daemon, statuses } = setup();
    client.start();
    await settle();
    expect(daemon.received[0]).toMatchObject({ type: "Hello", versions: PROTOCOL_VERSIONS });
    expect(statuses.at(-1)).toBe("open");
    const [sessions, runtimes] = await Promise.all([
      client.request({ type: "ListSessions" }),
      client.request({ type: "ListRuntimes" }),
    ]);
    expect(sessions.type).toBe("ListSessionsResult");
    expect(sessions.sessions).toHaveLength(1);
    expect(runtimes.type).toBe("ListRuntimesResult");
    client.stop();
  });

  it("命令失败时以 RequestError 拒绝", async () => {
    const { client } = setup();
    client.start();
    await settle();
    await expect(client.request({ type: "GetSnapshot", sessionId: "nope" })).rejects.toMatchObject({
      error: { type: "CommandError", code: "mock" },
    });
    client.stop();
  });

  it("重启客户端后写请求不会复用旧的幂等回执", async () => {
    const daemon = new MockDaemon();
    for (let n = 0; n < 2; n++) {
      const client = new ProtocolClient({ open: daemon.open });
      client.start();
      await settle();
      await client.request({ type: "CreateSession", projectId: "p", runtimeId: "rt" });
      client.stop();
    }
    const requests = daemon.received.filter((message) => message.type === "Request");
    expect(new Set(requests.map((request) => request.requestId)).size).toBe(2);
  });

  it("断线后按 cursor 重新订阅，只补推之后的事件", async () => {
    const { client, daemon, session, events, handlers, say, commands, statuses } = setup();
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    await settle();
    say("a");
    say("b");
    await settle();
    const before = events.map((e) => e.seq);
    expect(before).toEqual([1, 2, 3]);

    daemon.dropConnections();
    // 断线期间产生的事件。
    say("c");
    say("d");
    await settle();

    expect(statuses).toContain("reconnecting");
    expect(statuses.at(-1)).toBe("open");
    expect(commands("Subscribe").map((c) => c.cursor)).toEqual([0, 3]);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(client.cursorOf(session.id)).toBe(5);
    client.stop();
  });

  it("重复补推的事件按 seq 去重", async () => {
    const { client, daemon, session, events, handlers, say } = setup();
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    say("a");
    await settle();
    daemon.replayOverlap = 2;
    daemon.dropConnections();
    say("b");
    await settle();
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    client.stop();
  });

  it("用 Credit 控制背压：先给一个窗口，每消费半个窗口补发一次", async () => {
    const { client, session, events, handlers, say, credits } = setup({ creditWindow: 4 });
    for (let i = 0; i < 9; i++) say(String(i)); // 加上 SessionCreated 共 10 条
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    await settle();

    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(credits()).toEqual([4, 2, 2, 2, 2, 2]);
    // daemon 发出的条数从不超过已授予的额度。
    expect(events.length).toBeLessThanOrEqual(credits().reduce((a, b) => a + b, 0));
    client.stop();
  });

  it("额度用完且未补发时 daemon 暂停发送", async () => {
    const { client, daemon, session, handlers, say } = setup({ creditWindow: 4 });
    client.start();
    await settle();
    const seen: number[] = [];
    client.subscribe(session.id, { ...handlers, onEvent: (e) => seen.push(e.seq) });
    await settle();
    // 拦截客户端发出的 Credit，模拟渲染层还没处理完。
    const open = daemon.received.length;
    const realSend = (daemon as unknown as { receive: (...args: unknown[]) => void }).receive.bind(daemon);
    (daemon as unknown as { receive: (c: unknown, m: { type: string }) => void }).receive = (c, m) => {
      if (m.type !== "Credit") realSend(c, m);
    };
    for (let i = 0; i < 10; i++) say(String(i));
    await settle();
    // 初始窗口 4：SessionCreated 占 1，之后只再收到 3 条。
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(daemon.received.length).toBe(open);
    client.stop();
  });

  it("收到 SnapshotRequired 时拉快照，并从快照的 cursor 重新订阅", async () => {
    const { client, daemon, session, events, snapshots, handlers, say, commands } = setup();
    for (let i = 0; i < 5; i++) say(String(i));
    daemon.compact(session.id, 4);
    client.start();
    await settle();
    client.subscribe(session.id, handlers);
    await settle();

    expect(commands("GetSnapshot")).toHaveLength(1);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.cursor).toBe(6);
    expect(events).toHaveLength(0);
    expect(commands("Subscribe").map((c: Subscribe) => c.cursor)).toEqual([0, 6]);
    expect(commands("Unsubscribe")).toHaveLength(1);

    say("after");
    await settle();
    expect(events.map((e) => e.seq)).toEqual([7]);
    client.stop();
  });

  it("daemon 拒绝版本时停止重连", async () => {
    const statuses: ConnectionStatus[] = [];
    let opened = 0;
    const client = new ProtocolClient({
      reconnectDelaysMs: [0],
      onStatus: (status) => statuses.push(status),
      open: async (handlers) => {
        opened++;
        return {
          send: () =>
            queueMicrotask(() =>
              handlers.onLine(JSON.stringify({ type: "Reject", versions: { min: 2, max: 3 }, reason: "too-old" })),
            ),
          close: () => {},
        };
      },
    });
    client.start();
    await settle();
    expect(statuses.at(-1)).toBe("rejected");
    expect(opened).toBe(1);
  });
});
