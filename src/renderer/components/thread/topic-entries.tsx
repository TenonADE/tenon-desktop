// 总管提议的话题，以及话题交回主对话的结论。
import type { ProposedTopic, SessionConfig, TopicProposalItem, TopicResultItem } from "@tenonade/protocol";
import { CaretDownIcon, CaretRightIcon, ChatTextIcon, CheckCircleIcon, CheckIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { Assistants, Models } from "@/components/composer/assistant-picker";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/composer/popover";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { findModel } from "@/lib/session-config";
import { latestRevision, proposalConfig } from "@/lib/topics";
import { openSession, openTopicResult, proposalKey, setProposal, startProposal, useProposals } from "@/state/actions";
import { capitalize, runtimeLabel, sessionOnline, sessionRuntime, titleOf, useApp, useSlice } from "@/state/store";
import { cardClass } from "./row";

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
  const { title, toDecide, topicSessionId } = topic;
  const heading = <><ChatTextIcon aria-hidden className="size-icon shrink-0 text-fg-muted" /><span className="min-w-0 flex-1 truncate font-medium text-fg" title={title}>{title}</span></>;
  const decide = <p className="mt-1 wrap-break-word text-fg-muted">{t("topic.toDecide", { text: toDecide })}</p>;
  if (topicSessionId) {
    return (
      <li>
        <button
          type="button" onClick={() => openSession(topicSessionId, hostId)}
          className={cn(cardClass, "group w-full px-3 py-2.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus")}
        >
          <span className="flex h-button-sm items-center gap-2">
            {heading}
            <span className="shrink-0 text-meta text-fg-subtle">{t("topic.started")}</span>
            <CaretRightIcon aria-hidden className="size-icon shrink-0 text-fg-subtle group-hover:text-fg" />
          </span>
          {decide}
        </button>
      </li>
    );
  }
  return (
    <li className={cn(cardClass, "px-3 py-2.5")}>
      <div className="flex h-button-sm items-center gap-2">
        {heading}
        <TopicAssistant sessionId={sessionId} choiceKey={key} title={title} disabled={!online || !!choice?.starting} />
        <Button size="sm" disabled={!online || choice?.starting} aria-label={t("topic.startOf", { title })} onClick={() => void startProposal(sessionId, itemId, topic.id)}>
          {choice?.starting && <Spinner />}{t("topic.start")}
        </Button>
      </div>
      {decide}
      {choice?.error && (
        <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-meta text-status-error">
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

/** 一次交回。话题和主对话里各有一条，点标题到另一边的那条。 */
export function TopicResult({ item, sessionId }: { item: TopicResultItem; sessionId: string }) {
  const t = useT();
  const { topicSessionId, revision, conclusion, openIssues, deliveredToTurnId } = item;
  const inTopic = sessionId === topicSessionId;
  const title = useApp((state) => titleOf(state.sessions[topicSessionId]?.session));
  const latest = useSlice(sessionId, (slice) => latestRevision(slice.items, topicSessionId)) ?? revision;
  const outdated = revision < latest;
  return (
    <div data-reveal={item.id} className={cn(inTopic ? cardClass : "-mx-3 -my-1", outdated && "text-fg-muted")}>
      <button
        type="button" onClick={() => openTopicResult(sessionId, item)}
        className="group flex min-h-10 w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-t-md px-3 py-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
      >
        {inTopic ? <CheckIcon aria-hidden className="size-icon shrink-0 text-fg-muted" /> : <ChatTextIcon aria-hidden className="size-icon shrink-0 text-fg-muted" />}
        <span className="min-w-0 truncate font-medium text-fg">{inTopic ? t("topic.handed") : t("topic.from", { title })}</span>
        {latest > 1 && <Pill>{t("topic.times", { count: revision })}</Pill>}
        {outdated ? <Pill>{t("topic.outdated")}</Pill> : !inTopic && (
          <span className={cn("flex items-center gap-1 text-meta", deliveredToTurnId ? "text-fg-subtle" : "text-status-waiting")}>
            {deliveredToTurnId && <CheckCircleIcon aria-hidden className="size-icon" />}{t(deliveredToTurnId ? "topic.delivered" : "topic.undelivered")}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1 text-meta text-fg-subtle group-hover:text-fg">
          {t(inTopic ? "topic.toMain" : "topic.toTopic")}<CaretRightIcon aria-hidden className="size-icon" />
        </span>
      </button>
      <div className="selectable space-y-1.5 px-3 pb-2.5">
        <p className="wrap-break-word whitespace-pre-wrap">{conclusion}</p>
        {!!openIssues?.length && (
          <div>
            <p className="text-meta text-fg-subtle">{t("result.openIssues")}</p>
            <ul className="list-disc pl-4.5">{openIssues.map((issue, at) => <li key={at} className="wrap-break-word">{issue}</li>)}</ul>
          </div>
        )}
      </div>
    </div>
  );
}
