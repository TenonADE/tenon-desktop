import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type { SessionItem } from "@tenonade/protocol";
import { CaretDownIcon, CaretUpIcon, ChatTextIcon } from "@/components/ui/icons.gen";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { cardRowId, type ThreadItem } from "@/lib/group-timeline";
import { escapeRegExp } from "@/lib/text";
import { Button } from "@/components/ui/button";
import { loadEarlier, revealed, watchSession } from "@/state/actions";
import { connections } from "@/state/connections";
import type { ReadingPosition } from "@/state/chat-cache";
import { askedBatch } from "@/state/outbox";
import { isBlank } from "@/state/session-reducer";
import { sessionOnline, useApp, useReadAtEnd, useSlice } from "@/state/store";
import { useT } from "@/i18n";
import { Blank } from "./blank";
import { DelegatedFrom } from "./delegation-entries";
import { ReturnToMessage } from "./message-entry";
import { ThreadRow } from "./registry";
import { WaitDot, WallNote } from "./row";
import { useForkedFrom, useRows } from "./rows";
import { feed, setExpanded, ThreadContext, useOpenedRow } from "./scope";
import { TurnStatus } from "./turn-status";
import { TurnTicks } from "./turn-ticks";

/** 离底部超过这么多才算离开底部。 */
const AWAY = 40;
/** 展开、收起动画（340ms）结束后再恢复贴底。 */
const HOLD_MS = 420;
type HoldReason = "expand" | "collapse" | "jump";
/** 跳到某一轮或某一步时，它离顶边的距离。 */
const JUMP_MARGIN = 32;
/** 提问卡露出来不到这么多，就算滚出了画面。 */
const CARD_PEEK = 60;
/** 跳到某一步后，继续对准的时间。 */
const SETTLE_MS = 250;
/** 搜到的词标出多久。 */
const FOUND_MS = 3000;

const revealSelector = (id: string) => `[data-reveal="${CSS.escape(id)}"]`;

/** 提问卡在视口的哪一边，看得到时为 undefined。滚远后这一行会卸载，这时按 offset 判断。 */
function cardSide(feedNode: HTMLElement, id: string, offset: number): Edges["asked"] {
  const card = feedNode.querySelector(revealSelector(id))?.getBoundingClientRect();
  if (!card) return offset > 0 ? "below" : "above";
  const view = feedNode.getBoundingClientRect();
  if (card.top > view.bottom - CARD_PEEK) return "below";
  return card.bottom < view.top + CARD_PEEK ? "above" : undefined;
}

/** 标出搜到的词，过一会儿去掉。代码块着色后文字节点会换，所以跳转期间每帧重新标。 */
function markFound(range: Range): void {
  const box = range.startContainer.parentElement!.closest(".overflow-x-auto");
  if (box) {
    const [{ left, right }, hit] = [box.getBoundingClientRect(), range.getBoundingClientRect()];
    if (hit.left < left || hit.right > right) box.scrollLeft += hit.left - left - JUMP_MARGIN;
  }
  const mark = new Highlight(range);
  CSS.highlights.set("found", mark);
  setTimeout(() => {
    if (CSS.highlights.get("found") === mark) CSS.highlights.delete("found");
  }, FOUND_MS);
}

/** 仅用来判断离开底部后有没有新消息，翻出旧页不算新消息。 */
const tails = new WeakMap<ReadingPosition, SessionItem>();

/** 在一条消息里找 text 第一次出现的位置，不分大小写。 */
function rangeOf(root: Element, text: string): Range | undefined {
  // 消息里引用的对话名和按钮也可能含有搜索词，只在原文里定位。
  const walker = document.createTreeWalker(root.querySelector("[data-message-text]") ?? root, NodeFilter.SHOW_TEXT);
  const nodes: [node: Node, start: number][] = [];
  let all = "";
  while (walker.nextNode()) {
    nodes.push([walker.currentNode, all.length]);
    all += walker.currentNode.nodeValue!;
  }
  const hit = new RegExp(escapeRegExp(text), "iu").exec(all);
  if (!hit) return;
  const range = document.createRange();
  const at = (offset: number) => nodes.findLast(([, start]) => start <= offset)!;
  const [first, from] = at(hit.index);
  const [last, to] = at(hit.index + hit[0].length - 1);
  range.setStart(first, hit.index - from);
  range.setEnd(last, hit.index + hit[0].length - to);
  return range;
}

const nextFrame = () => new Promise(requestAnimationFrame);

/** 渐隐的正文还在 DOM 里，能搜到也可能已经超出预览。 */
export function expandForMatch(sessionId: string, step: Element, range?: Range) {
  if (range) {
    const folded = range.startContainer.parentElement?.closest<HTMLElement>("[data-folded]");
    if (!folded || range.getBoundingClientRect().bottom <= folded.getBoundingClientRect().bottom) return false;
    setExpanded(sessionId, folded.dataset.folded!, true);
  } else {
    step.querySelectorAll<HTMLElement>("[data-folded]").forEach(({ dataset }) => setExpanded(sessionId, dataset.folded!, true));
  }
  return true;
}

interface Edges {
  start: boolean;
  end: boolean;
  /** 离开底部时消息流的内容，之后有变化就提示有新内容。 */
  leftAt?: SessionItem;
  /** 视口里正在看的是第几轮。 */
  turn: number;
  /** 等待回答的提问卡不在视口里时，它在哪一边。 */
  asked?: "above" | "below" | undefined;
}

/** 消息流：虚拟列表，默认贴底，再打开时回到上次看到的地方；往上翻后不再跟随，出现“回到底部”。断线时内容置灰，仍可翻看和复制。 */
export function Thread({ sessionId }: { sessionId: string }) {
  // 等磁盘或首屏到达再挂载列表，让起始滚动位置和首批行同时生效。
  const ready = useSlice(sessionId, slice => !!slice.cursor || slice.stream === "live");
  if (!ready) return <div className="relative min-h-0 flex-1"><Blank sessionId={sessionId} /></div>;
  return <Timeline sessionId={sessionId} />;
}

function Timeline({ sessionId }: { sessionId: string }) {
  const t = useT();
  const hostId = useSlice(sessionId, slice => slice.hostId)!;
  const cache = connections.get(hostId)?.cache;
  const live = useSlice(sessionId, slice => slice.stream === "live");
  const target = useApp(({ reveal: to }) => to?.sessionId === sessionId ? to : undefined);
  const { entries, items, turns, places } = useRows(sessionId);
  const activeTurnId = useSlice(sessionId, (slice) => slice.activeTurnId);
  const earlier = useSlice(sessionId, (slice) => slice.before);
  const loading = useSlice(sessionId, (slice) => slice.loadingHistory);
  const failed = useSlice(sessionId, slice => slice.historyFailed);
  const topic = useSlice(sessionId, (slice) => !!slice.session?.topicOf);
  const online = useApp((state) => sessionOnline(state, sessionId));
  // 从别的对话分出时，展开的前文接在自己的内容上面。
  const from = useForkedFrom(sessionId);
  const forkKey = `fork:${sessionId}`;
  const showHistory = useOpenedRow(sessionId, forkKey) && !!from;
  const source = showHistory ? from.sessionId : undefined;
  useEffect(() => source ? watchSession(source, hostId) : undefined, [hostId, source]);
  const pageId = source ?? sessionId;
  const canLoad = useSlice(pageId, slice => slice.stream === "live" && !!slice.before && !slice.loadingHistory && !slice.historyFailed);
  const history = useRows(showHistory ? from.sessionId : "", from?.at);
  const before = history.items.length;
  const rows = useMemo(() => before > 0 ? [...history.items, ...items] : items, [before, history.items, items]);
  const rowPlaces = useMemo(() => [...history.places, ...places], [history.places, places]);

  const batchId = useApp((state) => askedBatch(state, sessionId));
  const batch = items.find((item) => item.id === batchId);
  const questions = batch?.type === "questionBatch" ? batch.questions.length : 0;

  const list = useRef<LegendListRef>(null);
  const [saved] = useState(() => {
    const position = cache?.positions[sessionId];
    if (!position || target) return;
    const index = rows.findIndex(({ id }) => id === position.key);
    return { index, leftAt: tails.get(position) ?? entries.at(-1), ...position };
  });
  const [restoring, setRestoring] = useState(!!saved && saved.index < 0);
  if (restoring && (target || (!earlier && !rows.some(row => row.id === saved?.key)))) setRestoring(false);
  const [edges, setEdges] = useState<Edges>({ start: !saved, end: !saved, turn: 0, ...(saved && { leftAt: saved.leftAt }) });
  const latest = useRef({ entries, items, turns, batchId });
  useEffect(() => {
    latest.current = { entries, items, turns, batchId };
  });

  const measure = useCallback(() => {
    const state = list.current?.getState();
    if (!state) return;
    // 还没滚到初始位置时没有返回值，这时的滚动位置不算数。
    const anchor = list.current!.anchorVisibleContent({ hold: false });
    if (!anchor) return;
    const { entries: now, turns: marks, batchId: waiting } = latest.current;
    const start = state.scroll <= 1;
    const end = state.distanceFromEnd <= AWAY;
    if (cache && !target && !restoring) {
      const previous = cache.positions[sessionId];
      if (end && previous) {
        cache.setPosition(sessionId);
      } else if (!end && (previous?.key !== anchor.key || previous.offset !== anchor.offset)) {
        const tail = (previous && tails.get(previous)) ?? now.at(-1);
        if (tail) tails.set(anchor, tail);
        cache.setPosition(sessionId, anchor);
      }
    }
    // 贴着底部时当前轮就是最后一轮，否则取顶边附近往上最近的一句。
    const at = state.distanceFromEnd <= 4 ? marks.length - 1
      : marks.findLastIndex(({ id }) => (state.positionByKey(id) ?? Infinity) <= state.scroll + 90);
    const turn = Math.max(0, at);
    const node = list.current!.getScrollableNode();
    const asked = waiting && node ? cardSide(node, waiting, (state.positionByKey(waiting) ?? 0) - state.scroll) : undefined;
    setEdges((last) => last.start === start && last.end === end && last.turn === turn && last.asked === asked ? last
      : { start, end, turn, asked, ...(end ? {} : { leftAt: last.leftAt ?? now.at(-1) }) });
  }, [sessionId, cache, target, restoring]);
  useEffect(() => list.current?.getState().listen("totalSize", () => requestAnimationFrame(measure)), [measure]);
  useEffect(measure, [measure, turns.length, batchId]);

  const [holding, setHolding] = useState<HoldReason>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hold = useCallback((reason: HoldReason) => {
    // 已经贴底时任由列表随收起而上移，继续跟随正在输出的回复。
    if (reason === "collapse" && list.current?.getState().isAtEnd) return;
    clearTimeout(timer.current);
    setHolding(reason);
    // 刚打开时列表还在守着“初始停在底部”，主动滚到原位让它放手。位置取自 DOM，列表记的值可能慢一拍。
    const now = list.current?.getScrollableNode();
    if (now) void list.current?.scrollToOffset({ offset: now.scrollTop, animated: false });
    timer.current = setTimeout(() => {
      const state = list.current?.getState();
      // 收起时只在已到底时恢复跟随，避免把还差几十像素的内容拉到底。
      if (state && state.distanceFromEnd <= (reason === "collapse" ? 1 : AWAY)) void list.current?.scrollToEnd({ animated: false });
      setHolding(undefined);
      measure();
    }, HOLD_MS);
  }, [measure]);
  // 展开后停在前文的末尾，分叉点留在画面下方；收起后分叉点回到顶边附近。
  const shownBefore = useRef(before);
  useEffect(() => {
    if ((before > 0) === (shownBefore.current > 0)) return;
    shownBefore.current = before;
    void nextFrame().then(() => list.current?.scrollToKey({ key: forkKey, viewPosition: before > 0 ? 0.7 : 0, viewOffset: before > 0 ? 0 : JUMP_MARGIN, animated: false }));
  }, [before, forkKey]);
  const [returning, setReturning] = useState(false);
  /** 平滑滚回底部。途中贴底也用平滑方式，否则末尾的行量出更矮的高度时，列表会反复滚向错误的位置，到不了底。 */
  const toBottom = async () => {
    setReturning(true);
    await list.current?.scrollToEnd({ animated: true });
    setReturning(false);
  };
  /** 把一行里的某个元素放到顶边附近，再闪一下。给了 text 时让它露出来并标出，太靠下就对准它。 */
  const jump = useCallback(async (rowId: string, selector: string, text?: string) => {
    hold("jump");
    await nextFrame();
    await list.current?.scrollToKey({ key: rowId, viewOffset: JUMP_MARGIN, viewPosition: 0, animated: false });
    const node = list.current?.getScrollableNode();
    const step = node?.querySelector(selector);
    if (!node || !step) return;
    step.firstElementChild!.animate([{ backgroundColor: "var(--tn-surface-selected)" }, {}], 1600);
    if (text && expandForMatch(sessionId, step, rangeOf(step, text))) await nextFrame();
    // 上方的行量出真实高度后位置还会变，稳定之前逐帧对准。
    for (const end = performance.now() + SETTLE_MS; performance.now() < end; await nextFrame()) {
      const range = text ? rangeOf(step, text) : undefined;
      if (range) markFound(range);
      const view = node.getBoundingClientRect();
      const { top } = step.getBoundingClientRect();
      const hit = range?.getBoundingClientRect().top ?? top;
      const off = (hit - top > view.height / 2 ? hit - view.height / 3 : top - JUMP_MARGIN) - view.top;
      if (Math.abs(off) >= 1) void list.current?.scrollToOffset({ offset: node.scrollTop + off, animated: false });
    }
  }, [hold, sessionId]);
  /** 跳到某一步，先展开它所在的合并行。 */
  const reveal = useCallback((stepId: string) => {
    const row = latest.current.items.find((item) => item.type === "steps" && item.steps.some((step) => step.id === stepId));
    if (!row) return;
    setExpanded(sessionId, row.id, true);
    return jump(row.id, `[data-step="${CSS.escape(stepId)}"]`);
  }, [jump, sessionId]);
  // 打开会话时要定位的卡片，等它载入后再滚过去。
  const jumpToCard = useCallback((id: string, text?: string) => {
    return jump(cardRowId(latest.current.items, id), revealSelector(id), text);
  }, [jump]);
  const returnToMessage = useCallback((id: string) => {
    const node = list.current?.getScrollableNode();
    const message = node?.querySelector(revealSelector(id));
    if (!node || !message || message.getBoundingClientRect().top >= node.getBoundingClientRect().top) return;
    hold("jump");
    void nextFrame().then(() => list.current?.scrollToKey({ key: id, viewOffset: JUMP_MARGIN, viewPosition: 0, animated: false }));
  }, [hold]);
  // 贴底收到一批长问题时，从第一题开始读。翻看历史或恢复旧位置时不抢滚动。
  const previousBatch = useRef(batchId);
  useEffect(() => {
    const fresh = batchId && batchId !== previousBatch.current;
    previousBatch.current = batchId;
    if (!fresh || !edges.end || target) return;
    void nextFrame().then(() => {
      const node = list.current?.getScrollableNode();
      const card = node?.querySelector(revealSelector(batchId));
      if (node && card && card.getBoundingClientRect().top < node.getBoundingClientRect().top) {
        void jumpToCard(batchId);
      }
    });
  }, [batchId, edges.end, target, jumpToCard]);
  const text = target?.text;
  // 搜到的消息可能很早，等后面的都载入再跳，否则刚跳到就算在末尾，会一路跟到底。
  const targetId = target && (live || !text) ? entries.find(target.find)?.id : undefined;
  useReadAtEnd(sessionId, edges.end && !target && !restoring && holding !== "jump");
  // 搜索、回执或已淘汰的旧位置都可能在更早的页。每次只拉一页，切走或失败就停。
  useEffect(() => {
    if (!live || loading || failed || targetId || (!target && !restoring)) return;
    if (restoring && saved && rows.some(item => item.id === saved.key)) {
      hold("jump");
      let cancelled = false;
      void nextFrame().then(async () => {
        if (cancelled) return;
        await list.current?.scrollToKey({ key: saved.key, viewOffset: -saved.offset, animated: false });
        if (!cancelled) setRestoring(false);
      });
      return () => { cancelled = true; };
    }
    if (earlier) void loadEarlier(sessionId);
    else if (target) revealed();
  }, [earlier, failed, hold, live, loading, restoring, rows, saved, sessionId, target, targetId]);

  // 首屏落在一串工具调用中间时，补到这一段的起点。新页开头是另一段就停。
  const filling = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!live || loading || failed || target || restoring || !earlier || filling.current === null) return;
    const leading = items[0];
    if (leading?.type !== "steps" || leading.steps[0]?.id !== earlier ||
        (filling.current && !leading.steps.some(step => step.id === filling.current))) {
      filling.current = null;
      return;
    }
    filling.current = leading.steps[0]!.id;
    void loadEarlier(sessionId);
  }, [earlier, failed, items, live, loading, restoring, sessionId, target]);
  const older = () => {
    filling.current = undefined;
    void loadEarlier(pageId);
  };
  const previousScroll = useRef(0);
  const onScroll = () => {
    measure();
    const scroll = list.current?.getState().scroll;
    if (scroll === undefined) return;
    if (canLoad && !holding && !target && !restoring && scroll < previousScroll.current && scroll <= 240) older();
    previousScroll.current = scroll;
  };
  useEffect(() => {
    if (!targetId) return;
    let cancelled = false;
    void nextFrame().then(async () => {
      if (cancelled) return;
      void jumpToCard(targetId, text);
      // 等 holding 生效再清掉目标，中间空一帧会把停在末尾的旧位置算成已读。
      await nextFrame();
      if (!cancelled && useApp.getState().reveal === target) revealed();
    });
    return () => { cancelled = true; };
  }, [jumpToCard, target, targetId, text]);
  useEffect(() => {
    feed.reveal = (stepId) => void reveal(stepId);
    return () => {
      delete feed.reveal;
    };
  }, [reveal]);
  const [liveTurns, setLiveTurns] = useState<string[]>([]);
  if (activeTurnId !== undefined && !liveTurns.includes(activeTurnId)) setLiveTurns([...liveTurns, activeTurnId]);
  const scope = useMemo(() => ({ sessionId, hold, liveTurns }), [sessionId, hold, liveTurns]);
  const historyScope = useMemo(() => ({ sessionId: from?.sessionId ?? "", hold, liveTurns: [] }), [from?.sessionId, hold]);

  const blank = useSlice(sessionId, isBlank);
  const hasNew = !edges.end && edges.leftAt !== undefined && edges.leftAt !== entries.at(-1);
  const showEarlier = useSlice(pageId, slice => !!slice.before);
  const enabled = useSlice(pageId, slice => slice.stream === "live" && !slice.loadingHistory);
  return (
    <ThreadContext value={scope}><ReturnToMessage value={returnToMessage}>
      <div data-offline={!online || undefined} className={cn("tn-col relative min-h-0 flex-1 transition-opacity", !online && "opacity-60")}>
        <div className="tn-feed h-full" data-start={edges.start || undefined} data-end={edges.end || undefined} data-jump={holding === "jump" || undefined}>
          <LegendList<ThreadItem>
            ref={list}
            data={rows}
            keyExtractor={(item) => item.id}
            getItemType={(item) => item.type}
            renderItem={({ item, index }) => index < before
              ? <ThreadContext value={historyScope}><ThreadRow item={item} sessionId={historyScope.sessionId} {...rowPlaces[index]} /></ThreadContext>
              : <ThreadRow item={item} sessionId={sessionId} {...rowPlaces[index]} />}
            extraData={rowPlaces}
            estimatedItemSize={72}
            {...(saved && saved.index >= 0 ? { initialScrollIndex: { index: saved.index, viewOffset: -saved.offset } } : { initialScrollAtEnd: true })}
            maintainScrollAtEnd={returning ? { animated: true } : !holding}
            maintainScrollAtEndThreshold={0.02}
            maintainVisibleContentPosition={{ data: true, size: true, anchor: "start" }}
            onScroll={onScroll}
            style={{ height: "100%" }}
            contentContainerStyle={{ paddingTop: 8, paddingBottom: 12 }}
            ListHeaderComponent={
              <div className="tn-lane space-y-2 not-empty:pt-2">
                {showEarlier && <Button size="sm" disabled={!enabled} onClick={older}>{t("relay.earlier")}</Button>}
                {topic && <WallNote icon={<ChatTextIcon />}>{t("topic.opened")}</WallNote>}
                <DelegatedFrom sessionId={sessionId} />
              </div>
            }
            ListFooterComponent={<div className="tn-lane">{!blank && !places.at(-1)?.live && <TurnStatus sessionId={sessionId} />}</div>}
          />
        </div>
        {blank && !(from && live) && <Blank sessionId={sessionId} />}
        {turns.length > 1 && (
          <TurnTicks turns={turns} current={edges.turn}
            onJump={(key) => void list.current?.scrollToKey({ key, viewOffset: JUMP_MARGIN, animated: true })} />
        )}
        {/* 贴着正文栏的右边缘，只压在留白和卡片的内边距上，不挡文字。窄窗口留白少，按钮也小一号。 */}
        <div className="tn-lane pointer-events-none absolute inset-x-0 bottom-3">
          <button
            type="button" aria-label={t(hasNew ? "steps.toBottomNew" : "steps.toBottom")}
            disabled={edges.end || returning} onClick={() => void toBottom()}
            className={cn(
              "pointer-events-auto absolute right-1 bottom-0 grid size-8.5 @max-[560px]/tn-col:right-0.5 @max-[560px]/tn-col:size-7 place-items-center rounded-full bg-field text-fg shadow-2 transition-[opacity,transform] outline-none hover:bg-[color-mix(in_srgb,var(--tn-surface-field),var(--tn-text-primary)_7%)] focus-visible:ring-2 focus-visible:ring-focus",
              edges.end && "invisible translate-y-1.5 opacity-0",
            )}
          >
            <CaretDownIcon className="size-icon-toolbar" />
            {hasNew && <span aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-status-unread ring-2 ring-field" />}
          </button>
        </div>
        {batchId && questions > 0 && edges.asked && (
          <button
            type="button" onClick={() => void jumpToCard(batchId)}
            className="absolute bottom-3 left-1/2 flex h-row -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-popover px-3 text-meta whitespace-nowrap text-status-waiting shadow-popover outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
          >
            <WaitDot />
            {t("batch.waiting", { count: questions })}
            {edges.asked === "above" ? <CaretUpIcon aria-hidden className="size-icon" /> : <CaretDownIcon aria-hidden className="size-icon" />}
          </button>
        )}
      </div>
    </ReturnToMessage></ThreadContext>
  );
}
