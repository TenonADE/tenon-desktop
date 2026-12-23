import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PairingOffer } from "@tenonade/protocol/connection";
import type Bonjour from "bonjour-service";
import { expect, it, onTestFinished, vi } from "vitest";
import { HostDirectory } from "./hosts";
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
vi.mock("./remote-link", () => ({ openRemote: vi.fn<typeof openRemote>() }));

function connected(publicKey: Buffer, address: string) {
  return {
    host: { type: "HostHello" as const, deviceId: "mac", name: "Mac", publicKey }, address, clientId: "desktop-a",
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
  await expect(directory.connect(publicKey, new AbortController().signal)).rejects.toThrow("offline");
  expect(dial.mock.calls[0]?.[0]).toEqual(["10.0.0.1:43127", "10.0.0.2:43127"]);
  expect(dial.mock.calls[0]?.[2]).toEqual({
    trustedHost: { deviceId: "mac", publicKey: Buffer.from(publicKey, "base64url") },
  });
  expect(find).toHaveBeenCalledTimes(2);
  expect(directory.takePendingPeer(publicKey)).toBeUndefined();
  dial.mockResolvedValueOnce(connected(Buffer.from(publicKey, "base64url"), "10.0.0.2:43127"));
  await directory.connect(publicKey, new AbortController().signal);
  const update = directory.takePendingPeer(publicKey)!;
  expect(update).toMatchObject({
    addresses: ["10.0.0.2:43127", "10.0.0.1:43127"], pairedClientId: "desktop-a", restoreOutbound: false,
  });
  const reopened = new HostDirectory(dir);
  expect(reopened.takePendingPeer(publicKey)).toEqual(update);
  reopened.close();
  expect(directory.list()).toHaveLength(1);
  directory.remove(publicKey);
  expect(directory.list()).toEqual([]);
  await expect(directory.connect(publicKey, new AbortController().signal)).rejects.toThrow("请先配对");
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
  const pending = first.takePendingPeer(id)!;
  expect(pending.restoreOutbound).toBe(true);
  expect(first.takePendingPeer(id)).toEqual({ ...pending, restoreOutbound: false });
  first.close();
  const second = new HostDirectory(dir);
  expect(second.takePendingPeer(id)).toEqual({ ...pending, restoreOutbound: false });
  await invite(second);
  second.finishPeer(id, pending.updateId);
  const latest = second.takePendingPeer(id)!;
  expect(latest.restoreOutbound).toBe(true);
  expect(latest.updateId).not.toBe(pending.updateId);
  second.finishPeer(id, latest.updateId);
  second.close();
  const third = new HostDirectory(dir);
  expect(third.takePendingPeer(id)).toBeUndefined();
  third.close();
});

it("只有 relay 的邀请不拨号，说明电脑之间不能走 relay；同时有地址时只用地址", async () => {
  const dir = mkdtempSync(join(process.cwd(), ".hosts-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  find.mockReturnValue({ services: [], update() {}, expire() {}, stop() {} });
  const directory = new HostDirectory(dir);
  onTestFinished(() => directory.close());
  const publicKey = Buffer.alloc(32, 3);
  const relay = { url: "wss://relay.example.com", routeId: "rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq" };
  const pair = (addresses: string[]) =>
    directory.pair(new PairingOffer({ deviceId: "mac", publicKey, addresses, relay }).link, new AbortController().signal);
  const dial = vi.mocked(openRemote).mockClear();
  await expect(pair([])).rejects.toThrow("电脑之间不能走 relay");
  expect(dial).not.toHaveBeenCalled();
  dial.mockResolvedValueOnce(connected(publicKey, "10.0.0.1:43127"));
  await pair(["10.0.0.1:43127"]);
  expect(dial.mock.calls[0]?.[0]).toEqual(["10.0.0.1:43127"]);
});
