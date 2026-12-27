import type { DelegationItem, DelegationReceipt } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { grantText, useApp } from "@/state/store";
import { DelegationCard } from "./delegation-entries";

const work: DelegationItem["delegation"] = {
  type: "Delegation", id: "d", rootSessionId: "s", parentSessionId: "s", childSessionId: "c", depth: 1, deviceId: "dev", runtimeId: "r", projectId: "p", state: "completed", revision: 1,
};

const card = (receipt?: Partial<DelegationReceipt>, extra: Partial<DelegationItem> = {}) => renderToStaticMarkup(<DelegationCard sessionId="s" item={{
  type: "delegation", id: "work", turnId: "t", status: "completed", task: "跑测试", notification: "after_turn",
  delegation: work,
  ...(receipt && { receipt: { turnId: "t1", revision: 1, status: "completed", text: "通过", ...receipt } }), ...extra,
}} />);

it("尚未确认送达时直接提示，交付记录默认收起", () => {
  const delivered = card({ deliveredToTurnId: "t2" }, {
    delegation: { ...work, base: { type: "Commit", value: "123456789" }, workspace: { path: "/worktrees/only-this-task", repositories: ["repo"], notice: "" } },
  });
  expect(delivered).toContain("任务详情");
  expect(delivered).not.toMatch(/结果已交给|1234567|\/worktrees\/only-this-task/);
  expect(card({})).toContain("本对话尚未确认收到结果");
  expect(card(undefined, { notification: "none" })).toContain("任务详情");
});

it("还没有完整的结果时不提送达", () => {
  for (const html of [card({ partial: true }), card()]) expect(html).not.toMatch(/结果已交给|尚未确认|自动交回/);
});

it("状态未知时正文只显示说明，daemon 的原文放在悬停里", () => {
  const html = card(undefined, { reason: "Remote connection lost", delegation: { ...work, state: "unknown" } });
  expect(html).toContain("核对不上最新进度");
  expect(html).toContain('title="Remote connection lost"');
  expect(html.replace(/<[^>]*>/g, "")).not.toContain("Remote connection lost");
});

it("待授权的档位、失败原因和需用户决定的事项无需展开详情", () => {
  const waiting = card(undefined, { delegation: {
    ...work, state: "queued", childSessionId: undefined,
    permissionRequest: { harness: "codex", parentMode: "auto", requestedMode: "full-access" },
  } });
  expect(waiting).toContain("等待授权");
  expect(waiting).toContain("让 Agent 自己判断 → 完全放手");

  const failed = card({
    reason: "测试运行失败",
    summary: { submitted: true, outcome: "blocked", text: "复现后遇到阻碍", decision: "确认是否更换测试数据" },
  }, { delegation: { ...work, state: "failed" } });
  expect(failed).toContain("测试运行失败");
  expect(failed).toContain("复现后遇到阻碍");
  expect(failed).toContain("确认是否更换测试数据");
});

it("没有提交结论时，有回复、只有原因、什么都没有用同一句说明", () => {
  for (const [receipt, below] of [[{ text: "全文" }, "全文"], [{ text: "", reason: "Runtime exited" }, "Runtime exited"], [{ text: "" }, "（无回复）"]] as const) {
    const html = card({ ...receipt, summary: { submitted: false, text: receipt.text } });
    expect(html).toContain(">Agent 没有提交结论</p>");
    expect(html).toContain(below);
  }
});

it("由搭档做时写搭档的名字，旁边仍注明 Agent，授权说明也写明是谁", () => {
  const partner = { id: "p", name: "代码审查" };
  const html = card({}, { delegation: { ...work, runtimeId: "dev:codex:a", partner } });
  expect(html).toContain('aria-label="交给搭档「代码审查」 · Codex"');
  expect(html.replace(/<[^>]*>/g, "|")).toMatch(/\|交给搭档「代码审查」\|+Codex\|/);
  expect(card({}, { delegation: { ...work, runtimeId: "dev:codex:a" } })).toContain('aria-label="交给 Codex"');
  expect(grantText(useApp.getState(), { ...work, runtimeId: "dev:codex:a", partner,
    permissionRequest: { harness: "codex", parentMode: "auto", requestedMode: "full-access" } }))
    .toBe("当前对话为「让 Agent 自己判断」。交给搭档「代码审查」（Codex）需要「完全放手」。");
});
