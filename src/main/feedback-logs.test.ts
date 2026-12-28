import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, expect, it } from "vitest";
import { packLines, recentLines } from "./feedback-logs";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const now = Date.now();
const hour = 3_600_000;
const row = (ago: number, msg: string) => JSON.stringify({ level: 30, time: now - ago, msg });

it("只取最近 24 小时，两种日志按时间合并，不要半行、旧文件和其他文件", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tenon-feedback-logs-"));
  dirs.push(dir);
  const write = (name: string, ...lines: string[]) => writeFileSync(join(dir, name), lines.join("\n"));
  write("daily-1-a.jsonl", row(25 * hour, "过期"), row(3 * hour, "一"), row(hour, "三"), '{"time":' + now + ',"msg":"半');
  write("test-1-b.jsonl", row(2 * hour, "二"), "");
  write("daily-2-c.jsonl", row(hour, "旧文件"));
  utimesSync(join(dir, "daily-2-c.jsonl"), (now - 25 * hour) / 1000, (now - 25 * hour) / 1000);
  write("notes.jsonl", row(hour, "无关"));
  expect((await recentLines(dir, now)).map((line) => JSON.parse(line).msg)).toEqual(["一", "二", "三"]);
  expect(await recentLines(join(dir, "missing"), now)).toEqual([]);
});

it("压缩后超出上限时丢掉较早的整行，没有内容时不生成附件", async () => {
  const lines = Array.from({ length: 2000 }, (_, id) => JSON.stringify({ id, text: randomBytes(60).toString("hex") }));
  const all = (await packLines(lines))!;
  expect(gunzipSync(all).toString()).toBe(lines.join("\n") + "\n");
  const limit = Math.floor(all.length / 3);
  const cut = (await packLines(lines, limit))!;
  expect(cut.length).toBeLessThanOrEqual(limit);
  expect(cut.length).toBeGreaterThan(limit / 2);
  const kept = gunzipSync(cut).toString().split("\n").slice(0, -1);
  expect(kept).toEqual(lines.slice(-kept.length));
  expect(await packLines([])).toBeUndefined();
  expect(await packLines(lines.slice(0, 1), 10)).toBeUndefined();
});
