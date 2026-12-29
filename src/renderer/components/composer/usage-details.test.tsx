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
  expect(text(html)).toContain("|token 用量|输入|缓存命中|本轮|–|–|整个对话|100|70%|");
  expect(text(html)).toContain("|输入 100（命中 70%）|");
  expect(html).not.toContain("速度");
  expect(html).not.toContain("输出");
});

it("有计时的请求写速度、等首字和总耗时，没有计时的留空", () => {
  const html = show(
    { at: 2, inputTokens: 1_000, outputTokens: 1_084, firstTokenMs: 1_900, durationMs: 11_900, model: "opus" },
    { at: 1, inputTokens: 500, outputTokens: 20, subagent: true },
  );
  expect(text(html)).toMatch(/ · 108 token\/秒 · 等首字 1\.9 秒 · opus\|输入 1K · 输出 1,084 · 共 11\.9 秒\|/);
  expect(text(html)).toContain("|速度|输入|");
  expect(html).toMatch(/aria-selected="false" aria-label="[^"]* · 子 Agent · 输入 500 · 输出 20"/);
});
