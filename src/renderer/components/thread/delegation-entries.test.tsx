import type { DelegationItem, DelegationReceipt } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DelegationCard } from "./delegation-entries";

const card = (receipt?: Partial<DelegationReceipt>, extra: Partial<DelegationItem> = {}) => renderToStaticMarkup(<DelegationCard sessionId="s" item={{
  type: "delegation", id: "work", turnId: "t", status: "completed", task: "跑测试", notification: "after_turn",
  delegation: { type: "Delegation", id: "d", rootSessionId: "s", parentSessionId: "s", childSessionId: "c", depth: 1, deviceId: "dev", runtimeId: "r", projectId: "p", state: "completed", revision: 1 },
  ...(receipt && { receipt: { turnId: "t1", revision: 1, status: "completed", text: "通过", ...receipt } }), ...extra,
}} />);

it("写明结果有没有交给发起的对话", () => {
  expect(card({ deliveredToTurnId: "t2" })).toContain("结果已交给本对话");
  expect(card({})).toContain("本对话尚未确认收到结果");
  expect(card(undefined, { notification: "none" })).toContain("结果不会自动交回");
});

it("还没有完整的结果时不提送达", () => {
  for (const html of [card({ partial: true }), card()]) expect(html).not.toMatch(/结果已交给|尚未确认|自动交回/);
});

it("状态未知时正文只显示说明，daemon 的原文放在悬停里", () => {
  const delegation: DelegationItem["delegation"] = {
    type: "Delegation", id: "d", rootSessionId: "s", parentSessionId: "s", childSessionId: "c", depth: 1, deviceId: "dev", runtimeId: "r", projectId: "p", state: "unknown", revision: 0,
  };
  const html = card(undefined, { reason: "Remote connection lost", delegation });
  expect(html).toContain("核对不上最新进度");
  expect(html).toContain('title="Remote connection lost"');
  expect(html.replace(/<[^>]*>/g, "")).not.toContain("Remote connection lost");
});

it("没有提交结论时，有回复、只有原因、什么都没有用同一句说明", () => {
  for (const [receipt, below] of [[{ text: "全文" }, "全文"], [{ text: "", reason: "Runtime exited" }, "Runtime exited"], [{ text: "" }, "（无回复）"]] as const) {
    const html = card({ ...receipt, summary: { submitted: false, text: receipt.text } });
    expect(html).toContain(">助手没有提交结论</p>");
    expect(html).toContain(below);
  }
});
