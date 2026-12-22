import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  expect(directory.list()).toHaveLength(1);
  directory.remove(publicKey);
  expect(directory.list()).toEqual([]);
  await expect(directory.connect(publicKey, new AbortController().signal)).rejects.toThrow("请先配对");
});
