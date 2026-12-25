// 委派卡片、交接条目和受托会话的来源条。委派卡片随回执原位更新，点击进入受托会话；
// 跨机委派直接打开目标会话，A 上只显示待办数量，审批和回答都到目标机上处理。
import type { DelegationItem, DelegationReceipt, DelegationState, HandoffItem, ResultSummary } from "@tenonade/protocol";
import { ArrowBendUpLeftIcon, ArrowsLeftRightIcon, CaretRightIcon, GitBranchIcon, GitCommitIcon, PaperPlaneTiltIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark, localNote } from "@/components/ui/place-icons";
import { cn } from "@/lib/cn";
import { describeDelegation, needsGrant } from "@/lib/peers";
import { modeLabel } from "@/lib/session-config";
import { firstLine } from "@/lib/steps";
import { cancelDelegation, openDelegatedFrom, openDelegation, openSession } from "@/state/actions";
import { delegationRuntimeLabel, peerHostId, sessionHost, sessionOnline, runtimeLabel, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { BriefHead, LongText, Note, OpenIssues, PendingTag } from "./brief";
import { Markdown } from "./markdown";
import { blockClass, cardClass, WallNote } from "./row";
import { useExpanded } from "./scope";

const STATE_TONE: Partial<Record<DelegationState, string>> = {
  running: "text-link",
  reported: "text-link",
  awaiting_input: "text-status-waiting",
  completed: "text-status-success",
  failed: "text-status-error",
  unknown: "text-status-waiting",
};

const ENDED: DelegationState[] = ["completed", "failed", "cancelled"];

/** 交办的状态文字和颜色。 */
export function delegationStatus(item: DelegationItem, t: ReturnType<typeof useT>): { text: string; tone: string | undefined } {
  const { delegation } = item;
  const { state } = delegation;
  if (needsGrant(item)) return { text: t("delegation.authorize"), tone: "text-status-waiting" };
  return { text: t(delegation.cancelPending ? "delegation.cancelPending" : `delegation.${state}`), tone: STATE_TONE[state] };
}

/** 结果有没有交给发起的对话。没交到可能是还在等它空闲，也可能是送达没有确认，卡片上分不出来。 */
function Handover({ receipt }: { receipt: DelegationReceipt | undefined }) {
  const t = useT();
  if (!receipt) return t("delegation.notSentBack");
  return receipt.deliveredToTurnId ? t("delegation.delivered") : <PendingTag>{t("delegation.undelivered")}</PendingTag>;
}

/** 派出的任务交回的结论。没有提交时是从最后的回复截取的，全文展开再看。 */
function Result({ id, receipt, summary }: { id: string; receipt: DelegationReceipt; summary: ResultSummary }) {
  const t = useT();
  const [open, setOpen] = useExpanded(id);
  const { outcome, submitted, text, openIssues, decision } = summary;
  return (
    <div className="selectable space-y-3 px-3 pb-3">
      {/* 正常做完的不用再说一遍，状态已经写在开头。 */}
      {outcome !== "done" && <p className="text-meta text-fg-muted">{t(submitted && outcome ? `result.${outcome}` : "result.notSubmitted")}</p>}
      {open ? <Markdown id={id} text={receipt.text} /> : <LongText id={`${id}/summary`} text={text || receipt.reason || t("delegation.noReply")} />}
      <OpenIssues issues={openIssues} />
      {decision && (
        <section className={cn(blockClass, "bg-status-waiting-surface text-ui")}>
          <p className="font-medium text-status-waiting">{t("result.decision")}</p>
          <p className="mt-1 wrap-break-word text-fg">{decision}</p>
        </section>
      )}
      {receipt.text && (
        <Button size="sm" variant="raised" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? "result.brief" : "result.full")}</Button>
      )}
    </div>
  );
}

export function DelegationCard({ item, sessionId }: { item: DelegationItem; sessionId: string }) {
  const t = useT();
  const { delegation, receipt } = item;
  const ask = delegation.permissionRequest;
  const waiting = needsGrant(item);
  const online = useApp((state) => sessionOnline(state, sessionId));
  const runtime = useApp((state) => delegationRuntimeLabel(state, delegation));
  const peer = useApp((state) => sessionHost(state, sessionId)?.peers.find((entry) => entry.peerId === delegation.targetPeerId));
  const targetHost = useApp((state) => delegation.targetPeerId && peerHostId(state, delegation.targetPeerId));
  const view = describeDelegation(item, peer);
  const status = delegationStatus(item, t);
  // 当前档位取委派记录，缺省时用最近一轮回执上报的档位。
  const permission = delegation.permissionMode ?? receipt?.permissionMode;
  const child = delegation.childSessionId;
  const result = receipt?.summary;
  const summary = receipt ? firstLine(receipt.text) || receipt.reason || t("delegation.noReply") : item.reason;
  const name = view.target ? t("delegation.nameTarget", { runtime, target: view.target }) : t("delegation.name", { runtime });

  return (
    <div className={cn(cardClass, "group", view.unreachable && "opacity-60")}>
      <button
        type="button"
        disabled={!child}
        onClick={() => openDelegation(item)}
        aria-label={name}
        aria-description={localNote(targetHost)}
        title={view.remote && child ? t("delegation.openTitle", { target: String(view.target) }) : undefined}
        className="block w-full rounded-md p-3 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
      >
        <BriefHead
          icon={view.remote ? <HostIcon hostId={targetHost} /> : <PaperPlaneTiltIcon />} title={firstLine(item.task)}
          note={<Note parts={[
            <span key="name" className="flex items-center gap-1">{name}<LocalMark hostId={targetHost} /></span>,
            <span key="status" className={cn("font-medium", status.tone)}>{status.text}</span>,
            (receipt ? !receipt.partial : item.notification === "none" && ENDED.includes(delegation.state)) && <Handover key="handover" receipt={receipt} />,
            ask?.decision && t("delegation.decision", { decision: t(`delegation.${ask.decision}`) }),
            permission && t("delegation.permission", { mode: modeLabel(permission) }),
            view.access && t("delegation.access", { access: view.access }),
            delegation.workspace && <span key="workspace" title={delegation.workspace.path}>{t("delegation.workspace")}</span>,
            view.base && <span key="base" title={t("delegation.base")} className="flex items-center gap-1"><GitCommitIcon aria-hidden className="size-icon-sm" />{view.base}</span>,
          ]} />}
        >
          {child && <CaretRightIcon aria-hidden className="size-icon shrink-0 text-fg-subtle group-hover:text-fg" />}
        </BriefHead>
        {!result && summary && (
          <p className="mt-2 line-clamp-2 wrap-break-word text-ui text-fg-body">
            {receipt && <span className="text-fg-subtle">{t(receipt.partial ? "delegation.receiptPartial" : "delegation.receipt", { revision: receipt.revision })}</span>}
            {summary}
          </p>
        )}
        {view.pending.length > 0 && (
          <Note className="mt-2 text-status-waiting" parts={[
            ...view.pending.map(({ label, count }) => <span key={label} className="font-medium">{label} {count}</span>),
            view.remote ? t("delegation.handleRemote", { target: String(view.target) }) : t("delegation.handleChild"),
          ]} />
        )}
        {view.notes.map((note) => (
          <p key={note} className="mt-2 flex items-start gap-1 text-meta text-fg-muted">
            <WarningCircleIcon aria-hidden className="mt-px size-icon shrink-0" /><span>{note}</span>
          </p>
        ))}
      </button>
      {result && <Result id={item.id} receipt={receipt!} summary={result} />}
      {!waiting && view.cancellable && (
        <div className="px-3 pb-3">
          <Button size="sm" variant="raised" disabled={!online} onClick={() => void cancelDelegation(sessionId, delegation.id)}>{t("delegation.cancel")}</Button>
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
    <WallNote icon={<ArrowsLeftRightIcon />}>{t("handoff.row", { from, to, method })}</WallNote>
  );
}

/** 受托会话顶部：来自哪个会话的委派，点击回到发起会话。跨机委派按对方公钥定位。 */
export function DelegatedFrom({ sessionId }: { sessionId: string }) {
  const t = useT();
  const from = useApp((state) => state.sessions[sessionId]?.session?.delegatedFrom);
  const hostId = useApp((state) => state.sessions[sessionId]?.hostId);
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  const host = useApp((state) => (from?.peerId ? state.hosts[peerHostId(state, from.peerId)]?.name : undefined));
  if (!from) return null;
  const origin = from.peerId && (host ?? from.deviceId ?? t("delegatedFrom.originFallback"));
  return (
    <button
      type="button"
      onClick={() => openDelegatedFrom(from, hostId)}
      className="glass mx-auto mb-1 flex h-button-sm max-w-[calc(100%-56px)] shrink-0 items-center gap-1.5 rounded-full px-3 text-left text-meta text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
    >
      <ArrowBendUpLeftIcon className="size-icon shrink-0" />
      <LocalMark peerId={from.peerId} />
      <span className="min-w-0 truncate">
        {origin ? t("delegatedFrom.origin", { origin }) : t("delegatedFrom.session", { title: title || from.sessionId })}
      </span>
    </button>
  );
}

/** 分叉出的会话顶部：来自哪个会话，点击回到原会话。话题在消息流开头另有说明。 */
export function ForkedFrom({ sessionId }: { sessionId: string }) {
  const t = useT();
  const from = useSlice(sessionId, ({ session }) => session?.topicOf ? undefined : session?.forkedFrom);
  const hostId = useApp((state) => state.sessions[sessionId]?.hostId);
  const title = useApp((state) => (from ? state.sessions[from.sessionId]?.session?.title : undefined));
  if (!from) return null;
  const method = from.method === "native" ? t("fork.native") : t("handoff.replay", { replayed: from.replayedTokens, budget: from.replayBudgetTokens ?? "?" });
  return (
    <button
      type="button"
      onClick={() => openSession(from.sessionId, hostId)}
      className="glass mx-auto mb-1 flex h-button-sm max-w-[calc(100%-56px)] shrink-0 items-center gap-1.5 rounded-full px-3 text-left text-meta text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
    >
      <GitBranchIcon className="size-icon shrink-0" />
      <span className="min-w-0 truncate">{t("fork.from", { title: title || from.sessionId })}</span>
      <span className="shrink-0 text-fg-subtle">· {method}</span>
    </button>
  );
}
