import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type { SessionItem } from "@tenonade/protocol";
import { ChevronDown, MessageSquareText } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { attachmentLabel } from "@/components/attachment";
import { cn } from "@/lib/cn";
import { groupTimeline, type ThreadItem } from "@/lib/group-timeline";
import { isResult } from "@/lib/topics";
import { topicResultRevealed } from "@/state/actions";
import { sessionOnline, useApp, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { ThreadRow } from "./registry";
import { Divider } from "./row";
import { feed, setExpanded, ThreadContext } from "./scope";
import { TurnStatus } from "./turn-status";
import { TurnTicks, type TurnMark } from "./turn-ticks";

const NO_ITEMS: SessionItem[] = [];
/** 离底部超过这么多才算离开底部。 */
const AWAY = 40;
/** 展开动画（340ms）结束后再恢复贴底。 */
const HOLD_MS = 420;
/** 跳到某一轮或某一步时，它离顶边的距离。 */
const JUMP_MARGIN = 32;
/** 跳到某一步后，继续对准的时间。 */
const SETTLE_MS = 250;

const nextFrame = () => new Promise(requestAnimationFrame);

interface Edges {
  start: boolean;
  end: boolean;
  /** 离开底部时消息流的内容，之后有变化就提示有新内容。 */
  leftAt?: SessionItem[];
  /** 视口里正在看的是第几轮。 */
  turn: number;
}

/** 消息流：虚拟列表，默认贴底；往上翻后不再跟随，出现“回到底部”。断线时内容置灰，仍可翻看和复制。 */
export function Thread({ sessionId }: { sessionId: string }) {
  const t = useT();
  const entries = useSlice(sessionId, (slice) => slice.items) ?? NO_ITEMS;
  const activeTurnId = useSlice(sessionId, (slice) => slice.activeTurnId);
  const topic = useSlice(sessionId, (slice) => !!slice.session?.topicOf);
  const pluginTurns = useSlice(sessionId, (slice) => slice.pluginTurns);
  const online = useApp((state) => sessionOnline(state, sessionId));
  const items = useMemo(() => groupTimeline(entries, activeTurnId), [entries, activeTurnId]);
  const turns = useMemo(() => items.flatMap((item): TurnMark[] =>
    item.type === "userMessage" && !(item.turnId && pluginTurns?.[item.turnId]) ? [{ id: item.id, text: item.text || attachmentLabel(item.attachments) }] : []), [items, pluginTurns]);

  const list = useRef<LegendListRef>(null);
  const [edges, setEdges] = useState<Edges>({ start: true, end: true, turn: 0 });
  const latest = useRef({ entries, items, turns });
  useEffect(() => {
    latest.current = { entries, items, turns };
  });

  const measure = useCallback(() => {
    const state = list.current?.getState();
    if (!state) return;
    const { entries: now, turns: marks } = latest.current;
    const start = state.scroll <= 1;
    const end = state.distanceFromEnd <= AWAY;
    // 贴着底部时当前轮就是最后一轮，否则取顶边附近往上最近的一句。
    const at = state.distanceFromEnd <= 4 ? marks.length - 1
      : marks.findLastIndex(({ id }) => (state.positionByKey(id) ?? Infinity) <= state.scroll + 90);
    const turn = Math.max(0, at);
    setEdges((before) => before.start === start && before.end === end && before.turn === turn ? before
      : { start, end, turn, ...(end ? {} : { leftAt: before.leftAt ?? now }) });
  }, []);
  useEffect(() => list.current?.getState().listen("totalSize", () => requestAnimationFrame(measure)), [measure]);
  useEffect(measure, [measure, turns.length]);

  const [holding, setHolding] = useState<"expand" | "jump">();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hold = useCallback((reason: "expand" | "jump" = "expand") => {
    clearTimeout(timer.current);
    setHolding(reason);
    // 刚打开时列表还在守着“初始停在底部”，主动滚到原位让它放手。位置取自 DOM，列表记的值可能慢一拍。
    const now = list.current?.getScrollableNode();
    if (now) void list.current?.scrollToOffset({ offset: now.scrollTop, animated: false });
    timer.current = setTimeout(() => {
      const state = list.current?.getState();
      // 展开的内容长出去了就算离开底部，不再跟随；没长出去就接着贴底。
      if (state && state.distanceFromEnd <= AWAY) void list.current?.scrollToEnd({ animated: false });
      setHolding(undefined);
      measure();
    }, HOLD_MS);
  }, [measure]);
  /** 把一行里的某个元素放到顶边附近，再闪一下。 */
  const jump = useCallback(async (rowId: string, selector: string) => {
    hold("jump");
    await nextFrame();
    await list.current?.scrollToKey({ key: rowId, viewOffset: JUMP_MARGIN, viewPosition: 0, animated: false });
    const node = list.current?.getScrollableNode();
    const step = node?.querySelector(selector);
    if (!node || !step) return;
    step.firstElementChild!.animate([{ backgroundColor: "var(--color-accent-surface)" }, {}], 1600);
    // 上方的行量出真实高度后位置还会变，稳定之前逐帧对准。
    for (const end = performance.now() + SETTLE_MS; performance.now() < end; await nextFrame()) {
      const off = step.getBoundingClientRect().top - node.getBoundingClientRect().top - JUMP_MARGIN;
      if (Math.abs(off) >= 1) void list.current?.scrollToOffset({ offset: node.scrollTop + off, animated: false });
    }
  }, [hold]);
  /** 跳到某一步，先展开它所在的合并行。 */
  const reveal = useCallback((stepId: string) => {
    const row = latest.current.items.find((item) => item.type === "steps" && item.steps.some((step) => step.id === stepId));
    if (!row) return;
    setExpanded(sessionId, row.id, true);
    return jump(row.id, `[data-step="${CSS.escape(stepId)}"]`);
  }, [jump, sessionId]);
  // 从话题或主对话跳过来，等这次交回载入后再滚过去。
  const target = useApp(({ revealResult }) => revealResult?.sessionId === sessionId ? revealResult : undefined);
  const resultId = target && entries.find((item) => isResult(item, target.topicSessionId, target.revision))?.id;
  useEffect(() => {
    if (!resultId) return;
    topicResultRevealed();
    void nextFrame().then(() => jump(resultId, `[data-result="${CSS.escape(resultId)}"]`));
  }, [jump, resultId]);
  useEffect(() => {
    feed.reveal = (stepId) => void reveal(stepId);
    return () => {
      delete feed.reveal;
    };
  }, [reveal]);
  const scope = useMemo(() => ({ sessionId, hold }), [sessionId, hold]);

  const hasNew = !edges.end && edges.leftAt !== undefined && edges.leftAt !== entries;
  return (
    <ThreadContext value={scope}>
      <div className={cn("tn-col relative min-h-0 flex-1 transition-opacity", !online && "opacity-60")}>
        <div className="tn-feed h-full" data-start={edges.start || undefined} data-end={edges.end || undefined} data-jump={holding === "jump" || undefined}>
          <LegendList<ThreadItem>
            ref={list}
            data={items}
            keyExtractor={(item) => item.id}
            getItemType={(item) => item.type}
            renderItem={({ item, index, data }) => <ThreadRow item={item} previous={data[index - 1]?.type} sessionId={sessionId} />}
            estimatedItemSize={72}
            initialScrollAtEnd
            maintainScrollAtEnd={!holding}
            maintainScrollAtEndThreshold={0.02}
            maintainVisibleContentPosition={{ data: true, size: true, anchor: "start" }}
            onScroll={measure}
            style={{ height: "100%" }}
            contentContainerStyle={{ paddingTop: 30, paddingBottom: 40 }}
            ListHeaderComponent={topic ? <div className="tn-lane pb-3.5"><Divider icon={<MessageSquareText />}>{t("topic.opened")}</Divider></div> : undefined}
            ListFooterComponent={<div className="tn-lane pt-4"><TurnStatus sessionId={sessionId} /></div>}
          />
        </div>
        {turns.length > 1 && (
          <TurnTicks turns={turns} current={edges.turn}
            onJump={(key) => void list.current?.scrollToKey({ key, viewOffset: JUMP_MARGIN, animated: true })} />
        )}
        <button
          type="button" aria-label={t(hasNew ? "steps.toBottomNew" : "steps.toBottom")}
          disabled={edges.end} onClick={() => void list.current?.scrollToEnd({ animated: true })}
          className={cn(
            "absolute bottom-3 left-1/2 -ml-[17px] grid size-8.5 place-items-center rounded-full bg-popover text-fg-body shadow-popover transition-[opacity,transform] outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus",
            edges.end && "invisible translate-y-1.5 opacity-0",
          )}
        >
          <ChevronDown className="size-4" />
          {hasNew && <span aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-accent ring-2 ring-popover" />}
        </button>
      </div>
    </ThreadContext>
  );
}
