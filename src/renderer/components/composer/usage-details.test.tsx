import type { UsageRequest } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import * as usageState from "@/state/usage";
import { UsageDetails } from "./usage-details";

function show(...requests: UsageRequest[]): string {
  const records = vi.spyOn(usageState, "useRecords").mockReturnValue(requests.map((request) => ({ sessionId: "s", runtimeId: "a", runId: "r", turnId: "t", request })));
  const html = renderToStaticMarkup(<UsageDetails id="s" onClose={() => {}} />);
  records.mockRestore();
  return html;
}
const text = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");

it("总输入包括缓存命中，没有计时就不出现速度，也不写缺少的项", () => {
  const html = show({ at: 1, inputTokens: 10, cacheWriteTokens: 20, cacheReadTokens: 70 });
  expect(text(html)).toContain("|token 用量|输入|缓存命中|整个对话|100|70%|");
  expect(text(html)).toContain("暂无可用的主线计时");
  expect(html).not.toContain("速度");
  expect(html).not.toContain("输出");
});

it("主线按请求对齐首字和速度，子 Agent 不占测速位置", () => {
  const html = show(
    { at: 2, inputTokens: 1_000, outputTokens: 1_084, firstTokenMs: 1_900, durationMs: 11_900, model: "opus" },
    { at: 1, inputTokens: 500, outputTokens: 20, subagent: true },
  );
  expect(text(html)).toMatch(/ · 108 token\/秒 · 等首字 1\.9 秒 · opus\|输入 1K · 输出 1,084 · 共 11\.9 秒\|/);
  expect(text(html)).toContain("生成速度");
  expect(text(html)).toContain("首字延迟 · 中位数");
  expect(html.match(/data-request/g)).toHaveLength(1);
});

it("只测到首字的短回复保留等待读数，不把生成速度当作零", () => {
  const html = show({ at: 3, inputTokens: 12, outputTokens: 40, firstTokenMs: 85, durationMs: 201 });
  expect(text(html)).toContain("仅首字可测 · 等首字 85 ms");
  expect(html).not.toContain("0 token/秒");
  expect(html.match(/data-request/g)).toHaveLength(1);
});
