// 委派卡片、交接条目和受托会话的来源条。委派卡片随回执原位更新，点击进入受托会话；
// 跨机委派切到目标机再打开，A 上只显示待办数量，审批和回答都到目标机上处理。
import { useState } from "react";
import type { DelegationDecision, DelegationItem, DelegationState, HandoffItem } from "@tenonade/protocol";
import { ArrowRightLeft, ChevronRight, CircleAlert, CornerUpLeft, GitBranch, GitCommitHorizontal, Send, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { cn } from "@/lib/cn";
import { describeDelegation } from "@/lib/peers";
import { cancelDelegation, decideDelegation, openDelegatedFrom, openDelegation, openSession } from "@/state/actions";
import { cachedLocalPeer, runtimeLabel, useApp } from "@/state/store";
import { useT } from "@/i18n";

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
  const t = useT();
  const { delegation, receipt } = item;
  const [deciding, setDeciding] = useState(false);
  const ask = delegation.permissionRequest;
  const waiting = delegation.state === "queued" && ask && !ask.decision;
  const connected = useApp((state) => state.connection.status === "open" && state.features.sessionCollaboration);
  async function decide(decision: DelegationDecision) {
    setDeciding(true);
    try {
      await decideDelegation(sessionId, delegation.id, decision);
    } finally {
      setDeciding(false);
    }
  }
  const runtime = useApp((state) => runtimeLabel(state.runtimes, delegation.runtimeId));
  const peer = useApp((state) => state.peers.find((entry) => entry.peerId === delegation.targetPeerId));
  const view = describeDelegation(item, peer);
  // 当前档位取委派记录，缺省时用最近一轮回执上报的档位。
  const permission = delegation.permissionMode ?? receipt?.permissionMode;
  const child = delegation.childSessionId;
  const summary = receipt ? firstLine(receipt.text) || receipt.reason || t("delegation.noReply") : item.reason;
  const name = view.target ? t("delegation.nameTarget", { runtime, target: view.target }) : t("delegation.name", { runtime });

  return (
    <div className="py-1.5">
      <div className={cn("group rounded-lg border border-line", view.unreachable && "opacity-60")}>
        <button
          type="button"
          disabled={!child}
          onClick={() => openDelegation(item)}
          aria-label={name}
          title={view.remote && child ? t("delegation.openTitle", { target: String(view.target) }) : undefined}
          className="w-full rounded-lg p-3 text-left enabled:hover:bg-hover"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {view.remote ? <Server className="size-3.5 shrink-0 text-fg-muted" /> : <Send className="size-3.5 shrink-0 text-fg-muted" />}
            <span className="shrink-0 font-medium">{name}</span>
            <Pill className={waiting ? "text-status-waiting" : STATE_TONE[delegation.state]}>
              {waiting ? t("delegation.authorize") : delegation.cancelPending ? t("delegation.cancelPending") : t(`delegation.${delegation.state}`)}
            </Pill>
            {ask?.decision && <Pill>{t("delegation.decision", { decision: t(`delegation.${ask.decision}`) })}</Pill>}
            {permission && <Pill>{t("delegation.permission", { mode: t(`delegation.perm.${permission}`) })}</Pill>}
            {view.access && <Pill>{t("delegation.access", { access: view.access })}</Pill>}
            {view.base && <Pill title={t("delegation.base")}><GitCommitHorizontal />{view.base}</Pill>}
            {child && <ChevronRight className="ml-auto size-3.5 shrink-0 text-fg-subtle group-hover:text-fg" />}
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
        {waiting && (
          <div className="space-y-2 border-t border-line-subtle p-3">
            <p className="text-[13px]">{t("delegation.morePermission", {
              from: t(`delegation.perm.${ask.parentMode}`), harness: runtime, to: t(`delegation.perm.${ask.requestedMode}`),
            })}</p>
            <div className="flex flex-wrap gap-2">
              {(["allowOnce", "allowSession", "deny"] as const).map((decision) => (
                <Button key={decision} variant={decision === "allowOnce" ? "primary" : "secondary"} size="sm"
                  title={decision === "allowSession" ? t("delegation.sessionHint") : undefined}
                  disabled={deciding || !connected} onClick={() => void decide(decision)}>
                  {t(`delegation.${decision}`)}
                </Button>
              ))}
            </div>
          </div>
        )}
        {!waiting && view.cancellable && (
          <div className="flex justify-end border-t border-line-subtle px-2 py-1">
            <Button size="sm" variant="ghost" onClick={() => void cancelDelegation(sessionId, delegation.id)}>
              {t("delegation.cancel")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 交接保留同一个会话，只换承载它的 Runtime，因此没有可跳转的目标。 */
export function HandoffRow({ item }: { item: HandoffItem }) {
  const t = useT();
  const from = useApp((state) => runtimeLabel(state.runtimes, item.fromRuntimeId));
  const to = useApp((state) => runtimeLabel(state.runtimes, item.toRuntimeId));
  const method =
    item.method === "native" ? t("handoff.native") : t("handoff.replay", { replayed: item.replayedTokens, budget: item.replayBudgetTokens ?? "?" });
  return (
    <div className="flex h-7 min-w-0 items-center gap-2 px-1.5 text-xs text-fg-muted">
      <ArrowRightLeft className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {t("handoff.row", { from, to, method })}
      </span>
    </div>
  );
}

/** 受托会话顶部：来自哪个会话的委派，点击回到发起会话。跨机委派切回发起机。 */
export function DelegatedFrom({ sessionId }: { sessionId: string }) {
  const t = useT();
  const from = useApp((state) => state.sessions[sessionId]?.session?.delegatedFrom);
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  if (!from) return null;
  // 发起机是本机时用记下的身份认出它。
  const origin = from.peerId === undefined ? undefined : from.peerId === cachedLocalPeer() ? t("common.localHostInline") : (from.deviceId ?? t("delegatedFrom.originFallback"));
  return (
    <button
      type="button"
      onClick={() => openDelegatedFrom(from)}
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
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  if (!from) return null;
  const method = from.method === "native" ? t("fork.native") : t("handoff.replay", { replayed: from.replayedTokens, budget: from.replayBudgetTokens ?? "?" });
  return (
    <button
      type="button"
      onClick={() => openSession(from.sessionId)}
      className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line-subtle px-4 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg"
    >
      <GitBranch className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{t("fork.from", { title: title || from.sessionId })}</span>
      <span className="shrink-0 text-fg-subtle">· {method}</span>
    </button>
  );
}
