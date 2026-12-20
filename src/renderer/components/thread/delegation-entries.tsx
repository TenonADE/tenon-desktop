// 委派卡片、交接条目和受托会话的来源条。委派卡片随回执原位更新，点击进入受托会话；
// 跨机委派切到目标机再打开，A 上只显示待办数量，审批和回答都到目标机上处理。
import type { DelegationItem, DelegationPermissionMode, DelegationState, HandoffItem } from "@tenonade/protocol";
import { ArrowRightLeft, ChevronRight, CircleAlert, CornerUpLeft, GitBranch, GitCommitHorizontal, Send, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { cn } from "@/lib/cn";
import { describeDelegation } from "@/lib/peers";
import { cancelDelegation, openDelegatedFrom, openDelegation, openSession } from "@/state/actions";
import { cachedLocalPeer, runtimeLabel, useApp } from "@/state/store";

const STATE_LABEL: Record<DelegationState, string> = {
  queued: "排队中",
  accepted: "已受理",
  running: "进行中",
  awaiting_input: "等待输入",
  reported: "已回报",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  unknown: "状态未知",
};

const PERMISSION_LABEL: Record<DelegationPermissionMode, string> = {
  "approval-required": "需要审批",
  "auto-accept-edits": "自动接受编辑",
  auto: "自动",
  "full-access": "完全访问",
  "runtime-default": "Runtime 默认",
};

const STATE_TONE: Partial<Record<DelegationState, string>> = {
  running: "text-status-running",
  reported: "text-status-running",
  awaiting_input: "text-status-waiting",
  completed: "text-status-success",
  failed: "text-status-error",
  unknown: "text-status-waiting",
};

const firstLine = (text: string) => text.trim().split("\n", 1)[0] ?? "";

export function DelegationCard({ item, sessionId }: { item: DelegationItem; sessionId: string }) {
  const { delegation, receipt } = item;
  const runtime = useApp((state) => runtimeLabel(state.runtimes, delegation.runtimeId));
  const peer = useApp((state) => state.peers.find((entry) => entry.peerId === delegation.targetPeerId));
  const view = describeDelegation(item, peer);
  // 当前档位取委派记录，缺省时用最近一轮回执上报的档位。
  const permission = delegation.permissionMode ?? receipt?.permissionMode;
  const child = delegation.childSessionId;
  const summary = receipt ? firstLine(receipt.text) || receipt.reason || "（无回复）" : item.reason;
  const name = view.target ? `委派给 ${runtime} · ${view.target}` : `委派给 ${runtime}`;

  return (
    <div className="py-1.5">
      <div className={cn("group rounded-lg border border-line", view.unreachable && "opacity-60")}>
        <button
          type="button"
          disabled={!child}
          onClick={() => openDelegation(item)}
          aria-label={name}
          title={view.remote && child ? `切换到 ${view.target} 打开受托会话` : undefined}
          className="w-full rounded-lg p-3 text-left enabled:hover:bg-hover"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {view.remote ? <Server className="size-3.5 shrink-0 text-fg-muted" /> : <Send className="size-3.5 shrink-0 text-fg-muted" />}
            <span className="shrink-0 font-medium">{name}</span>
            <Pill className={STATE_TONE[delegation.state]}>
              {delegation.cancelPending ? "取消待确认" : STATE_LABEL[delegation.state]}
            </Pill>
            {permission && <Pill>权限：{PERMISSION_LABEL[permission]}</Pill>}
            {view.access && <Pill>授权：{view.access}</Pill>}
            {view.base && <Pill title="基线提交"><GitCommitHorizontal />{view.base}</Pill>}
            {child && <ChevronRight className="ml-auto size-3.5 shrink-0 text-fg-subtle group-hover:text-fg" />}
          </div>
          <div className="mt-1.5 truncate text-xs text-fg-muted">{firstLine(item.task)}</div>
          {summary && (
            <div className="mt-1 truncate text-xs text-fg-subtle">
              {receipt ? `回执 #${receipt.revision}${receipt.partial ? "（接收中）" : ""}：` : ""}
              {summary}
            </div>
          )}
          {view.pending.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-status-waiting">
              {view.pending.map(({ label, count }) => (
                <Pill key={label} className="border-status-waiting text-status-waiting">{label} {count}</Pill>
              ))}
              <span>{view.remote ? `到 ${view.target} 上处理` : "到受托会话处理"}</span>
            </div>
          )}
          {view.notes.map((note) => (
            <div key={note} className="mt-1 flex items-start gap-1 text-xs text-fg-muted">
              <CircleAlert className="mt-px size-3.5 shrink-0" />
              <span>{note}</span>
            </div>
          ))}
        </button>
        {view.cancellable && (
          <div className="flex justify-end border-t border-line-subtle px-2 py-1">
            <Button size="sm" variant="ghost" onClick={() => void cancelDelegation(sessionId, delegation.id)}>
              取消委派
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 交接保留同一个会话，只换承载它的 Runtime，因此没有可跳转的目标。 */
export function HandoffRow({ item }: { item: HandoffItem }) {
  const from = useApp((state) => runtimeLabel(state.runtimes, item.fromRuntimeId));
  const to = useApp((state) => runtimeLabel(state.runtimes, item.toRuntimeId));
  const method =
    item.method === "native" ? "原生续接" : `回放 ${item.replayedTokens} / ${item.replayBudgetTokens ?? "?"} tokens`;
  return (
    <div className="flex h-7 min-w-0 items-center gap-2 px-1.5 text-xs text-fg-muted">
      <ArrowRightLeft className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        交接 · {from} → {to} · {method}
      </span>
    </div>
  );
}

/** 受托会话顶部：来自哪个会话的委派，点击回到发起会话。跨机委派切回发起机。 */
export function DelegatedFrom({ sessionId }: { sessionId: string }) {
  const from = useApp((state) => state.sessions[sessionId]?.session?.delegatedFrom);
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  if (!from) return null;
  // 发起机是本机时用记下的身份认出它。
  const origin = from.peerId === undefined ? undefined : from.peerId === cachedLocalPeer() ? "本机" : (from.deviceId ?? "发起机");
  return (
    <button
      type="button"
      onClick={() => openDelegatedFrom(from)}
      className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line-subtle px-4 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg"
    >
      <CornerUpLeft className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {origin ? `来自 ${origin} 的委派，点击回到发起会话` : `来自「${title || from.sessionId}」的委派`}
      </span>
    </button>
  );
}

/** 分叉出的会话顶部：来自哪个会话，点击回到原会话。 */
export function ForkedFrom({ sessionId }: { sessionId: string }) {
  const from = useApp((state) => state.sessions[sessionId]?.session?.forkedFrom);
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  if (!from) return null;
  const method = from.method === "native" ? "原生分叉" : `回放 ${from.replayedTokens} / ${from.replayBudgetTokens ?? "?"} tokens`;
  return (
    <button
      type="button"
      onClick={() => openSession(from.sessionId)}
      className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line-subtle px-4 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg"
    >
      <GitBranch className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">分叉自「{title || from.sessionId}」</span>
      <span className="shrink-0 text-fg-subtle">· {method}</span>
    </button>
  );
}
