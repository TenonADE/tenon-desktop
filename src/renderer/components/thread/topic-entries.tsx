// 总管提议的话题，以及话题交回主对话的结论。
import type { ProposedTopic, SessionConfig, TopicProposalItem, TopicResultItem } from "@tenonade/protocol";
import { CaretDownIcon, CaretRightIcon, ChatTextIcon, CheckIcon, ClockIcon, WarningCircleIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Assistants, Models } from "@/components/composer/assistant-picker";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/composer/popover";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { findModel } from "@/lib/session-config";
import { latestRevision, proposalConfig } from "@/lib/topics";
import { openSession, openTopicResult, proposalKey, setProposal, startProposal, useProposals } from "@/state/actions";
import { capitalize, runtimeLabel, sessionOnline, sessionRuntime, titleOf, useApp, useSlice } from "@/state/store";
import { BriefHead, LongText, Note, OpenIssues } from "./brief";
import { cardClass } from "./row";
import { useExpanded } from "./scope";

const NONE: SessionConfig = {};

/** 选这个话题的助手和模型，没选过时沿用主对话。 */
function TopicAssistant({ sessionId, choiceKey, title, disabled }: { sessionId: string; choiceKey: string; title: string; disabled: boolean }) {
  const t = useT();
  const main = useSlice(sessionId, (slice) => slice.session)!;
  const mainRuntime = useApp((state) => sessionRuntime(state, main));
  const hostId = useSlice(sessionId, (slice) => slice.hostId)!;
  const runtimes = useApp((state) => state.hosts[hostId]!.runtimes);
  const choice = useProposals((state) => state[choiceKey]);
  const runtimeId = choice?.runtimeId ?? main.runtimeId;
  const runtime = choice?.runtimeId ? runtimes.find(({ id }) => id === choice.runtimeId) : mainRuntime;
  const config = choice?.config ?? main.config ?? NONE;
  // 放行方式的上限是主对话的档位。
  const limit = main.config.permissionMode ?? (main.remote ? undefined : mainRuntime?.capabilities.defaultPermissionMode) ?? "runtime-default";
  const harness = runtime ? capitalize(runtime.harness) : runtimeLabel(runtimes, runtimeId);
  const model = findModel(runtime, config)?.label;
  const name = model ? `${harness} · ${model}` : harness;
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="ghost" disabled={disabled} className="max-w-52 min-w-0 shrink text-fg-muted" title={name} aria-label={t("topic.assistantOf", { title, name })} />}>
        <span className="truncate">{name}</span><CaretDownIcon className="size-icon-sm!" />
      </PopoverTrigger>
      <PopoverPopup align="end" aria-label={t("assistant.title")} className="flex h-95 w-115 overflow-hidden">
        <Assistants
          hostId={hostId}
          picked={{ runtimeId, ...(!choice?.runtimeId && main.remote && { remote: main.remote }) }}
          blocked={(item) => (item.id !== main.runtimeId || main.remote) && !proposalConfig(item, limit) ? t("topic.permission") : undefined}
          onPick={({ runtimeId: next }) => setProposal(choiceKey, next === main.runtimeId && !main.remote ? { runtimeId: undefined, config: undefined }
            : { runtimeId: next, config: proposalConfig(runtimes.find(({ id }) => id === next)!, limit) })}
        />
        {runtime && <Models hostId={hostId} runtime={runtime} config={config} onChange={(next) => setProposal(choiceKey, { config: next })} />}
      </PopoverPopup>
    </Popover>
  );
}

function Proposal({ topic, itemId, sessionId }: { topic: ProposedTopic; itemId: string; sessionId: string }) {
  const t = useT();
  const key = proposalKey(itemId, topic.id);
  const choice = useProposals((state) => state[key]);
  const online = useApp((state) => sessionOnline(state, sessionId));
  const hostId = useSlice(sessionId, (slice) => slice.hostId);
  const { title, toDecide, topicSessionId, firstMessageStatus } = topic;
  const head = (children: ReactNode) => (
    <BriefHead icon={<ChatTextIcon />} title={title} note={<span className="block wrap-break-word text-meta text-fg-muted">{t("topic.toDecide", { text: toDecide })}</span>}>{children}</BriefHead>
  );
  if (topicSessionId) {
    return (
      <li className={cardClass}>
        <button
          type="button" onClick={() => openSession(topicSessionId, hostId)}
          className="group block w-full rounded-md p-3 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
        >
          {head(<span className="flex shrink-0 items-center gap-1 text-meta text-fg-subtle group-hover:text-fg">{t(firstMessageStatus ? "topic.toTopic" : "topic.started")}<CaretRightIcon aria-hidden className="size-icon" /></span>)}
        </button>
        {firstMessageStatus === "failed" && (
          <div role="alert" className="flex items-center justify-between gap-2 px-3 pb-3 text-meta text-status-error">
            <span>{t("topic.firstFailed")}{choice?.error && <span className="block wrap-break-word">{choice.error}</span>}</span>
            <Button size="sm" variant="raised" disabled={!online || choice?.starting} onClick={() => void startProposal(sessionId, itemId, topic.id, true)}>
              {choice?.starting && <Spinner />}{t("topic.resend")}
            </Button>
          </div>
        )}
        {firstMessageStatus === "unconfirmed" && <p className="px-3 pb-3 text-meta text-fg-muted">{t("topic.firstUnconfirmed")}</p>}
      </li>
    );
  }
  return (
    <li className={cn(cardClass, "p-3")}>
      {head(
        <>
          <TopicAssistant sessionId={sessionId} choiceKey={key} title={title} disabled={!online || !!choice?.starting} />
          <Button size="sm" variant="raised" disabled={!online || choice?.starting} aria-label={t("topic.startOf", { title })} onClick={() => void startProposal(sessionId, itemId, topic.id)}>
            {choice?.starting && <Spinner />}{t("topic.start")}
          </Button>
        </>,
      )}
      {choice?.error && (
        <p role="alert" className="mt-2 flex items-start gap-1 text-meta text-status-error">
          <WarningCircleIcon aria-hidden className="mt-px size-icon shrink-0" /><span className="selectable min-w-0 wrap-break-word">{t("topic.startFailed", { reason: choice.error })}</span>
        </p>
      )}
    </li>
  );
}

export function TopicProposal({ item, sessionId }: { item: TopicProposalItem; sessionId: string }) {
  const t = useT();
  const online = useApp((state) => sessionOnline(state, sessionId));
  const waiting = item.topics.filter(({ topicSessionId }) => !topicSessionId);
  const starting = useProposals((state) => waiting.every(({ id }) => state[proposalKey(item.id, id)]?.starting));
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {item.topics.map((topic) => <Proposal key={topic.id} topic={topic} itemId={item.id} sessionId={sessionId} />)}
      </ul>
      {waiting.length > 1 && (
        <Button variant="primary" disabled={!online || starting} onClick={() => { for (const { id } of waiting) void startProposal(sessionId, item.id, id); }}>
          {t("topic.startAll")}
        </Button>
      )}
    </div>
  );
}

/** 一次交回：主对话里是一张独立的卡片，话题里嵌在那一轮中。被新的一次取代后只留开头，点开再看内容。 */
export function TopicResult({ item, sessionId }: { item: TopicResultItem; sessionId: string }) {
  const t = useT();
  const { topicSessionId, revision, conclusion, openIssues, deliveredToTurnId } = item;
  const inTopic = sessionId === topicSessionId;
  const title = useApp((state) => titleOf(state.sessions[topicSessionId]?.session));
  const latest = useSlice(sessionId, (slice) => latestRevision(slice.items, topicSessionId)) ?? revision;
  const outdated = revision < latest;
  const [expanded, setExpanded] = useExpanded(item.id);
  return (
    <section data-reveal={item.id} aria-label={inTopic ? t("topic.handed") : t("topic.from", { title })} className={cn(inTopic && cardClass, inTopic && "p-3")}>
      <BriefHead
        muted={outdated} icon={inTopic ? <CheckIcon /> : <ChatTextIcon />} title={inTopic ? t("topic.handed") : title}
        note={<Note parts={[
          !inTopic && t("topic.conclusion"),
          latest > 1 && t("topic.times", { count: revision }),
          outdated ? t("topic.outdated") : !inTopic && (deliveredToTurnId ? t("topic.delivered")
            : <span className="flex items-center gap-1 rounded-full bg-selected px-2 font-medium text-link"><ClockIcon aria-hidden className="size-icon-sm" />{t("topic.undelivered")}</span>),
        ]} />}
      >
        <Button size="sm" variant={outdated ? "ghost" : inTopic ? "raised" : "secondary"} onClick={() => openTopicResult(sessionId, item)}>{t(inTopic ? "topic.toMain" : "topic.toTopic")}</Button>
        {outdated && (
          <Button size="icon" variant="ghost" aria-expanded={expanded} aria-label={t(expanded ? "steps.collapse" : "topic.showOld")} onClick={() => setExpanded(!expanded)}>
            <CaretDownIcon className={cn("transition-transform", expanded && "rotate-180")} />
          </Button>
        )}
      </BriefHead>
      {(!outdated || expanded) && (
        <div className="mt-3 space-y-3">
          <LongText id={item.id} text={conclusion} />
          <OpenIssues issues={openIssues} />
        </div>
      )}
    </section>
  );
}
