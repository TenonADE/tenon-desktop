import type { DelegationItem, DelegationReceipt } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { grantText, useApp } from "@/state/store";
import { DelegationCard, DelegationsRow } from "./delegation-entries";

let expanded = "";
vi.mock("./scope", async (load) => ({ ...await load<typeof import("./scope")>(), useExpanded: (id: string) => [id === expanded, () => {}] }));
afterEach(() => { expanded = ""; vi.useRealTimers(); });

const work: DelegationItem["delegation"] = {
  type: "Delegation", id: "d", rootSessionId: "s", parentSessionId: "s", childSessionId: "c", depth: 1, deviceId: "dev", runtimeId: "dev:codex:a", projectId: "p", state: "completed", revision: 1,
};

const entry = (receipt?: Partial<DelegationReceipt>, extra: Partial<DelegationItem> = {}): DelegationItem => ({
  type: "delegation", id: "work", turnId: "t", status: "completed", task: "跑测试", notification: "after_turn",
  delegation: work,
  ...(receipt && { receipt: { turnId: "t1", revision: 1, status: "completed", text: "通过", ...receipt } }), ...extra,
});
const card = (...args: Parameters<typeof entry>) => renderToStaticMarkup(<DelegationCard sessionId="s" item={entry(...args)} />);
const words = (html: string) => html.replace(/<[^>]*>/g, "");

it("已取消且没有回复时只留一行，展开按钮和进入按钮并列", () => {
  const receipt = { status: "cancelled", text: "", reason: "用户停止", summary: { submitted: false, text: "" } } as const;
  const item = { delegation: { ...work, state: "cancelled", permissionMode: "full-access" } } as const;
  const html = card(receipt, item);
  expect(words(html)).toBe("跑测试Codex已取消");
  expect(html).toMatch(/<\/button><button[^>]*aria-label="展开"[^>]*aria-expanded="false"/);
  expanded = "work";
  const open = card(receipt, item);
  expect(open).toContain('aria-label="收起"');
  expect(open).toContain("Agent 没有提交结论");
  expect(open).toContain("权限：完全访问");
  expect(open).not.toMatch(/无回复|任务详情|取消委派/);
});

it("同组各自定位和展开，默认最多两行结论，展开看完整回复和遗留问题", () => {
  const cards = [
    entry({ text: "第一份全文", summary: { submitted: true, text: "第一份结论" } }, { id: "first" }),
    entry({ text: "第二份全文", summary: { submitted: true, text: "第二份结论", outcome: "partial", openIssues: ["还缺数据"] } }),
  ];
  const show = () => renderToStaticMarkup(<DelegationsRow item={{ type: "delegations", id: "first", turnId: "t", cards }} sessionId="s" />);
  const html = show();
  expect(html).toContain('data-reveal="first"');
  expect(html).toContain('data-reveal="work"');
  expect(html).toMatch(/line-clamp-2[^>]*>第二份结论/);
  expect(words(html)).toContain("只做完一部分遗留问题 1第二份结论展开");
  expect(html).not.toMatch(/全文|还缺数据/);
  expanded = "work";
  const open = words(show());
  expect(open).toContain("第二份全文");
  expect(open).toContain("还缺数据");
  expect(open).toContain("收起");
  expect(open).not.toContain("第一份全文");
});

it.each(["reported", "completed"] as const)("%s 时部分完成和受阻用中性色，决定优先并直接显示内容", (state) => {
  const item = { delegation: { ...work, state } };
  for (const [outcome, label] of [["partial", "只做完一部分"], ["blocked", "遇到阻碍，没法继续"]] as const) {
    const summary = { submitted: true, outcome, text: "结论" };
    const html = card({ summary }, item);
    expect(html).toContain(`text-fg-muted">${label}`);
    expect(html).not.toMatch(/已完成|这一轮已结束/);
    const decide = card({ summary: { ...summary, decision: "要改用新数据吗？" } }, item);
    expect(decide).toContain('text-status-waiting">需要你决定');
    expect(decide).toContain("要改用新数据吗？");
    expect(decide).not.toContain(label);
  }
});

it.each([["running", "进行中"], ["awaiting_input", "等待输入"], ["cancelled", "已取消"]] as const)(
  "%s 时保留当前状态，不显示上一轮的决定和结论状态", (state, label) => {
    const item = { delegation: { ...work, state } };
    const summary = { submitted: true, outcome: "partial", text: "上轮结论" } as const;
    const html = card({ summary: { ...summary, decision: "要改用新数据吗？" } }, item);
    expect(html).toContain(label);
    expect(html).not.toMatch(/需要你决定|要改用新数据吗/);
    expect(card({ summary }, item)).not.toContain("只做完一部分");
  },
);

it("普通回执预览回复，截取的摘要在展开后换成全文", () => {
  const text = "执行了 `pnpm test`，全部通过。";
  const receipt = { text, summary: { submitted: false, text: "执行了测试…" } };
  expect(words(card({ text }))).toContain("执行了 pnpm test，全部通过。展开");
  expect(words(card(receipt))).toContain("执行了测试…展开");
  expanded = "work";
  const open = card(receipt);
  expect(open).not.toContain("执行了测试…");
  expect(open).toContain("<code>pnpm test</code>");
  expect(open).toContain("Agent 没有提交结论");
});

it("交回情况、授权、独立工作区和起点只在展开后显示", () => {
  const item = { delegation: {
    ...work, base: { type: "Commit", value: "123456789" }, workspace: { path: "/worktrees/run", repositories: ["repo"], notice: "" },
    effectiveAccess: "collaborate", permissionRequest: { harness: "codex", parentMode: "auto", requestedMode: "full-access", decision: "allowOnce" },
  } } satisfies Partial<DelegationItem>;
  const receipt = { deliveredToTurnId: "t2", permissionMode: "full-access" } as const;
  const details = ["结果已交给本对话", "任务起点 · 1234567", "独立工作区 · /worktrees/run", "授权：协作", "创建授权 · 本次允许", "权限：完全访问"];
  const closed = card(receipt, item);
  for (const text of details) expect(closed).not.toContain(text);
  expect(card({})).not.toContain("尚未确认");
  expanded = "work";
  const open = card(receipt, item);
  for (const text of details) expect(open).toContain(text);
  expect(card({})).toContain("本对话尚未确认收到结果");
  expect(card(undefined, { notification: "none" })).toContain("结果不会自动交回");
  for (const html of [card({ partial: true }), card()]) expect(html).not.toMatch(/结果已交给|尚未确认|自动交回/);
});

it("状态未知时直接显示说明，原文放在悬停里", () => {
  const html = card(undefined, { reason: "Remote connection lost", delegation: { ...work, state: "unknown" } });
  expect(html).toContain("核对不上最新进度");
  expect(html).toContain('title="Remote connection lost"');
  expect(words(html)).not.toContain("Remote connection lost");
});

it("等待授权、档位变化、失败原因和待办处理地点无需展开，取消只在展开后可用", () => {
  const ask = { delegation: {
    ...work, state: "queued", childSessionId: undefined,
    permissionRequest: { harness: "codex", parentMode: "auto", requestedMode: "full-access" },
  } } as const;
  const waiting = card(undefined, ask);
  expect(waiting).toContain("等待授权");
  expect(waiting).toContain("自动 → 完全访问");
  const failed = card({
    text: "", reason: "测试运行失败", summary: { submitted: true, outcome: "blocked", text: "需要数据", decision: "更换测试数据吗？" },
  }, { delegation: { ...work, state: "failed" } });
  expect(failed).toContain("测试运行失败");
  expect(failed).toContain("需要数据");
  expect(failed).not.toMatch(/需要你决定|更换测试数据吗|遇到阻碍/);
  const item = {
    delegation: { ...work, state: "awaiting_input", targetPeerId: "b", deviceId: "B机" },
    pending: [{ deviceId: "B机", sessionId: "c", itemId: "a", turnId: "t", kind: "approval", status: "pending" }],
  } satisfies Partial<DelegationItem>;
  const pending = card(undefined, item);
  expect(words(pending)).toContain("待审批 1到 B机 上处理");
  expect(pending).not.toContain("取消委派");
  expanded = "work";
  expect(card(undefined, item)).toContain("取消委派");
  expect(card(undefined, ask)).not.toContain("取消委派");
  expect(card(undefined, { delegation: { ...item.delegation, cancelPending: true } })).not.toContain("取消委派");
});

it("只在有开始时间时计时，结束后用固定时长", () => {
  vi.useFakeTimers({ now: 75_000 });
  const running = { ...work, state: "running" } as const;
  expect(card(undefined, { delegation: running })).not.toContain("秒");
  expect(card(undefined, { delegation: running, startedAt: 10_000 })).toContain("1 分 05 秒");
  expect(card(undefined, { startedAt: 10_000, endedAt: 12_000 })).toContain("2 秒");
  expect(card(undefined, { startedAt: 10_000 })).not.toContain("秒");
});

it("搭档只写名字，授权说明仍写明 Agent", () => {
  const partner = { id: "p", name: "代码审查" };
  const html = card(undefined, { delegation: { ...work, partner } });
  expect(words(html)).toBe("跑测试代码审查已完成");
  expect(html).toContain('aria-label="委派给搭档“代码审查” · Codex"');
  expect(grantText(useApp.getState(), { ...work, partner,
    permissionRequest: { harness: "codex", parentMode: "auto", requestedMode: "full-access" } }))
    .toBe("当前对话为“自动”。委派给搭档“代码审查”（Codex）需要“完全访问”。");
});
