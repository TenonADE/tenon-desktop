import type { AttentionRef, Delegation, DelegationItem, PeerTarget } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { describeDelegation, peerProblem, pendingSummary, shortBase } from "./peers";

const commit = "4f2a9c1e0b7d3a6f5e8c2b1d0a9f8e7d6c5b4a39";

function card(fields: Partial<Delegation> = {}, extra: Partial<DelegationItem> = {}): DelegationItem {
  return {
    type: "delegation", id: "w", status: "running", task: "跑测试", notification: "after_turn",
    delegation: {
      type: "Delegation", id: "d", rootSessionId: "s", parentSessionId: "s", childSessionId: "c", depth: 1,
      deviceId: "b-host", runtimeId: "b-host:codex:work", projectId: "p", state: "running", revision: 0,
      targetPeerId: "peer-b", effectiveAccess: "collaborate", base: { type: "Commit", value: commit }, ...fields,
    },
    ...extra,
  };
}

const peer = (state: PeerTarget["state"], fields: Partial<PeerTarget> = {}): PeerTarget => ({
  type: "PeerTarget", peerId: "peer-b", deviceId: "b-host", name: "B 机", state, outboundEnabled: true,
  features: { peerBinding: true, remoteDelegation: true, delegationSync: true, remoteAttention: true }, ...fields,
});

const ref = (kind: string): AttentionRef => ({ deviceId: "b-host", sessionId: "c", itemId: kind, turnId: "t", kind, status: "pending" });

describe("委派卡片", () => {
  it("跨机卡片显示目标机名、授权档和基线短号，在线时没有额外说明", () => {
    expect(describeDelegation(card(), peer("online"))).toEqual({
      remote: true, target: "B 机", base: "4f2a9c1", access: "协作", notes: [], pending: [], cancellable: true, unreachable: false,
    });
    // 目录里没有这台机器时退回设备 ID。
    expect(describeDelegation(card()).target).toBe("b-host");
    expect(shortBase({ type: "Branch", value: "main", resolvedCommit: commit })).toBe("main@4f2a9c1");
    expect(shortBase({ type: "Branch", value: "main" })).toBe("main");
  });

  it("本机委派不显示目标机和授权", () => {
    const view = describeDelegation(card({ targetPeerId: undefined, effectiveAccess: undefined, base: undefined }));
    expect(view).toMatchObject({ remote: false, target: undefined, access: undefined, base: undefined, unreachable: false });
  });

  it("unknown 只说核对不上，离线时才说明断线并置灰", () => {
    const view = describeDelegation(card({ state: "unknown" }), peer("offline"));
    expect(view.notes).toEqual([
      "核对不上最新进度，还不知道结果",
      "那台电脑离线。它开机、联网并运行 Tenon 后会自动连上",
    ]);
    expect(view).toMatchObject({ unreachable: true, cancellable: true });
    expect(describeDelegation(card({ state: "unknown" }), peer("online")).notes).toEqual(["核对不上最新进度，还不知道结果"]);
    // 没有对端目录（例如刚启动）时，unknown 也按不可达置灰。
    expect(describeDelegation(card({ state: "unknown" })).unreachable).toBe(true);
  });

  it("取消待确认时不再提供取消，已结束的委派不受对端离线影响", () => {
    const pending = describeDelegation(card({ state: "unknown", cancelPending: true }), peer("online"));
    expect(pending.cancellable).toBe(false);
    expect(pending.notes).toContain("那台电脑还没确认取消");
    const done = describeDelegation(card({ state: "completed" }), peer("offline"));
    expect(done).toMatchObject({ notes: [], cancellable: false, unreachable: false });
  });

  it("待办只按类型计数，未知类型归为待处理", () => {
    expect(pendingSummary([ref("approval"), ref("question"), ref("approval"), ref("blocked"), ref("form")])).toEqual([
      { label: "待审批", count: 2 }, { label: "待回答", count: 1 }, { label: "受阻", count: 1 }, { label: "待处理", count: 1 },
    ]);
    expect(describeDelegation(card({ state: "awaiting_input" }, { pending: [ref("approval")] }), peer("online")).pending)
      .toEqual([{ label: "待审批", count: 1 }]);
  });
});

describe("对端状态", () => {
  it("未授权、旧版本和离线给出可执行的提示", () => {
    expect(peerProblem(peer("error", { error: "RemoteDelegationDisabled" }))).toMatch(/还没允许这台委派任务/);
    expect(peerProblem(peer("error", { error: "PeerUnsupported" }))).toMatch(/设置 → 更新/);
    expect(peerProblem(peer("online", { features: { peerBinding: true } }))).toMatch(/版本较旧/);
    expect(peerProblem(peer("online"))).toBeUndefined();
    expect(peerProblem(peer("disabled", { outboundEnabled: false }))).toBeUndefined();
  });
});
