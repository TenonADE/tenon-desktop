import { WarningIcon, XIcon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { openTopicFrom } from "@/state/actions";
import { useShell } from "@/state/shell";
import { sessionOnline, useApp, useSlice } from "@/state/store";
import { canRefreshContext, useUsageState } from "@/state/usage";
import { useUsage } from "./usage";
import { RefreshAction } from "./usage-details";

function Hint({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div role="note" className="mx-3 flex min-h-8.5 flex-wrap items-center gap-x-2 gap-y-1 rounded-t-xl border border-b-0 border-line bg-sunken py-1 pr-2 pl-3 text-meta">
      <WarningIcon aria-hidden className="size-icon shrink-0 text-status-waiting" />
      <span className="min-w-0 flex-1 text-status-waiting">{text}</span>
      {children}
    </div>
  );
}

/** 总管的上下文快满时叠在输入框上方的提醒。 */
export function ContextHint({ id }: { id: string }) {
  const t = useT();
  const supported = useApp((state) => canRefreshContext(state, id));
  const suggested = useUsageState((state) => state.context[id]?.suggestRefresh);
  if (!supported || !suggested) return null;
  return <Hint text={t("context.full")}><RefreshAction id={id} /></Hint>;
}

/** 话题不能整理上下文，快满时可以接着开新话题。关掉后这个话题不再提醒。 */
export function TopicHint({ id }: { id: string }) {
  const t = useT();
  const mainId = useSlice(id, (slice) => slice.session?.topicOf);
  const { full = 0 } = useUsage(id);
  const dismissed = useShell((state) => !!state.quietTopics[id]);
  const busy = useSlice(id, (slice) => slice.activeTurnId !== undefined || slice.sending || slice.pendingRequests.length > 0);
  const online = useApp((state) => sessionOnline(state, id));
  const [opening, setOpening] = useState(false);
  if (!mainId || full < 0.8 || dismissed) return null;
  const open = async (archivePrevious?: true) => {
    setOpening(true);
    await openTopicFrom({ sessionId: mainId, continueFrom: id, archivePrevious });
    setOpening(false);
  };
  const button = { size: "sm" as const, disabled: busy || opening || !online, title: busy ? t("topic.busy") : undefined };
  return (
    <Hint text={t("topic.full")}>
      <Button {...button} onClick={() => void open()}>{t("topic.next")}</Button>
      <Button {...button} onClick={() => void open(true)}>{t("topic.nextArchive")}</Button>
      <Button
        variant="ghost" size="icon-sm" aria-label={t("common.close")}
        onClick={() => useShell.setState(({ quietTopics }) => ({ quietTopics: { ...quietTopics, [id]: true } }))}
      >
        <XIcon />
      </Button>
    </Hint>
  );
}
