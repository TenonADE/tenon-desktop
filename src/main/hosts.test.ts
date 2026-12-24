import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConnectionRejected, PairingOffer } from "@tenonade/protocol/connection";
import type Bonjour from "bonjour-service";
import { expect, it, onTestFinished, vi } from "vitest";
import { failureOf, HostDirectory } from "./hosts";
import { openRemote } from "./remote-link";

type Browser = Pick<Bonjour.Browser, "update" | "expire" | "stop"> & {
  services: Pick<Bonjour.Service, "txt" | "port" | "addresses">[];
};
const { find } = vi.hoisted(() => ({ find: vi.fn<() => Browser>() }));
vi.mock("bonjour-service", () => ({
  default: class {
    find = find;
    destroy() {}
  },
}));
vi.mock("./remote-link", async (original) => ({ ...await original<object>(), openRemote: vi.fn<typeof openRemote>(), clientIdOf: () => "desktop-a" }));

const relay = { url: "wss://relay.example.com", routeId: "rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq" };
const signal = new AbortController().signal;

function connected(publicKey: Buffer, address?: string) {
  return {
    host: { type: "HostHello" as const, deviceId: "mac", name: "Mac", publicKey }, address,
    link: { start() {}, send() {}, close() {} },
  };
}

it("重连优先尝试配对地址，只用与已固定公钥匹配的发现记录补充地址", async () => {
  const dir = mkdtempSync(join(process.cwd(), ".hosts-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const publicKey = Buffer.alloc(32, 1).toString("base64url");
  const other = Buffer.alloc(32, 2).toString("base64url");
  const host = { deviceId: "mac", name: "Mac", publicKey, addresses: ["10.0.0.1:43127"] };
  writeFileSync(join(dir, "paired-hosts.json"), JSON.stringify({ hosts: [host] }));
  const service = (pk: string, address: string) => ({
    txt: { v: "1", id: "mac", name: "Advertised name", pk }, port: 43127, addresses: [address],
  });
  find.mockReturnValue({
    services: [
      service(publicKey, "10.0.0.2"), service(other, "10.0.0.3"),
      service("bad", "10.0.0.4"), service(publicKey, "127.0.0.1"),
    ],
    update() {}, expire() {}, stop() {},
  });
  const directory = new HostDirectory(dir);
  onTestFinished(() => directory.close());
  expect(directory.list()).toEqual([{ id: publicKey, name: "Mac" }]);
  expect(() => directory.remove(other)).toThrow("请先配对");
  const dial = vi.mocked(openRemote);
  dial.mockRejectedValueOnce(new Error("offline"));
  await expect(directory.connect(publicKey, "direct", signal)).rejects.toThrow("offline");
  expect(dial.mock.calls[0]?.[0]).toEqual({ addresses: ["10.0.0.1:43127", "10.0.0.2:43127"] });
  // 早期配对的电脑没有 relay，不拨这条途径。
  expect(await directory.connect(publicKey, "relay", signal)).toBeUndefined();
  expect(dial.mock.calls[0]?.[2]).toEqual({
    trustedHost: { deviceId: "mac", publicKey: Buffer.from(publicKey, "base64url") },
  });
  expect(find).toHaveBeenCalledTimes(2);
  expect(directory.takePendingPeer(publicKey, false)).toBeUndefined();
  dial.mockResolvedValueOnce(connected(Buffer.from(publicKey, "base64url"), "10.0.0.2:43127"));
  await directory.connect(publicKey, "direct", signal);
  const update = directory.takePendingPeer(publicKey, false)!;
  expect(update).toMatchObject({
    addresses: ["10.0.0.2:43127", "10.0.0.1:43127"], pairedClientId: "desktop-a", restoreOutbound: false,
  });
  const reopened = new HostDirectory(dir);
  expect(reopened.takePendingPeer(publicKey, false)).toEqual(update);
  reopened.close();
  expect(directory.list()).toHaveLength(1);
  directory.remove(publicKey);
  expect(directory.list()).toEqual([]);
  await expect(directory.connect(publicKey, "direct", signal)).rejects.toThrow("请先配对");
});

it("只有接受新邀请的第一次关联能恢复出站，未完成的关联跨重启保留，旧回执不清新邀请", async () => {
  const dir = mkdtempSync(join(process.cwd(), ".hosts-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  find.mockReturnValue({ services: [], update() {}, expire() {}, stop() {} });
  const publicKey = Buffer.alloc(32, 2);
  const address = "10.0.0.1:43127";
  const invite = (directory: HostDirectory) => {
    const { link } = new PairingOffer({ deviceId: "mac", publicKey, addresses: [address] });
    vi.mocked(openRemote).mockResolvedValueOnce(connected(publicKey, address));
    return directory.pair(link, new AbortController().signal);
  };
  const first = new HostDirectory(dir);
  const { id } = await invite(first);
  const pending = first.takePendingPeer(id, false)!;
  expect(pending.restoreOutbound).toBe(true);
  expect(first.takePendingPeer(id, false)).toEqual({ ...pending, restoreOutbound: false });
  first.close();
  const second = new HostDirectory(dir);
  expect(second.takePendingPeer(id, false)).toEqual({ ...pending, restoreOutbound: false });
  await invite(second);
  second.finishPeer(id, pending.updateId, false);
  const latest = second.takePendingPeer(id, false)!;
  expect(latest.restoreOutbound).toBe(true);
  expect(latest.updateId).not.toBe(pending.updateId);
  second.finishPeer(id, latest.updateId, false);
  second.close();
  const third = new HostDirectory(dir);
  expect(third.takePendingPeer(id, false)).toBeUndefined();
  third.close();
});

function emptyDirectory(hosts?: object[]) {
  const dir = mkdtempSync(join(process.cwd(), ".hosts-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  find.mockReturnValue({ services: [], update() {}, expire() {}, stop() {} });
  if (hosts) writeFileSync(join(dir, "paired-hosts.json"), JSON.stringify({ hosts }));
  const reopen = () => {
    const directory = new HostDirectory(dir);
    onTestFinished(() => directory.close());
    return directory;
  };
  return { directory: reopen(), reopen, saved: () => JSON.parse(readFileSync(join(dir, "paired-hosts.json"), "utf8")).hosts[0] };
}

it.each([
  ["直连和 relay 都有", ["10.0.0.1:43127"], relay],
  ["只有 relay", [], relay],
  ["只有直连", ["10.0.0.1:43127"], undefined],
])("邀请里%s时全部保存，各条途径按保存的内容拨号", async (_, addresses, invited) => {
  const { directory, saved } = emptyDirectory();
  const publicKey = Buffer.alloc(32, 3);
  const { link } = new PairingOffer({ deviceId: "mac", publicKey, addresses, ...(invited && { relay: invited }) });
  const dial = vi.mocked(openRemote).mockClear().mockResolvedValueOnce(connected(publicKey, invited ? undefined : addresses[0]));
  const { id } = await directory.pair(link, signal);
  expect(dial.mock.calls[0]?.[0]).toMatchObject({ addresses, ...(invited && { relay: invited }) });
  expect(saved().addresses).toEqual(addresses);
  expect(saved().relay).toEqual(invited);
  // 本机 daemon 不支持 relay 又没有地址时登记不了，恢复出站的动作留到支持以后。
  expect(directory.takePendingPeer(id, false)).toMatchObject({ addresses, restoreOutbound: addresses.length > 0 });
  const pending = directory.takePendingPeer(id, true)!;
  expect(pending).toMatchObject({ addresses, restoreOutbound: !addresses.length });
  expect(pending.relay).toEqual(invited);
  expect(saved().pendingPeer).toBeDefined();

  dial.mockClear().mockResolvedValue(connected(publicKey, addresses[0]));
  expect(!!await directory.connect(id, "direct", signal)).toBe(addresses.length > 0);
  expect(!!await directory.connect(id, "relay", signal)).toBe(!!invited);
  expect(dial.mock.calls.map(([target]) => target)).toEqual([
    ...(addresses.length ? [{ addresses }] : []), ...(invited ? [{ addresses: [], relay: invited }] : []),
  ]);
});

it("对方明确拒绝时说明原因，并只有不再信任时停止重连", async () => {
  const { directory } = emptyDirectory([{ deviceId: "mac", name: "Mac", publicKey: "a", addresses: ["10.0.0.1:1"], relay }]);
  const cause = new ConnectionRejected("unknown_client");
  vi.mocked(openRemote).mockRejectedValue(cause);
  for (const route of ["direct", "relay"] as const) {
    await expect(directory.connect("a", route, signal)).rejects.toMatchObject({ message: "对方不再信任这台电脑，请重新配对", cause });
  }
  expect(failureOf(await directory.connect("a", "direct", signal).catch((error: unknown) => error))).toBe("rejected");
  vi.mocked(openRemote).mockRejectedValue(new ConnectionRejected("version"));
  const version: unknown = await directory.connect("a", "direct", signal).catch((error: unknown) => error);
  expect(version).toMatchObject({ message: "两台电脑的 Tenon 版本不兼容，请都更新到最新版" });
  expect(failureOf(version)).toBe("incompatible");
  vi.mocked(openRemote).mockReset();
});

it("旧文件直接可用，推送的地址整体替换，补上 relay，关掉后删除，空内容不清空", () => {
  // 早期版本写下的内容，没有 relay。
  const { directory, saved } = emptyDirectory([
    { deviceId: "mac", name: "Mac", publicKey: "a", addresses: ["10.0.0.1:1", "10.0.0.2:1"], lastAddress: "10.0.0.2:1" },
  ]);
  const push = (addresses: string[], direct: boolean, next?: typeof relay) =>
    directory.saveRoutes("a", { type: "HostRoutes", addresses, ...(next && { relay: next }) }, direct);
  expect(directory.list()).toEqual([{ id: "a", name: "Mac" }]);

  // 只补上 relay，直连地址没变，也要更新本机 daemon 的登记。
  expect(push(["10.0.0.1:1", "10.0.0.2:1"], true, relay)).toBe(true);
  expect(saved()).toMatchObject({ relay, lastAddress: "10.0.0.2:1" });
  const added = directory.takePendingPeer("a", true)!;
  expect(added).toMatchObject({ addresses: ["10.0.0.2:1", "10.0.0.1:1"], relay, pairedClientId: "desktop-a" });
  directory.finishPeer("a", added.updateId, true);
  expect(push(["10.0.0.1:1", "10.0.0.2:1"], true, { routeId: relay.routeId, url: relay.url })).toBe(false);
  expect(directory.takePendingPeer("a", true)).toBeUndefined();

  // 正在用的地址不在列表里时保留，本机 daemon 的登记跟着更新。
  expect(push(["10.0.0.3:1"], true, relay)).toBe(true);
  expect(saved().addresses).toEqual(["10.0.0.2:1", "10.0.0.3:1"]);
  expect(directory.takePendingPeer("a", false)).toMatchObject({ addresses: ["10.0.0.2:1", "10.0.0.3:1"], pairedClientId: "desktop-a", restoreOutbound: false });

  // 经 relay 连着时旧地址不再保留，也不再优先。
  expect(push(["10.0.0.4:1"], false, relay)).toBe(true);
  expect(saved()).toMatchObject({ addresses: ["10.0.0.4:1"], relay });
  expect(saved().lastAddress).toBeUndefined();

  expect(push([], false)).toBe(false);
  expect(saved()).toMatchObject({ addresses: ["10.0.0.4:1"], relay });
  expect(push([], false, relay)).toBe(true);
  expect(saved()).toMatchObject({ addresses: [], relay });
  expect(directory.takePendingPeer("a", true)).toMatchObject({ addresses: [], relay });
  const moved = { ...relay, url: "wss://other.example.com" };
  expect(push([], false, moved)).toBe(true);
  expect(directory.takePendingPeer("a", true)).toMatchObject({ addresses: [], relay: moved });
  expect(push(["10.0.0.5:1"], false)).toBe(true);
  expect(saved().relay).toBeUndefined();
  expect(directory.takePendingPeer("a", false)).toMatchObject({ addresses: ["10.0.0.5:1"] });
  expect(directory.takePendingPeer("a", true)?.relay).toBeUndefined();
});

it("本机 daemon 第一次支持 relay 时，只给已保存 relay 的电脑补登记一次，重启后不重复", () => {
  const host = { deviceId: "mac", name: "Mac", addresses: ["10.0.0.1:1"] };
  // 桌面端以前保存了 relay，但登记时没有带上。
  const { directory, saved, reopen } = emptyDirectory([{ ...host, publicKey: "a", relay }, { ...host, publicKey: "b" }]);
  expect(directory.takePendingPeer("a", false)).toBeUndefined();
  expect(directory.takePendingPeer("b", true)).toBeUndefined();
  const pending = directory.takePendingPeer("a", true)!;
  expect(pending).toMatchObject({ addresses: ["10.0.0.1:1"], relay, pairedClientId: "desktop-a", restoreOutbound: false });
  // 没登记完就重启，待办还在。
  expect(reopen().takePendingPeer("a", true)).toEqual(pending);
  directory.finishPeer("a", pending.updateId, true);
  expect(directory.takePendingPeer("a", true)).toBeUndefined();
  expect(reopen().takePendingPeer("a", true)).toBeUndefined();

  // 在旧 daemon 上登记的只有地址，升级后再补。
  directory.saveRoutes("a", { type: "HostRoutes", addresses: ["10.0.0.2:1"], relay }, false);
  directory.finishPeer("a", directory.takePendingPeer("a", false)!.updateId, false);
  expect(saved().pendingPeer).toBeUndefined();
  expect(directory.takePendingPeer("a", false)).toBeUndefined();
  expect(directory.takePendingPeer("a", true)).toMatchObject({ addresses: ["10.0.0.2:1"], relay });
});
