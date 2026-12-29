// 委派卡片和受托会话的来源。委派卡片随回执原位更新，点击进入受托会话；
// 跨机委派直接打开目标会话，A 上只显示待办数量，审批和回答都到目标机上处理。
import type { DelegatedFrom as DelegationOrigin, Delegation, DelegationItem, DelegationState } from "@tenonade/protocol";
import { ArrowBendUpLeftIcon, CaretDownIcon, CaretRightIcon, PaperPlaneTiltIcon, WarningCircleIcon } from "@/components/ui/icons.gen";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark, localNote } from "@/components/ui/place-icons";
import { cn } from "@/lib/cn";
import { hasDelegationCard, type DelegationsItem } from "@/lib/group-timeline";
import { describeDelegation, needsGrant } from "@/lib/peers";
import { modeLabel } from "@/lib/session-config";
import { elapsedText, firstLine } from "@/lib/steps";
import { excerpt } from "@/lib/text";
import { cancelDelegation, openDelegatedFrom, openDelegation } from "@/state/actions";
import { delegationRuntimeLabel, isScratch, originOf, peerHostId, sessionHost, sessionOnline, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { Note, OpenIssues } from "./brief";
import { Quoted } from "./chat-link";
import { Elapsed } from "./elapsed";
import { TakenOver } from "./handoff-entries";
import { Markdown } from "./markdown";
import { cardClass } from "./row";
import { useExpanded } from "./scope";

const STATE_TONE: Partial<Record<DelegationState, string>> = {
  awaiting_input: "text-status-waiting",
  completed: "text-status-success",
  failed: "text-status-error",
  unknown: "text-status-waiting",
};

const ENDED: DelegationState[] = ["completed", "failed", "cancelled"];

/** 概览和委派卡片共用的运行状态。 */
export function delegationStatus(item: DelegationItem, t: ReturnType<typeof useT>): { text: string; tone: string | undefined } {
  const { delegation } = item;
  const { state } = delegation;
  if (needsGrant(item)) return { text: t("delegation.authorize"), tone: "text-status-waiting" };
  return { text: t(delegation.cancelPending ? "delegation.cancelPending" : `delegation.${state}`), tone: STATE_TONE[state] };
}

/** 交给了谁：搭档带上它的 Agent，其他电脑上的带上电脑名。 */
export function delegationName({ partner }: Delegation, runtime: string, target: string | undefined, t: ReturnType<typeof useT>): string {
  if (partner) return `${t("delegation.partner", { name: partner.name })} · ${runtime}`;
  return target ? t("delegation.nameTarget", { runtime, target }) : t("delegation.name", { runtime });
}

export function DelegationsRow({ item, sessionId }: { item: DelegationsItem; sessionId: string }) {
  return (
    <div className={cn(cardClass, "divide-y divide-line-subtle")}>
      {item.cards.map(card => <DelegationCard key={card.id} item={card} sessionId={sessionId} />)}
    </div>
  );
}

export function DelegationCard({ item, sessionId }: { item: DelegationItem; sessionId: string }) {
  const t = useT();
  const { delegation, receipt, takenOverBy, startedAt, endedAt } = item;
  const [open, setOpen] = useExpanded(item.id);
  const ask = delegation.permissionRequest;
  const waiting = needsGrant(item);
  const online = useApp((state) => sessionOnline(state, sessionId));
  const runtime = useApp((state) => delegationRuntimeLabel(state, delegation));
  const peer = useApp((state) => sessionHost(state, sessionId)?.peers.find((entry) => entry.peerId === delegation.targetPeerId));
  const targetHost = useApp((state) => delegation.targetPeerId ? peerHostId(state, delegation.targetPeerId) : sessionHost(state, sessionId)?.id);
  const project = useApp((state) => targetHost ? state.hosts[targetHost]?.projects.find(({ id }) => id === delegation.projectId) : undefined);
  const view = describeDelegation(item, peer);
  const result = receipt?.summary;
  // 续聊会保留上一轮回执，只有本轮已交回结论时才显示结论状态和决定。
  const currentResult = delegation.state === "reported" || delegation.state === "completed" ? result : undefined;
  const { decision, outcome } = currentResult ?? {};
  const status = decision ? { text: t("result.decision"), tone: "text-status-waiting" }
    : outcome === "partial" || outcome === "blocked" ? { text: t(`result.${outcome}`), tone: "text-fg-muted" }
    : delegationStatus(item, t);
  // 当前档位取委派记录，缺省时用最近一轮回执上报的档位。
  const permission = delegation.permissionMode ?? receipt?.permissionMode;
  const approval = waiting && ask
    ? t("delegation.permission", { mode: `${modeLabel(ask.parentMode)} → ${modeLabel(ask.requestedMode)}` })
    : undefined;
  const child = delegation.childSessionId;
  // 状态未知时的原因是 daemon 的英文原文，正文用下面的说明，原文放在悬停里。
  const unknown = delegation.state === "unknown";
  const failure = delegation.state === "failed" ? item.reason || receipt?.reason : undefined;
  const reply = receipt?.text.trim();
  const summary = result?.text.trim() || reply;
  const issues = result?.openIssues;
  const title = firstLine(item.task);
  const name = delegationName(delegation, runtime, view.target, t);
  const ended = ENDED.includes(delegation.state);
  const canCancel = !waiting && view.cancellable;
  const details = [
    permission && t("delegation.permission", { mode: modeLabel(permission) }),
    ask?.decision && t("delegation.decision", { decision: t(`approval.${ask.decision}`) }),
    view.access && t("delegation.access", { access: view.access }),
    project && !isScratch(project) && `${t("overview.project")} · ${project.name}`,
    delegation.workspace && `${t("delegation.workspace")} · ${delegation.workspace.path}`,
    view.base && `${t("delegation.base")} · ${view.base}`,
    !takenOverBy && receipt && !receipt.partial && t(receipt.deliveredToTurnId ? "delegation.delivered" : "delegation.undelivered"),
    !takenOverBy && !receipt && item.notification === "none" && ended && t("delegation.notSentBack"),
    result && !result.submitted && t("result.notSubmitted"),
  ].filter((detail): detail is string => !!detail);
  const toggle = t(open ? "steps.collapse" : "delegation.expand");
  const caret = <CaretDownIcon aria-hidden className={cn("transition-transform", open && "rotate-180")} />;

  return (
    <div data-reveal={item.id} className={cn(view.unreachable && "opacity-60")}>
      {/* 进入按钮的点击区域覆盖整行，展开按钮独立放在上面。 */}
      <div className={cn("group relative flex items-center gap-1 rounded-md pr-3", child && "hover:bg-hover")}>
        <button
          type="button"
          disabled={!child}
          onClick={() => openDelegation(item)}
          aria-label={name}
          aria-description={[title, status.text, delegation.partner && view.target, view.target && localNote(targetHost)].filter(Boolean).join(" · ")}
          title={child && view.target ? t("delegation.openTitle", { target: view.target }) : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 py-3 pr-1 pl-3 text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-focus"
        >
          {view.remote ? <HostIcon hostId={targetHost} /> : <PaperPlaneTiltIcon aria-hidden className="size-icon-toolbar shrink-0 text-link" />}
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="min-w-0 flex-1 basis-32 truncate font-medium text-fg" title={title}>{title}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta text-fg-muted">
              <span className="truncate">{delegation.partner?.name ?? runtime}</span>
              {view.target && <span className="flex min-w-0 items-center gap-1"><span className="truncate">{view.target}</span><LocalMark hostId={targetHost} /></span>}
              <span className={cn("font-medium", status.tone)}>{status.text}</span>
              {startedAt != null && (endedAt != null
                ? <span className="tabular-nums">{elapsedText(endedAt - startedAt)}</span>
                : !ended && <Elapsed since={startedAt} />)}
              {!open && !!issues?.length && <span>{t("result.openIssues")} {issues.length}</span>}
            </span>
          </span>
        </button>
        {!summary && (details.length > 0 || canCancel || !!issues?.length) && (
          <Button
            size="icon-sm" variant="ghost" aria-label={toggle} aria-expanded={open} onClick={() => setOpen(!open)}
            className="relative opacity-0 transition-opacity group-hover:opacity-100 group-has-focus-visible:opacity-100 aria-expanded:opacity-100"
          >{caret}</Button>
        )}
        {child && <CaretRightIcon aria-hidden className="pointer-events-none size-icon-sm shrink-0 text-fg-subtle group-hover:text-fg" />}
      </div>
      <div className="selectable space-y-2 px-3 not-empty:pb-3">
        {approval && <p className="wrap-break-word text-status-waiting">{approval}</p>}
        {failure && <p className="wrap-break-word text-status-error">{failure}</p>}
        {view.pending.length > 0 && (
          <Note className="text-status-waiting" parts={[
            ...view.pending.map(({ label, count }) => <span key={label} className="font-medium">{label} {count}</span>),
            view.target ? t("delegation.handleRemote", { target: view.target }) : t("delegation.handleChild"),
          ]} />
        )}
        {view.notes.map(note => (
          <p key={note} title={unknown ? item.reason : undefined} className="flex items-start gap-1 text-meta text-fg-muted">
            <WarningCircleIcon aria-hidden className="mt-px size-icon shrink-0" /><span>{note}</span>
          </p>
        ))}
        {takenOverBy && <TakenOver by={takenOverBy} sessionId={sessionId} />}
        {decision && <p className="wrap-break-word whitespace-pre-wrap text-status-waiting">{decision}</p>}
        {summary && !open && (
          <p data-folded={item.id} className="line-clamp-2 wrap-break-word">
            {receipt?.partial && t("delegation.receiptPartial")}{excerpt(summary) || summary}
          </p>
        )}
        {open && (
          <Quoted value>
            {result?.submitted && summary && summary !== reply && <Markdown id={`${item.id}/summary`} text={summary} />}
            {receipt && reply && <Markdown id={item.id} text={receipt.text} />}
            <OpenIssues issues={issues} />
            {details.length > 0 && (
              <ul className="space-y-1 text-meta text-fg-muted">
                {details.map(detail => <li key={detail} className="wrap-break-word">{detail}</li>)}
              </ul>
            )}
            {canCancel && <Button size="sm" variant="raised" disabled={!online} onClick={() => void cancelDelegation(sessionId, delegation.id)}>{t("delegation.cancel")}</Button>}
          </Quoted>
        )}
        {summary && (
          <Button size="sm" variant="ghost" className="-ml-3 text-link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {toggle}{caret}
          </Button>
        )}
      </div>
    </div>
  );
}

/** 受托会话的来源文案：写发起对话的标题，跨电脑时加上电脑，查不到标题时只写电脑。 */
export function useDelegatedTitle(from: DelegationOrigin | undefined): string | undefined {
  const t = useT();
  const title = useApp((state) => (from ? originOf(state, from)?.title : undefined));
  const host = useApp((state) => (from?.peerId ? state.hosts[peerHostId(state, from.peerId)]?.name : undefined));
  if (!from) return undefined;
  const origin = from.peerId && (host ?? from.deviceId ?? t("delegatedFrom.originFallback"));
  if (origin) return title ? t("delegatedFrom.originSession", { origin, title }) : t("delegatedFrom.origin", { origin });
  return t("delegatedFrom.session", { title: title || from.sessionId });
}

/** 受托会话的消息流开头：首句来源卡还没出现时显示来源，点击回到发起对话。跨机委派按对方公钥定位。 */
export function DelegatedFrom({ sessionId }: { sessionId: string }) {
  const from = useApp((state) => state.sessions[sessionId]?.session?.delegatedFrom);
  const hostId = useApp((state) => state.sessions[sessionId]?.hostId);
  const hasCard = useSlice(sessionId, ({ session, items, pluginTurns }) => hasDelegationCard(session, items, pluginTurns));
  const label = useDelegatedTitle(from);
  if (!from || !label || hasCard) return null;
  return (
    <button
      type="button"
      onClick={() => openDelegatedFrom(from, hostId)}
      className="bg-raised shadow-card mx-auto flex h-button-sm max-w-full items-center gap-1.5 rounded-full px-3 text-left text-meta text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
    >
      <ArrowBendUpLeftIcon className="size-icon shrink-0" />
      <LocalMark peerId={from.peerId} />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}
