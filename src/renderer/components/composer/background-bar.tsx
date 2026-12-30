import { Collapsible } from "@base-ui/react/collapsible";
import type { BackgroundTask, DelegationItem, Session } from "@tenonade/protocol";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { CaretDownIcon, CaretRightIcon, CaretUpIcon, EyeIcon, PaperPlaneTiltIcon,
  RobotIcon, StopIcon, TerminalWindowIcon } from "@/components/ui/icons.gen";
import { ActivityDots } from "@/components/ui/activity-dots";
import { useT } from "@/i18n";
import { openDelegation, openSession, stopBackgroundTask } from "@/state/actions";
import { sessionHost, sessionLive, useApp, useSlice } from "@/state/store";
import { Elapsed } from "../thread/elapsed";
import { Fold } from "../thread/scope";

const icons = {
  command: TerminalWindowIcon, subagent: RobotIcon, watch: EyeIcon, other: ActivityDots,
  delegation: PaperPlaneTiltIcon, legacy: ActivityDots,
};
const icon = "size-icon shrink-0 text-status-background";
/** 托盘顶上的一行：后台任务和没开始的任务。 */
export const line = "flex min-h-7 min-w-0 items-center gap-2 px-2 text-meta text-fg-muted";
export const clickable = "rounded-lg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus";

export function BackgroundBar({ id }: { id: string }) {
  const session = useSlice(id, slice => slice.session);
  const cards = useApp(useShallow(state => state.sessions[id]?.items.filter((item): item is DelegationItem =>
    item.type === "delegation" && item.delegation.parentSessionId === id &&
    ["queued", "accepted", "running", "awaiting_input"].includes(item.delegation.state)) ?? []));
  // 重连后要等会话追平，之前的清单可能已经过时。
  const online = useApp(state => sessionLive(state, id));
  const canStop = useApp(state => sessionHost(state, id)?.features.backgroundTasks);
  return session && (session.background || session.backgroundTasks?.length || cards.length > 0)
    ? <BackgroundList key={String(online)} session={session} cards={cards} online={online} canStop={canStop} /> : null;
}

type Row = {
  key: string;
  kind: keyof typeof icons;
  name: string;
  since?: number;
  task?: BackgroundTask;
  card?: DelegationItem;
};

function BackgroundList({ session, cards, online, canStop }: {
  session: Session; cards: DelegationItem[]; online: boolean; canStop?: boolean;
}) {
  const t = useT();
  const [stopping, setStopping] = useState<string[]>([]);
  const rows: Row[] = (session.backgroundTasks ?? []).map(task => ({
    key: `task:${task.id}:${task.startedAt}`, kind: task.kind, name: task.name, since: task.startedAt, task,
  }));
  if (session.background && !rows.length) rows.push({ key: "legacy", kind: "legacy", name: t("turn.background") });
  for (const card of cards) {
    rows.push({ key: "card:" + card.id, kind: "delegation", name: card.task, since: card.startedAt, card });
  }
  const count = rows.length;
  const first = rows[0]!;
  if (!online) {
    const Icon = count > 1 ? ActivityDots : icons[first.kind];
    const text = count > 1 ? t("background.staleCount", { count }) : first.kind === "legacy"
      ? t("background.staleUnknown") : t("background.stale", { name: first.name });
    return <div className={line}><Icon className={icon} /><span className="truncate" title={text}>{text}</span></div>;
  }

  const row = ({ key, kind, name, since, card, task }: Row) => {
    const Icon = icons[kind];
    const child = card?.delegation.childSessionId ?? task?.childSessionId;
    const state = card?.delegation.state;
    const pending = stopping.includes(key);
    const stop = async (id: string) => {
      setStopping(before => [...before.filter(value => rows.some(item => item.key === value)), key]);
      if (!await stopBackgroundTask(session.id, id)) setStopping(before => before.filter(value => value !== key));
    };
    const content = <>
      <Icon className={icon} />
      <span className="truncate text-fg" title={task?.command || name}>{name}</span>
      {kind !== "legacy" && <span className="shrink-0">· {t(`background.${kind}`)}</span>}
      <span className="ml-auto shrink-0">
        {pending ? t("background.stopping") : state === "queued" || state === "awaiting_input"
          ? t(`delegation.${state}`) : since !== undefined && <Elapsed since={since} id={session.id} />}
      </span>
      {child && <CaretRightIcon className="size-icon shrink-0" />}
    </>;
    return <div key={key} className="flex items-center text-meta text-fg-muted">
      {child ? <button type="button" className={line + " flex-1 " + clickable}
        onClick={() => card ? openDelegation(card) : openSession(child, sessionHost(useApp.getState(), session.id)?.id)}>{content}</button>
        : <div className={line + " flex-1"}>{content}</div>}
      {canStop && task?.stoppable && <button type="button" disabled={pending} onClick={() => stop(task.id)}
        className={"inline-flex h-7 shrink-0 items-center gap-1 px-2 disabled:opacity-50 " + clickable}
        aria-label={t("background.stop", { name })}><StopIcon className="size-icon" />{t("composer.stop")}</button>}
    </div>;
  };

  if (count === 1) return row(first);
  return <Collapsible.Root>
    <Collapsible.Trigger className={line + " group w-full " + clickable}>
      <ActivityDots className={icon} />
      {t("background.count", { count })}
      <CaretUpIcon className="ml-auto size-icon group-aria-expanded:hidden" />
      <CaretDownIcon className="ml-auto hidden size-icon group-aria-expanded:block" />
    </Collapsible.Trigger>
    <Fold className="motion-reduce:transition-none">
      <div className="max-h-[min(25vh,12rem)] overflow-y-auto overscroll-contain">
        {rows.sort((a, b) => (a.since ?? 0) - (b.since ?? 0)).map(row)}
      </div>
    </Fold>
  </Collapsible.Root>;
}
