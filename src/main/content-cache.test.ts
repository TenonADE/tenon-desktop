import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { ContentCache } from "./content-cache";

async function directory() {
  const root = await mkdtemp(join(tmpdir(), "tenon-content-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}

it("各机独立，重启后能读，归档与移除不会被在途写入复活", async () => {
  const root = await directory();
  const cache = new ContentCache(root, "/dev");
  const a = { hostId: "a", entry: { sessionId: "../s" } };
  const b = { ...a, hostId: "b" };
  await cache.access({ ...a, write: "first" });
  void cache.access({ ...b, write: "other" });
  await cache.draining;
  expect(cache.draining).toBeUndefined();
  const reopened = new ContentCache(root, "/dev");
  expect(await reopened.access(a)).toBe("first");
  await reopened.access({ hostId: "a", keep: [] });
  expect(await reopened.access(a)).toBeUndefined();
  expect(await reopened.access(b)).toBe("other");
  void reopened.access({ ...b, write: "changed" });
  await reopened.access({ hostId: "b", forget: true });
  expect(await reopened.access(b)).toBeUndefined();
});

it("关窗期间永久删除只清对应的正文、角标和阅读位置", async () => {
  const cache = new ContentCache(await directory(), "/dev");
  const list = { hostId: "local", entry: "list" } as const;
  const a = { hostId: "local", entry: { sessionId: "a" } };
  const b = { hostId: "local", entry: { sessionId: "b" } };
  await cache.access({ ...list, write: JSON.stringify({
    sessions: [{ id: "a" }, { id: "b" }], agents: ["a"], activities: { a: 1, b: 2 }, positions: { a: 3, b: 4 },
  }) });
  void cache.access({ ...a, write: "first" });
  void cache.access({ ...b, write: "second" });
  await cache.access({ hostId: "local", deleted: ["a"] });
  expect(await cache.access(a)).toBeUndefined();
  expect(await cache.access(b)).toBe("second");
  expect(JSON.parse((await cache.access(list))!)).toEqual({ sessions: [{ id: "b" }], agents: [], activities: { b: 2 }, positions: { b: 4 } });
});

it("正文按总字节数淘汰最久没看的，列表、用量和不同的本机目录独立", async () => {
  const root = await directory();
  const cache = new ContentCache(root, "/one", 6);
  const a = { hostId: "local", entry: { sessionId: "a" } };
  const b = { hostId: "remote", entry: { sessionId: "b" } };
  const c = { hostId: "remote", entry: { sessionId: "c" } };
  await cache.access({ ...a, write: "本" });
  await cache.access({ ...b, write: "abc" });
  await cache.access({ hostId: "local", entry: "list", write: "projects" });
  await cache.access({ hostId: "remote", entry: "usage", write: "daily usage" });
  const reopened = new ContentCache(root, "/one", 6);
  expect(await reopened.access(a)).toBe("本");
  await reopened.access({ ...c, write: "xyz" });
  expect(await reopened.access(b)).toBeUndefined();
  expect(await reopened.access(c)).toBe("xyz");
  expect(await reopened.access(a)).toBe("本");
  expect(await reopened.access({ hostId: "local", entry: "list" })).toBe("projects");
  expect(await reopened.access({ hostId: "remote", entry: "usage" })).toBe("daily usage");
  expect(await new ContentCache(root, "/two").access(a)).toBeUndefined();
});
