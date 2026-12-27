import { decodeMessage, type Command, type DelegationItem } from "@tenonade/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DemoMode } from "../../shared/design";
import { ProtocolClient } from "../lib/client";
import { itemsOf, type MockDaemon } from "../lib/mock/mock-daemon";
import { demoRemote } from "../lib/mock/scenario";
import { useDemo } from "./demo";
import { designHosts } from "./hosts";

const clients: ProtocolClient[] = [];
afterEach(() => {
  vi.useRealTimers();
  useDemo.setState(useDemo.getInitialState(), true);
  for (const client of clients.splice(0)) client.stop();
});

function hostsOf(mode: DemoMode) {
  useDemo.setState({ mode });
  return designHosts();
}

async function connect(daemon: MockDaemon): Promise<ProtocolClient> {
  const client = new ProtocolClient({ open: daemon.open });
  clients.push(client);
  client.start();
  await vi.waitFor(() => expect(client.features.logManagement).toBe(true));
  return client;
}

const counts = (mode: DemoMode) => {
  const hosts = hostsOf(mode);
  const local = hosts[0]!.daemon;
  const sessions = [...local.sessions.values()].map((s) => s.session);
  return {
    hosts: hosts.length, projects: local.projects.filter(({ kind }) => kind !== "scratch").length,
    sessions: sessions.length, archived: sessions.filter(({ archived }) => archived).length,
    ready: local.runtimes.filter(({ discoveryStatus }) => discoveryStatus === "ready").map(({ id }) => id),
  };
};

const create: Command = { type: "CreateSession", runtimeId: "rt-claude" };

describe("演示数据的档位", () => {
  it("各档的数量", () => {
    expect(counts("fresh")).toEqual({ hosts: 1, projects: 0, sessions: 0, archived: 0, ready: ["rt-claude", "rt-codex"] });
    expect(counts("started")).toEqual({ hosts: 1, projects: 1, sessions: 3, archived: 0, ready: ["rt-claude", "rt-codex"] });
    const daily = counts("daily");
    expect(daily.hosts).toBe(2);
    const started = performance.now();
    const many = counts("many");
    console.info({ daily, many, manyMs: Math.round(performance.now() - started) });
    expect(many).toMatchObject({ hosts: 4, projects: daily.projects + 12, sessions: daily.sessions + 193, archived: daily.archived + 40 });
  });
});

describe("叠加情况", () => {
  it("操作失败只挡会改数据的请求", async () => {
    const client = await connect(hostsOf("fresh")[0]!.daemon);
    useDemo.setState({ failing: true });
    await expect(client.request(create)).rejects.toThrow("演示：操作失败");
    await expect(client.request({ type: "ListSessions" })).resolves.toMatchObject({ sessions: [] });
  });

  it("加载很慢对后来添加的电脑也生效", async () => {
    hostsOf("daily");
    const client = await connect(demoRemote("studio"));
    vi.useFakeTimers();
    useDemo.setState({ slow: true });
    const done = vi.fn<() => void>();
    void client.request({ type: "ListProjects" }).then(done);
    await vi.advanceTimersByTimeAsync(2400);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalled();
  });

  it("Agent 未登录，关掉后还原", () => {
    const { daemon } = hostsOf("daily")[0]!;
    const statuses = () => daemon.runtimes.map(({ discoveryStatus }) => discoveryStatus);
    const before = statuses();
    useDemo.setState({ loggedOut: true });
    expect(statuses()).not.toContain("ready");
    // 不合协议的 Agent 会被界面整条丢掉。
    for (const runtime of daemon.runtimes) expect(() => decodeMessage({ type: "RuntimeUpdated", runtime })).not.toThrow();
    useDemo.setState({ loggedOut: false });
    expect(statuses()).toEqual(before);
  });

  it("能取消交办，卡片改成已取消", async () => {
    const { daemon } = hostsOf("daily")[0]!;
    const client = await connect(daemon);
    const card = () => [...daemon.sessions.values()].flatMap((s) => itemsOf(s.log))
      .find((item) => item.type === "delegation" && item.delegation.id === "dl-bench") as DelegationItem;
    await client.request({ type: "CancelDelegation", sessionId: card().delegation.parentSessionId, delegationId: "dl-bench" });
    expect(card().delegation.state).toBe("cancelled");
  });

  it("其他电脑离线", async () => {
    const [local, macbook] = hostsOf("daily");
    useDemo.setState({ offline: true });
    expect([local!.daemon.online, macbook!.daemon.online]).toEqual([true, false]);
    useDemo.setState({ offline: false });
    expect(macbook!.daemon.online).toBe(true);
  });
});
