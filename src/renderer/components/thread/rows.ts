import type { ForkPoint } from "@tenonade/protocol";
import { useMemo } from "react";
import { cardStarts, groupTimeline, isIncoming, sentAt, spokenText, throughPoint, type ForkItem, type ThreadItem } from "@/lib/group-timeline";
import { attachmentLabel } from "@/components/attachment";
import type { SessionSlice } from "@/state/session-reducer";
import { useApp, useSlice } from "@/state/store";
import type { RowPlace } from "./registry";
import type { TurnMark } from "./turn-ticks";

type Source = Pick<SessionSlice, "session" | "items" | "activeTurnId" | "turnEnds" | "turnTimes" | "pluginTurns">;
const NOTHING: Source = { items: [], turnEnds: {}, turnTimes: {}, pluginTurns: {} };

/** 这个对话从哪里分出。话题从主对话开出，开头另有说明，不算。 */
export const useForkedFrom = (sessionId: string) => useSlice(sessionId, ({ session }) => session?.topicOf ? undefined : session?.forkedFrom);

/** 一个对话要显示的行和它们在卡片里的位置，分叉点放在最前面。给了 history 时只取到那一处为止，用作分出的对话的前文。 */
export function useRows(sessionId: string, history?: ForkPoint) {
  const slice = useApp((state) => state.sessions[sessionId]) ?? NOTHING;
  const { session, activeTurnId, turnEnds, turnTimes, pluginTurns } = slice;
  const entries = useMemo(() => history ? throughPoint(slice.items, history) : slice.items, [slice.items, history]);
  const forked = !!useForkedFrom(sessionId) && !("before" in slice && slice.before);
  return useMemo(() => {
    const isWake = (item: ThreadItem) => item.type === "userMessage" && isIncoming(session, entries, pluginTurns, item);
    const fork: ForkItem[] = forked ? [{ type: "fork", id: `fork:${sessionId}`, inHistory: !!history }] : [];
    const items: ThreadItem[] = [...fork, ...groupTimeline(entries, activeTurnId, turnEnds)];
    const turns = items.flatMap((item): TurnMark[] =>
      item.type === "userMessage" && !isWake(item) ? [{ id: item.id, text: spokenText(item) || attachmentLabel(item.attachments) }] : []);

    let day: number | undefined;
    const bare = (item: ThreadItem | undefined) =>
      !item || item.type === "handoffTo" || item.type === "fork" || (item.type === "userMessage" && !isWake(item)) ||
      (item.type === "turnEnd" && item.end?.status !== "failed");
    const starts = cardStarts(items, sessionId, isWake);
    const days = items.map((item) => {
      const started = item.type === "userMessage" ? sentAt(item, entries, turnTimes) : undefined;
      const now = started === undefined ? day : new Date(started).setHours(0, 0, 0, 0);
      const changed = now !== day;
      day = now;
      return changed ? now : undefined;
    });
    const first = items.map((item, at) => bare(item) || bare(items[at - 1]) || starts[at]! || days[at] !== undefined);
    const places = items.map((item, at): RowPlace =>
      ({ bare: bare(item), previous: first[at] ? undefined : items[at - 1]!.type, last: first[at + 1] ?? true, day: days[at],
        live: at === items.length - 1 && item.type === "steps" && activeTurnId !== undefined && item.steps[0]!.turnId === activeTurnId }));
    return { entries, items, turns, places };
  }, [session, entries, activeTurnId, turnEnds, turnTimes, pluginTurns, sessionId, forked, history]);
}
