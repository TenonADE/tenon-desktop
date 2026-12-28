// 委派卡片和受托会话的来源。委派卡片随回执原位更新，点击进入受托会话；
// 跨机委派直接打开目标会话，A 上只显示待办数量，审批和回答都到目标机上处理。
import type { DelegatedFrom as DelegationOrigin, Delegation, DelegationItem, DelegationReceipt, DelegationState, ResultSummary } from "@tenonade/protocol";
import { Collapsible } from "@base-ui/react/collapsible";
import { ArrowBendUpLeftIcon, CaretDownIcon, CaretRightIcon, PaperPlaneTiltIcon, WarningCircleIcon } from "@/components/ui/icons.gen";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark, localNote } from "@/components/ui/place-icons";
import { cn } from "@/lib/cn";
import { hasDelegationCard } from "@/lib/group-timeline";
import { describeDelegation, needsGrant } from "@/lib/peers";
import { modeLabel } from "@/lib/session-config";
import { firstLine } from "@/lib/steps";
import { cancelDelegation, openDelegatedFrom, openDelegation } from "@/state/actions";
import { delegationRuntimeLabel, isScratch, originOf, peerHostId, sessionHost, sessionOnline, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { LongText, Note, OpenIssues, PendingTag } from "./brief";
import { Quoted } from "./chat-link";
import { Markdown } from "./markdown";
import { TakenOver } from "./handoff-entries";
import { blockClass } from "./row";
import { Fold, useExpanded } from "./scope";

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

/** 交给了谁：搭档带上它的 Agent，其他电脑上的带上电脑名。 */
export function delegationName({ partner }: Delegation, runtime: string, target: string | undefined, t: ReturnType<typeof useT>): string {
  if (partner) return `${t("delegation.partner", { name: partner.name })} · ${runtime}`;
  return target ? t("delegation.nameTarget", { runtime, target }) : t("delegation.name", { runtime });
}

/** 派出的任务交回的结论。没有提交时是从最后的回复截取的，全文展开再看。 */
function Result({ id, receipt, summary, open, failure }: { id: string; receipt: DelegationReceipt; summary: ResultSummary; open: boolean; failure: string | undefined }) {
  const t = useT();
  const { outcome, submitted, text, openIssues, decision } = summary;
  const brief = text || receipt.reason || (failure ? undefined : t("delegation.noReply"));
  return (
    <div className="selectable space-y-3 px-3 pb-3">
      {/* 正常做完的不用再说一遍，状态已经写在开头。 */}
      {outcome !== "done" && <p className="text-meta text-fg-muted">{t(submitted && outcome ? `result.${outcome}` : "result.notSubmitted")}</p>}
      <Quoted value>
        {open ? <Markdown id={id} text={receipt.text} /> : brief && brief !== failure && <LongText id={`${id}/summary`} text={brief} />}
      </Quoted>
      <OpenIssues issues={openIssues} />
      {decision && (
        <section className={cn(blockClass, "bg-status-waiting-surface text-ui")}>
          <p className="font-medium text-status-waiting">{t("result.decision")}</p>
          <p className="mt-1 wrap-break-word text-fg">{decision}</p>
        </section>
      )}
    </div>
  );
}

export function DelegationCard({ item, sessionId }: { item: DelegationItem; sessionId: string }) {
  const t = useT();
  const { delegation, receipt, takenOverBy } = item;
  const ask = delegation.permissionRequest;
  const waiting = needsGrant(item);
  const online = useApp((state) => sessionOnline(state, sessionId));
  const runtime = useApp((state) => delegationRuntimeLabel(state, delegation));
  const peer = useApp((state) => sessionHost(state, sessionId)?.peers.find((entry) => entry.peerId === delegation.targetPeerId));
  const targetHost = useApp((state) => delegation.targetPeerId ? peerHostId(state, delegation.targetPeerId) : sessionHost(state, sessionId)?.id);
  const computer = useApp((state) => targetHost ? state.hosts[targetHost]?.name : undefined);
  const project = useApp((state) => targetHost ? state.hosts[targetHost]?.projects.find(({ id }) => id === delegation.projectId) : undefined);
  const view = describeDelegation(item, peer);
  const status = delegationStatus(item, t);
  // 当前档位取委派记录，缺省时用最近一轮回执上报的档位。
  const permission = delegation.permissionMode ?? receipt?.permissionMode;
  const approval = waiting && ask
    ? t("delegation.permission", { mode: `${modeLabel(ask.parentMode)} → ${modeLabel(ask.requestedMode)}` })
    : undefined;
  const child = delegation.childSessionId;
  const result = receipt?.summary;
  // 状态未知时的原因是 daemon 的英文原文，正文用下面的说明，原文放在悬停里。
  const unknown = delegation.state === "unknown";
  const failure = delegation.state === "failed" ? item.reason || receipt?.reason : undefined;
  const summary = receipt ? firstLine(receipt.text) || (failure ? undefined : receipt.reason || t("delegation.noReply")) : unknown ? undefined : item.reason;
  const { partner } = delegation;
  const assignee = partner ? t("delegation.partner", { name: partner.name }) : t("delegation.name", { runtime });
  const name = delegationName(delegation, runtime, view.target, t);
  const projectName = !view.remote && project && !isScratch(project) ? project.name : undefined;
  const place = projectName ?? view.target ?? computer;
  const title = firstLine(item.task);
  // 尚未确认送达时直接提示，已经交回的结果在任务详情里留记录。
  const undelivered = !takenOverBy && receipt && !receipt.partial && !receipt.deliveredToTurnId;
  const delivered = !takenOverBy && receipt && !receipt.partial && receipt.deliveredToTurnId;
  const noDelivery = !takenOverBy && !receipt && item.notification === "none" && ENDED.includes(delegation.state);
  const details = [
    ask?.decision && t("delegation.decision", { decision: t(`approval.${ask.decision}`) }),
    delegation.workspace && `${t("delegation.workspace")} · ${delegation.workspace.path}`,
    view.base && `${t("delegation.base")} · ${view.base}`,
    delivered && t("delegation.delivered"),
    noDelivery && t("delegation.notSentBack"),
  ].filter((detail): detail is string => !!detail);
  const [detailsOpen, setDetailsOpen] = useExpanded(`${item.id}/details`);
  const [full, setFull] = useExpanded(item.id);
  const canCancel = !waiting && view.cancellable;
  const canExpandReply = !!result && !!receipt?.text;

  return (
    <Collapsible.Root open={detailsOpen} onOpenChange={setDetailsOpen} className={cn("tn-sub rounded-md bg-code-surface text-ui text-fg-body", view.unreachable && "opacity-60")}>
      <button
        type="button"
        disabled={!child}
        onClick={() => openDelegation(item)}
        aria-label={name}
        aria-description={[title, status.text, place && !projectName && localNote(targetHost)].filter(Boolean).join(" · ")}
        title={view.remote && child ? t("delegation.openTitle", { target: String(view.target) }) : undefined}
        className="group block w-full space-y-2 rounded-md p-3 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
      >
        <span className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="grid size-button shrink-0 place-items-center rounded-full bg-tint text-link [&_svg]:size-icon-toolbar">
            {view.remote ? <HostIcon hostId={targetHost} /> : <PaperPlaneTiltIcon />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="mb-1 flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-title text-fg" title={title}>{title}</span>
              <span className={cn("max-w-1/2 shrink-0 wrap-break-word text-right text-meta font-medium", status.tone ?? "text-fg-muted")}>{status.text}</span>
            </span>
            <Note parts={[
              assignee,
              partner && runtime,
              place && <span key="place" className="flex items-center gap-1">
                <span className="truncate" title={place}>{place}</span>{!projectName && <LocalMark hostId={targetHost} />}
              </span>,
              !approval && permission && t("delegation.permission", { mode: modeLabel(permission) }),
              view.access && t("delegation.access", { access: view.access }),
            ]} />
          </span>
          {child && <CaretRightIcon aria-hidden className="size-icon shrink-0 text-fg-subtle group-hover:text-fg" />}
        </span>
        {approval && <p className="wrap-break-word text-ui text-status-waiting">{approval}</p>}
        {failure && (
          <p className="wrap-break-word text-ui text-status-error">
            {receipt && !result && (!summary || summary === failure) && t(receipt.partial ? "delegation.receiptPartial" : "delegation.receipt")}
            {failure}
          </p>
        )}
        {!result && summary && summary !== failure && (
          <p className="line-clamp-2 wrap-break-word text-ui text-fg-body">
            {receipt && <span className="text-fg-subtle">{t(receipt.partial ? "delegation.receiptPartial" : "delegation.receipt")}</span>}
            {summary}
          </p>
        )}
        {undelivered && <span className="inline-flex"><PendingTag>{t("delegation.undelivered")}</PendingTag></span>}
        {view.pending.length > 0 && (
          <Note className="text-status-waiting" parts={[
            ...view.pending.map(({ label, count }) => <span key={label} className="font-medium">{label} {count}</span>),
            view.remote ? t("delegation.handleRemote", { target: String(view.target) }) : t("delegation.handleChild"),
          ]} />
        )}
        {view.notes.map((note) => (
          <p key={note} title={unknown ? item.reason : undefined} className="flex items-start gap-1 text-meta text-fg-muted">
            <WarningCircleIcon aria-hidden className="mt-px size-icon shrink-0" /><span>{note}</span>
          </p>
        ))}
      </button>
      {takenOverBy && <div className="px-3 py-2"><TakenOver by={takenOverBy} sessionId={sessionId} /></div>}
      {receipt && result && <Result id={item.id} receipt={receipt} summary={result} open={full} failure={failure} />}
      {(canExpandReply || details.length > 0 || canCancel) && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
          {canExpandReply && (
            <Button size="sm" variant="ghost" className="text-link" aria-expanded={full} onClick={() => setFull(!full)}>{t(full ? "result.brief" : "result.full")}</Button>
          )}
          {details.length > 0 && (
            <Collapsible.Trigger render={<Button size="sm" variant="ghost" />}>
              {t("delegation.details")}<CaretDownIcon aria-hidden className={cn("transition-transform", detailsOpen && "rotate-180")} />
            </Collapsible.Trigger>
          )}
          {canCancel && <Button size="sm" variant="raised" disabled={!online} onClick={() => void cancelDelegation(sessionId, delegation.id)}>{t("delegation.cancel")}</Button>}
        </div>
      )}
      {details.length > 0 && (
        <Fold>
          <ul className="selectable space-y-1 px-3 pb-3 text-meta text-fg-muted">
            {details.map((detail) => <li key={detail} className="wrap-break-word">{detail}</li>)}
          </ul>
        </Fold>
      )}
    </Collapsible.Root>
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
