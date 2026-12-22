// 委派卡片、交接条目和受托会话的来源条。委派卡片随回执原位更新，点击进入受托会话；
// 跨机委派直接打开目标会话，A 上只显示待办数量，审批和回答都到目标机上处理。
import type { DelegationItem, DelegationState, HandoffItem } from "@tenonade/protocol";
import { ArrowRightLeft, ChevronRight, CircleAlert, CornerUpLeft, GitBranch, GitCommitHorizontal, Send, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { cn } from "@/lib/cn";
import { describeDelegation } from "@/lib/peers";
import { firstLine } from "@/lib/steps";
import { cancelDelegation, openDelegatedFrom, openDelegation, openSession } from "@/state/actions";
import { delegationRuntimeLabel, sessionHost, sessionOnline, runtimeLabel, useApp } from "@/state/store";
import { useT } from "@/i18n";
import { cardClass, Divider } from "./row";

const STATE_TONE: Partial<Record<DelegationState, string>> = {
  running: "text-status-running",
  reported: "text-status-running",
  awaiting_input: "text-status-waiting",
  completed: "text-status-success",
  failed: "text-status-error",
  unknown: "text-status-waiting",
};

/** 交办的状态文字和颜色。 */
export function delegationStatus({ delegation }: DelegationItem, t: ReturnType<typeof useT>): { text: string; tone: string | undefined } {
  const { state, permissionRequest } = delegation;
  if (state === "queued" && permissionRequest && !permissionRequest.decision) return { text: t("delegation.authorize"), tone: "text-status-waiting" };
  return { text: t(delegation.cancelPending ? "delegation.cancelPending" : `delegation.${state}`), tone: STATE_TONE[state] };
}

export function DelegationCard({ item, sessionId }: { item: DelegationItem; sessionId: string }) {
  const t = useT();
  const { delegation, receipt } = item;
  const ask = delegation.permissionRequest;
  const waiting = delegation.state === "queued" && ask && !ask.decision;
  const online = useApp((state) => sessionOnline(state, sessionId));
  const runtime = useApp((state) => delegationRuntimeLabel(state, delegation));
  const peer = useApp((state) => sessionHost(state, sessionId)?.peers.find((entry) => entry.peerId === delegation.targetPeerId));
  const view = describeDelegation(item, peer);
  const status = delegationStatus(item, t);
  // 当前档位取委派记录，缺省时用最近一轮回执上报的档位。
  const permission = delegation.permissionMode ?? receipt?.permissionMode;
  const child = delegation.childSessionId;
  const summary = receipt ? firstLine(receipt.text) || receipt.reason || t("delegation.noReply") : item.reason;
  const name = view.target ? t("delegation.nameTarget", { runtime, target: view.target }) : t("delegation.name", { runtime });

  return (
    <div className={cn(cardClass, "group", view.unreachable && "opacity-60")}>
      <button
        type="button"
        disabled={!child}
        onClick={() => openDelegation(item)}
        aria-label={name}
        title={view.remote && child ? t("delegation.openTitle", { target: String(view.target) }) : undefined}
        className="w-full rounded-lg px-3 py-2.5 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
      >
        <div className={cn("relative flex min-w-0 flex-wrap items-center gap-1.5", child && "pr-6")}>
          {view.remote ? <Server className="size-3.5 shrink-0 text-fg-muted" /> : <Send className="size-3.5 shrink-0 text-fg-muted" />}
          <span className="shrink-0 font-medium text-fg">{name}</span>
          <Pill className={status.tone}>{status.text}</Pill>
          {ask?.decision && <Pill>{t("delegation.decision", { decision: t(`delegation.${ask.decision}`) })}</Pill>}
          {permission && <Pill>{t("delegation.permission", { mode: t(`delegation.perm.${permission}`) })}</Pill>}
          {view.access && <Pill>{t("delegation.access", { access: view.access })}</Pill>}
          {view.base && <Pill title={t("delegation.base")}><GitCommitHorizontal />{view.base}</Pill>}
          {child && <ChevronRight className="absolute top-1 right-0 size-3.5 text-fg-subtle group-hover:text-fg" />}
        </div>
        <div className="mt-1.5 truncate text-xs text-fg-muted">{firstLine(item.task)}</div>
        {summary && (
          <div className="mt-1 truncate text-xs text-fg-subtle">
            {receipt ? t(receipt.partial ? "delegation.receiptPartial" : "delegation.receipt", { revision: receipt.revision }) : ""}
            {summary}
          </div>
        )}
        {view.pending.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-status-waiting">
            {view.pending.map(({ label, count }) => (
              <Pill key={label} className="border-status-waiting text-status-waiting">{label} {count}</Pill>
            ))}
            <span>{view.remote ? t("delegation.handleRemote", { target: String(view.target) }) : t("delegation.handleChild")}</span>
          </div>
        )}
        {view.notes.map((note) => (
          <div key={note} className="mt-1 flex items-start gap-1 text-xs text-fg-muted">
            <CircleAlert className="mt-px size-3.5 shrink-0" />
            <span>{note}</span>
          </div>
        ))}
      </button>
      {!waiting && view.cancellable && (
        <div className="flex justify-end border-t border-line-subtle px-2 py-1">
          <Button size="sm" variant="ghost" disabled={!online} onClick={() => void cancelDelegation(sessionId, delegation.id)}>
            {t("delegation.cancel")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 交接保留同一个会话，只换承载它的 Runtime，因此没有可跳转的目标。 */
export function HandoffRow({ item, sessionId }: { item: HandoffItem; sessionId: string }) {
  const t = useT();
  const from = useApp((state) => runtimeLabel(sessionHost(state, sessionId)?.runtimes ?? [], item.fromRuntimeId));
  const to = useApp((state) => runtimeLabel(sessionHost(state, sessionId)?.runtimes ?? [], item.toRuntimeId));
  const method =
    item.method === "native" ? t("handoff.native") : t("handoff.replay", { replayed: item.replayedTokens, budget: item.replayBudgetTokens ?? "?" });
  return (
    <Divider icon={<ArrowRightLeft />}>{t("handoff.row", { from, to, method })}</Divider>
  );
}

/** 受托会话顶部：来自哪个会话的委派，点击回到发起会话。跨机委派按对方公钥定位。 */
export function DelegatedFrom({ sessionId }: { sessionId: string }) {
  const t = useT();
  const from = useApp((state) => state.sessions[sessionId]?.session?.delegatedFrom);
  const hostId = useApp((state) => state.sessions[sessionId]?.hostId);
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  const localPeerId = useApp((state) => state.hosts.local.peerIdentity?.peerId);
  if (!from) return null;
  const origin = from.peerId === undefined ? undefined : from.peerId === localPeerId ? t("common.localHostInline") : (from.deviceId ?? t("delegatedFrom.originFallback"));
  return (
    <button
      type="button"
      onClick={() => openDelegatedFrom(from, hostId)}
      className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line-subtle px-4 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg"
    >
      <CornerUpLeft className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {origin ? t("delegatedFrom.origin", { origin }) : t("delegatedFrom.session", { title: title || from.sessionId })}
      </span>
    </button>
  );
}

/** 分叉出的会话顶部：来自哪个会话，点击回到原会话。 */
export function ForkedFrom({ sessionId }: { sessionId: string }) {
  const t = useT();
  const from = useApp((state) => state.sessions[sessionId]?.session?.forkedFrom);
  const hostId = useApp((state) => state.sessions[sessionId]?.hostId);
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  if (!from) return null;
  const method = from.method === "native" ? t("fork.native") : t("handoff.replay", { replayed: from.replayedTokens, budget: from.replayBudgetTokens ?? "?" });
  return (
    <button
      type="button"
      onClick={() => openSession(from.sessionId, hostId)}
      className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line-subtle px-4 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg"
    >
      <GitBranch className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{t("fork.from", { title: title || from.sessionId })}</span>
      <span className="shrink-0 text-fg-subtle">· {method}</span>
    </button>
  );
}
