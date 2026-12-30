import { afterEach, expect, it, vi } from "vitest";
import type { JsonValue, PanelHost, PanelToPage } from "@tenonade/protocol/panel";
import type { CacheRequest } from "../../../shared/bridge";
import type { PanelHandlers, PanelStream } from "@/lib/client";
import { clientFor } from "@/state/connections";
import { UsageChannels } from "./usage-channels";

vi.mock("@/theme", () => ({}));
vi.mock("@/state/connections", () => ({ clientFor: vi.fn<typeof clientFor>() }));
afterEach(() => vi.unstubAllGlobals());

const saved = { since: 10, at: 100, days: { 1: "a", 2: "b" }, blocks: { 1: ["A"], 2: ["B"] } };

async function open(initial?: object) {
  let disk = initial && JSON.stringify(initial);
  const cache = async (req: CacheRequest) => {
    if (!("entry" in req) || req.entry !== "usage" || req.hostId !== "mac") throw new Error("Wrong cache key");
    if (req.write) disk = req.write;
    return disk;
  };
  vi.stubGlobal("window", { tenon: { cache } });
  const sent: Record<string, JsonValue>[] = [];
  const handlers: PanelHandlers[] = [];
  const stream: PanelStream = {
    context: { locale: "zh" }, credit: vi.fn<PanelStream["credit"]>(), close: vi.fn<PanelStream["close"]>(async () => {}),
    send: async data => { sent.push(data as typeof sent[number]); },
  };
  const openPanel = vi.fn<ReturnType<typeof clientFor>["openPanel"]>().mockImplementation(async (_, actions) => {
    handlers.push(actions);
    return stream;
  });
  vi.mocked(clientFor).mockReturnValue({ openPanel } as unknown as ReturnType<typeof clientFor>);
  const messages: JsonValue[] = [];
  let latest: PanelHost | undefined;
  const post = (message: PanelToPage) => {
    if (message.type === "hosts") latest = message.hosts[0];
    if (message.type === "message") messages.push(message.payload);
  };
  const channels = new UsageChannels().attach(post);
  const sync = async (status?: PanelHost["status"]) => {
    channels.sync(status ? [{ id: "mac", name: "Mac", icon: "", status }] : [], "usage", "usage", "zh");
    await vi.waitFor(() => expect(latest?.channel !== undefined).toBe(!!status), { interval: 1 });
  };
  await sync("opening");
  const query = async (id: number, refresh?: boolean, since = 10) => {
    messages.length = 0;
    const channel = channels.stream(latest!.channel!)!;
    channel.credit(20);
    await channel.send({ type: "query", id, since, ...(refresh !== undefined && { refresh }) });
  };
  const receive = (payload: Record<string, JsonValue>) =>
    handlers.at(-1)!.onMessage({ id: sent.at(-1)!.id!, ...payload });
  return { sent, handlers, messages, sync, query, receive, channels, post, stream, channel: () => latest?.channel, stored: () => disk && JSON.parse(disk) };
}

it("重启先读缓存，补写旧日、删除整日，只在收到完整清单后替换", async () => {
  const { messages, sent, query, receive, stored, channels } = await open(saved);
  await query(1);
  expect(sent).toHaveLength(0);
  expect(messages.slice(1)).toEqual([{ type: "batch", id: 1, data: "A" }, { type: "batch", id: 1, data: "B" }, { type: "done", id: 1 }]);
  await query(2, true);
  expect(sent[0]).toMatchObject({ type: "query", days: saved.days, since: 10, refresh: true });
  expect(sent[0]).not.toHaveProperty("revision");
  receive({ type: "scan", at: 200 });
  receive({ type: "blocks", blocks: [{ day: 1, data: "A1" }, { day: 1, data: "A2" }] });
  expect(stored()).toEqual(saved);
  receive({ type: "done", days: { 1: "x" }, revision: 7 });
  expect(stored()).toEqual({ since: 10, at: 200, days: { 1: "x" }, blocks: { 1: ["A1", "A2"] } });
  expect(messages.at(-1)).toEqual({ type: "done", id: 2, replaceDays: [1, 2] });
  await query(3, true);
  expect(sent.at(-1)).toMatchObject({ revision: 7 });
  receive({ type: "done", revision: 7 });
  expect(messages.at(-1)).toEqual({ type: "done", id: 3, replaceDays: [] });
  expect(messages).not.toContainEqual(expect.objectContaining({ type: "batch" }));
  channels.close();
});

it("半批断线、迟到的旧结果、清单缺块都不破坏上次结果，重连不沿用版本", async () => {
  const { messages, sent, query, receive, stored, channels, sync, handlers, channel } = await open(saved);
  const shown = channel();
  await query(1, true);
  receive({ type: "scan", at: 200 });
  receive({ type: "done", days: saved.days, revision: 7 });
  await query(2, true);
  receive({ type: "blocks", blocks: [{ day: 1, data: "partial" }] });
  await sync("offline");
  expect(channel()).toBe(shown);
  handlers[0]!.onMessage({ type: "done", id: sent.at(-1)!.id!, days: { 1: "partial" } });
  await query(3, undefined, 0);
  expect(messages[0]).toMatchObject({ type: "scan", at: 200, since: 10 });
  expect(messages[1]).toMatchObject({ data: "A" });
  await sync("opening");
  expect(channel()).toBe(shown);
  await query(31, true);
  expect(sent.at(-1)).not.toHaveProperty("revision");
  receive({ type: "scan", at: 250 });
  receive({ type: "done", days: saved.days, revision: 1 });
  expect(messages.at(-1)).toEqual({ type: "done", id: 31, replaceDays: [] });
  expect(messages).not.toContainEqual(expect.objectContaining({ type: "batch" }));
  await sync();
  await sync("opening");
  await query(4, true);
  expect(sent.at(-1)).not.toHaveProperty("revision");
  receive({ type: "scan", at: 300 });
  receive({ type: "done", days: { 2: "changed" } });
  expect(messages.at(-1)).toEqual({ type: "error", id: 4 });
  expect(stored()).toEqual(saved);
  channels.close();
});

it("离开后同范围复用在途查询，旧插件回退完整批次", async () => {
  const { channels, receive, sent, query, stored, messages, sync, post, stream } = await open();
  await query(1, true);
  channels.close();
  expect(stream.close).not.toHaveBeenCalled();
  channels.attach(post);
  await sync("opening");
  await query(8);
  expect(sent).toHaveLength(1);
  receive({ type: "scan", at: 100 });
  receive({ type: "batch", data: "full" });
  receive({ type: "done", revision: 1 });
  expect(messages.at(-1)).toEqual({ type: "done", id: 8 });
  expect(stored().blocks).toEqual({ full: ["full"] });
  await query(9, true, 0);
  expect(sent.at(-1)).toMatchObject({ days: {}, since: 0 });
  channels.close();
  receive({ type: "scan", at: 200 });
  receive({ type: "done", days: {} });
  expect(stored()).toEqual({ since: 0, at: 200, days: {}, blocks: {} });
  expect(stream.close).toHaveBeenCalled();
});
