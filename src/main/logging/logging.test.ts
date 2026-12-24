import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { errorInfo } from "../../shared/logging";
import { Logs } from "./index";
import { LogFiles, minFree } from "./files";

const hour = 3_600_000;
let root: string;
let dir: string;
let logs: Logs;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "desktop-logs-"));
  dir = join(root, "logs");
});
afterEach(async () => {
  await logs?.close();
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

const read = (kind: string) => readdirSync(dir).filter(name => name.startsWith(kind + "-"))
  .map(name => readFileSync(join(dir, name), "utf8")).join("");
const hello = { kind: "protocol", hostId: "local", type: "Hello", direction: "send", length: 50 } as const;

it("测试默认关闭，重启、清空不延长两小时，到期立即停记", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  logs = await new Logs(root, "beta").start();
  expect(await logs.status()).toMatchObject({ testEnabled: false, sizeBytes: 0, writeStopped: false });
  logs.renderer(hello);
  const until = Date.now() + 7_200_000;
  expect(await logs.status(true)).toMatchObject({ testExpiresAt: until, sizeBytes: 0 });
  expect(statSync(join(root, "test-logging-until")).mode & 0o777).toBe(0o600);
  await logs.close();
  vi.setSystemTime(until - 1);
  logs = await new Logs(root, "beta").start();
  logs.renderer(hello);
  expect((await logs.status()).sizeBytes).toBeGreaterThan(0);
  expect(await logs.status("clear")).toMatchObject({ sizeBytes: 0, testEnabled: true, testExpiresAt: until });
  vi.setSystemTime(until);
  logs.renderer(hello);
  expect(await logs.status()).toMatchObject({ testEnabled: false, sizeBytes: 0 });
});

it("内测版默认打开，超过两小时仍记录，关闭后重启仍关闭，可以再打开", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const state = join(root, "test-logging-until");
  logs = await new Logs(root, "alpha").start();
  expect(await logs.status()).toMatchObject({ testEnabled: true, testExpiresAt: Date.now() + 2 * hour });
  vi.setSystemTime(Date.now() + 3 * hour);
  await logs.maintain();
  logs.renderer(hello);
  expect(await logs.status()).toMatchObject({ testEnabled: true, testExpiresAt: Date.now() + 2 * hour });
  expect(read("test")).toContain("Hello");
  expect((await logs.status(false)).testEnabled).toBe(false);
  expect(readFileSync(state, "utf8")).toBe("0");
  await logs.close();
  vi.setSystemTime(Date.now() + 3 * hour);
  logs = await new Logs(root, "alpha").start();
  expect((await logs.status("clear")).testEnabled).toBe(false);
  logs.renderer(hello);
  expect((await logs.status()).sizeBytes).toBe(0);
  expect((await logs.status(true)).testEnabled).toBe(true);
  await logs.close();
  logs = await new Logs(root, "alpha").start();
  expect((await logs.status()).testEnabled).toBe(true);
});

it("正式版忽略旧状态文件，不能打开，仍清理旧测试日志，可以清空", async () => {
  mkdirSync(dir);
  const old = (age: number) => join(dir, "test-" + (Date.now() - age * 24 * hour) + "-abc.jsonl");
  const expired = old(3), recent = old(1);
  for (const path of [expired, recent]) writeFileSync(path, "{}\n");
  writeFileSync(join(root, "test-logging-until"), String(Date.now() + hour));
  logs = await new Logs(root, "stable").start();
  expect(existsSync(expired)).toBe(false);
  expect(existsSync(recent)).toBe(true);
  expect((await logs.status()).testEnabled).toBe(false);
  expect(await logs.status(true)).not.toHaveProperty("testExpiresAt");
  logs.renderer(hello);
  expect(await logs.status()).toMatchObject({ testEnabled: false, sizeBytes: 3 });
  expect((await logs.status("clear")).sizeBytes).toBe(0);
});

it.each([
  ["alpha", undefined, "beta", false],
  ["alpha", false, "beta", false],
  ["alpha", false, "stable", false],
  ["beta", undefined, "alpha", true],
  ["beta", true, "alpha", true],
  ["beta", false, "alpha", true],
  ["beta", true, "stable", false],
  ["stable", undefined, "alpha", true],
] as const)("从 %s（操作 %s）换到 %s 三小时后，测试日志打开为 %s", async (from, action, to, enabled) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  logs = await new Logs(root, from).start();
  await logs.status(action);
  await logs.close();
  vi.setSystemTime(Date.now() + 3 * hour);
  logs = await new Logs(root, to).start();
  expect((await logs.status()).testEnabled).toBe(enabled);
});

it("单文件按 2 MB 轮转，启动、追加、定时清理分别遵守 10 MB / 7 天和 20 MB / 3 天", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  mkdirSync(dir);
  const files = new LogFiles(dir, "daily");
  const row = "x".repeat(1_000_000) + "\n";
  await files.append([row]);
  await files.append([row]);
  expect(readdirSync(dir)).toHaveLength(2);
  await files.scan(true);
  const day = 86_400_000;
  const now = Date.now();
  for (const [kind, limit, days] of [["daily", 10_000_000, 7], ["test", 20_000_000, 3]] as const) {
    for (const age of [days, 0]) {
      const path = join(dir, kind + "-" + (now - age * day) + "-abc.jsonl");
      writeFileSync(path, "{}\n");
      if (!age) truncateSync(path, limit - 10);
    }
  }
  logs = await new Logs(root, "beta").start();
  expect(readdirSync(dir)).toHaveLength(2);
  expect((await logs.status(true)).sizeBytes).toBe(29_999_980);
  logs.dailyEvent("Desktop started");
  logs.renderer(hello);
  const size = (await logs.status()).sizeBytes;
  expect(size).toBeLessThan(1000);
  expect(size).toBe(Buffer.byteLength(read("daily") + read("test")));
  vi.setSystemTime(now + 3 * day);
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect((await logs.status()).sizeBytes).toBeLessThan(size);
  expect(read("daily")).toContain("Desktop started");
  expect(read("test")).toBe("");
});

it("低磁盘空间或写入失败时停写并提示，恢复后沿用到期时间", async () => {
  let space = minFree;
  const notify = vi.fn<() => void>();
  logs = await new Logs(root, "beta", async () => space, notify).start();
  const { testExpiresAt } = await logs.status(true);
  space--;
  logs.dailyEvent("Desktop started");
  expect(await logs.status()).toMatchObject({ writeStopped: true, sizeBytes: 0 });
  expect(notify).toHaveBeenCalledTimes(1);
  space++;
  await logs.maintain();
  expect(await logs.status()).toMatchObject({ writeStopped: false, testExpiresAt });
  renameSync(dir, dir + "-saved");
  logs.renderer(hello);
  expect(await logs.status()).toMatchObject({ writeStopped: true });
  expect(notify).toHaveBeenCalledTimes(2);
});

it.each(["directory", "file", "state"])("不跟随符号链接 %s", async target => {
  const path = join(root, "outside");
  if (target === "directory") {
    mkdirSync(path);
    symlinkSync(path, dir);
  } else {
    mkdirSync(dir);
    writeFileSync(path, "private");
    symlinkSync(path, target === "file" ? join(dir, "daily-1-abc.jsonl") : join(root, "test-logging-until"));
  }
  logs = await new Logs(root, "beta").start();
  logs.dailyEvent("Desktop started");
  expect((await logs.status()).writeStopped).toBe(true);
  expect(target === "directory" ? readdirSync(path) : readFileSync(path, "utf8")).toEqual(target === "directory" ? [] : "private");
});

it("只写受限元数据和调用帧，忽略透传的正文、令牌、路径、邀请、公钥和 SSH 目标", async () => {
  logs = await new Logs(root, "beta").start();
  await logs.status(true);
  const requestId = randomUUID();
  const projectId = "/Users/PRIVATE/project";
  const extra = { command: "PRIVATE_COMMAND", text: "PRIVATE_TEXT", output: "PRIVATE_OUTPUT", token: "sk-PRIVATE",
    link: "tenon://pair?PRIVATE", target: "PRIVATE@host", input: "PRIVATE_INPUT", key: "PRIVATE_KEY" };
  logs.renderer({ ...hello, ...extra, requestId, projectId, hostId: "PRIVATE_PUBLIC", type: "Request", commandType: "SendTurn" });
  logs.renderer({ kind: "action", action: "navigate", projectId, before: "plugins", after: "settings", ...extra });
  logs.renderer({ kind: "action", action: "editing", hostId: "PRIVATE_PUBLIC", projectId, ...extra });
  const error = new Error("PRIVATE\n    at PRIVATE (PRIVATE.js:1:2)");
  error.stack = "Error: " + error.message + "\n    at run (/PRIVATE/app.js:2:8)";
  logs.renderer({ kind: "exception", rejection: false, ...errorInfo(error) });
  await logs.close();
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  for (const name of readdirSync(dir)) expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
  const daily = read("daily");
  const detail = read("test");
  expect(daily + detail).not.toContain("PRIVATE");
  expect(daily).toContain(requestId);
  expect(daily).toMatch(/"action":"editing","host":"host#[a-f0-9]+","projectId":"path#[a-f0-9]+"/);
  expect(daily).not.toContain("before");
  expect(daily).toContain('"stack":[{"function":"run","file":"app.js","line":2,"column":8}]');
  expect(detail).toContain('"before":"plugins","after":"settings"');
  expect(detail).toContain('"commandType":"SendTurn"');
  expect(new Set((daily + detail).match(/path#[a-f0-9]+/g)).size).toBe(1);
});
