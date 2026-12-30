// 把会话条目整理成消息流要显示的行：连续的思考和工具合成一行步骤，轮次结束后附上改动文件和末行。
import type { ArtifactItem, AgentMessageItem, DelegatedFrom, DelegationItem, ForkPoint, ReasoningItem, Session, SessionItem, ToolItem, UserMessageItem } from "@tenonade/protocol";
import { tenonToolName } from "./tenon-tools";
import type { TurnEnd, TurnTime } from "./usage";

export type StepItem = ToolItem | ReasoningItem;
export type StepsItem = { type: "steps"; id: string; steps: StepItem[] };
export type ReplyItem = { type: "reply"; id: string; messages: AgentMessageItem[] };
export type DelegationsItem = { type: "delegations"; id: string; turnId: string | undefined; cards: DelegationItem[] };
/** 一轮改动的文件。 */
export type ChangesItem = { type: "changes"; id: string; edits: ToolItem[] };
/** 一轮的最后一行：失败原因或“已中断”、复制和分叉、用时。 */
export type TurnEndItem = {
  type: "turnEnd";
  id: string;
  turnId: string;
  /** 这一轮的最后一条回复。 */
  reply?: AgentMessageItem;
  /** 没有正常结束时的结果。 */
  end?: TurnEnd;
};
/** 这个对话从别的对话分出的地方。inHistory 表示它在展开的前文里，不再往上展开。 */
export type ForkItem = { type: "fork"; id: string; inHistory: boolean; turnId?: undefined };
export type ThreadItem = Exclude<SessionItem, StepItem | AgentMessageItem | DelegationItem | ArtifactItem> | (ArtifactItem & { preview: boolean }) | StepsItem | ReplyItem | DelegationsItem | ChangesItem | TurnEndItem | ForkItem;

export const hasChanges = (item: SessionItem): item is ToolItem =>
  item.type === "tool" && item.status === "completed" && item.content.some((content) => content.type === "diff");

/** 用户自己写的话。回答提问卡的内容显示在卡上，这里只取另写的。 */
export const spokenText = ({ text, answersTo }: UserMessageItem) => (answersTo ? answersTo.text ?? "" : text);

/** 旧记录可能只保留开轮时间，不能把这一轮的插话也标成同一时刻。 */
export function sentAt(item: UserMessageItem, items: readonly SessionItem[], times: Record<string, TurnTime>) {
  if (item.startedAt !== undefined) return item.startedAt;
  const start = times[item.turnId]?.startedAt;
  return start !== undefined && items.find(entry => entry.turnId === item.turnId)?.id === item.id ? start : undefined;
}

/** 到分叉处为止的条目，找不到分叉处时为空。 */
export const throughPoint = (items: readonly SessionItem[], at: ForkPoint): readonly SessionItem[] =>
  items.slice(0, items.findLastIndex((item) => (at.kind === "item" ? item.id : item.turnId) === at.id) + 1);

interface TurnRows {
  /** 这一轮的行到 out 的第几行为止，不含。 */
  until: number;
  edits: ToolItem[];
  reply?: AgentMessageItem;
  end?: TurnEnd;
}

/** 自成一张卡片或直接放在背景上的条目，不跟着上一轮。 */
const APART: ReadonlySet<SessionItem["type"]> = new Set(["topicResult", "handoffTo"]);

/** activeTurnId 是还在进行的一轮，它的改动卡和末行等结束后再出现。ends 是每一轮的结果。 */
export function groupTimeline(items: readonly SessionItem[], activeTurnId?: string, ends: Readonly<Record<string, TurnEnd>> = {}): ThreadItem[] {
  const out: ThreadItem[] = [];
  const turns = new Map<string, TurnRows>();
  let turn: TurnRows | undefined;
  // 提问由回答卡片显示，不再列出对应的工具。MCP 表单的上级是实际调用的工具，照常列出。
  const asking = new Set<string>();
  const delegated = new Set<string>();
  const artifactKey = (item: ArtifactItem) => JSON.stringify([item.deviceId, item.artifactId]);
  const latest = new Map<string, ArtifactItem>();
  const published = new Set<string>();
  const unmatched = new Map<string, number>();
  for (const item of items) {
    if (item.type === "question" && !item.elicitation) asking.add(item.parentItemId);
    if (item.type === "delegation") delegated.add(item.delegation.id);
    if (item.type === "artifact") {
      if ((latest.get(artifactKey(item))?.version ?? 0) <= item.version) latest.set(artifactKey(item), item);
      if (item.parentItemId) published.add(item.parentItemId);
      else if (item.turnId) unmatched.set(item.turnId, (unmatched.get(item.turnId) ?? 0) + 1);
    }
  }

  for (const item of items) {
    if (asking.has(item.id)) continue;
    // 有些 Agent 没有回传父调用 ID，每张这样的卡片最多抵消同轮一次成功发布。
    if (item.type === "tool" && item.status === "completed" &&
        (item.title === "publish_artifact" || tenonToolName(item.title) === "publish_artifact")) {
      if (published.has(item.id)) continue;
      const count = item.turnId && unmatched.get(item.turnId);
      if (item.turnId && count) {
        unmatched.set(item.turnId, count - 1);
        continue;
      }
    }
    // 委派卡片和调用按对话内的委派 ID 对应，失败的重试仍留在过程行。
    if (item.type === "tool" && item.status !== "failed" && tenonToolName(item.title) === "delegate") {
      const input = item.rawInput;
      const id = input && typeof input === "object" && !Array.isArray(input) && input.delegationId;
      if (typeof id === "string" && delegated.has(id)) continue;
    }
    if (item.turnId !== undefined) {
      turn = turns.get(item.turnId);
      if (!turn) {
        const end = ends[item.turnId];
        turns.set(item.turnId, turn = { until: out.length, edits: [], ...(end && end.status !== "completed" && { end }) });
      }
    }
    if (hasChanges(item)) turn!.edits.push(item);
    // 失败原因写在末行，和它相同的错误条目不再单独显示。
    if (item.type === "error" && item.turnId !== undefined && turn!.end?.status === "failed" && (turn!.end.reason ?? item.message) === item.message) {
      turn!.end = { ...turn!.end, reason: item.message };
      continue;
    }
    if (item.type === "tool" || item.type === "reasoning") {
      const last = out.at(-1);
      if (last?.type === "steps" && last.steps[0]!.turnId === item.turnId) last.steps.push(item);
      else out.push({ type: "steps", id: `steps:${item.id}`, steps: [item] });
    } else if (item.type === "delegation") {
      const last = out.at(-1);
      if (last?.type === "delegations" && last.turnId === item.turnId) last.cards.push(item);
      else out.push({ type: "delegations", id: item.id, turnId: item.turnId, cards: [item] });
    } else if (item.type === "agentMessage") {
      // 刚开始、还没有文字的回复不占行，也不打断步骤。
      if (!item.text) continue;
      turn!.reply = item;
      // 同轮相邻的正文一起布局，短回复按最宽的一段收窄。
      const last = out.at(-1);
      if (last?.type === "reply" && last.messages[0]!.turnId === item.turnId) last.messages.push(item);
      else out.push({ type: "reply", id: item.id, messages: [item] });
    } else if (item.type === "artifact") {
      out.push({ ...item, preview: latest.get(artifactKey(item)) === item });
    } else if (item.type !== "userMessage" || spokenText(item) || item.attachments || item.resourceReferences) out.push(item);
    else continue;
    // 不属于任何一轮的条目紧接在后面时，也算在这张卡里。
    if (turn && (item.turnId !== undefined || (turn.until === out.length - 1 && !APART.has(item.type)))) turn.until = out.length;
  }

  const tails: ThreadItem[][] = [];
  for (const [turnId, { until, edits, reply, end }] of turns) {
    if (turnId === activeTurnId) continue;
    const tail = tails[until] ??= [];
    if (edits.length > 0) tail.push({ type: "changes", id: `changes:${turnId}`, edits });
    if (reply || end) tail.push({ type: "turnEnd", id: `end:${turnId}`, turnId, ...(reply && { reply }), ...(end && { end }) });
  }
  return [...(tails[0] ?? []), ...out.flatMap((row, at) => [row, ...(tails[at + 1] ?? [])])];
}

const turnOf = (item: ThreadItem) =>
  item.type === "steps" ? item.steps[0]!.turnId : item.type === "reply" ? item.messages[0]!.turnId : item.type === "changes" ? item.edits[0]!.turnId : item.turnId;

export interface MessageSource {
  sessionId: string;
  remote: boolean;
  delegatedFrom?: DelegatedFrom;
}

/** 这条消息由派出这个对话的 Agent 写，返回来源对话。派出的任务里只有第一句是；子 Agent 对话里都是。 */
export function assignerOf(session: Session | undefined, isFirstUserMessage: boolean): MessageSource | undefined {
  if (!session) return undefined;
  if (session.parentSessionId) return { sessionId: session.parentSessionId, remote: false };
  if (session.delegatedFrom && isFirstUserMessage) {
    return { sessionId: session.delegatedFrom.sessionId, remote: !!session.delegatedFrom.peerId, delegatedFrom: session.delegatedFrom };
  }
  return undefined;
}

/** 唤醒这一轮的插件。只看第一句，后续插话由消息自己的 origin 标明来源。 */
export const wakeOf = <T>(items: readonly SessionItem[], pluginTurns: Readonly<Record<string, T>>, { id, turnId }: { id: string; turnId?: string }): T | undefined => {
  const wake = turnId === undefined ? undefined : pluginTurns[turnId];
  return wake && items.find((item) => item.type === "userMessage" && item.turnId === turnId)?.id === id ? wake : undefined;
};

/** 派出的任务里，首句已经画成带交办来源的卡片，顶部不必再重复显示胶囊。 */
export function hasDelegationCard<T>(
  session: Session | undefined,
  items: readonly SessionItem[],
  pluginTurns: Readonly<Record<string, T>>,
): boolean {
  if (!session?.delegatedFrom || session.parentSessionId) return false;
  const first = items.find((item): item is UserMessageItem => item.type === "userMessage");
  return !!first && !!(spokenText(first) || first.attachments?.length) && !first.origin && !first.replyFrom && !wakeOf(items, pluginTurns, first);
}

/** 不是用户在这个对话里说的话：插件唤醒、其他对话发来或回复，以及 Agent 代写的第一句。 */
export const isIncoming = <T>(
  session: Session | undefined,
  items: readonly SessionItem[],
  pluginTurns: Readonly<Record<string, T>>,
  item: UserMessageItem,
): boolean => !!item.origin || !!item.replyFrom || !!wakeOf(items, pluginTurns, item)
  || !!assignerOf(session, items.find((entry) => entry.type === "userMessage")?.id === item.id);

/** 每一行是否另起一张卡片。一轮一张，新来的消息（话题交回主对话的结论、插件的唤醒）单独一张。不属于任何一轮的条目跟着上一行。 */
export function cardStarts(items: readonly ThreadItem[], sessionId: string, isWake: (item: ThreadItem) => boolean = () => false): boolean[] {
  const alone = (item: ThreadItem | undefined) => !!item && ((item.type === "topicResult" && item.topicSessionId !== sessionId) || isWake(item));
  let turnId: string | undefined;
  return items.map((item, at) => {
    const next = turnOf(item) ?? turnId;
    const changed = next !== turnId;
    turnId = next;
    return changed || alone(item) || alone(items[at - 1]);
  });
}

/** 连续正文和委派共用第一条的行号，跳转仍定位到组内命中的条目。 */
export function cardRowId(items: readonly ThreadItem[], id: string) {
  const row = items.find(item =>
    (item.type === "reply" && item.messages.some(message => message.id === id)) ||
    (item.type === "delegations" && item.cards.some(card => card.id === id)));
  return row?.id ?? id;
}

const same = (a: unknown, b: unknown) =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, at) => value === b[at]));

/** 每次整理都会产生新的行对象，用内容判断一行有没有变，没变的行不重新渲染。 */
export function sameRow(a: ThreadItem, b: ThreadItem): boolean {
  if (a === b) return true;
  if (a.type !== b.type || !["artifact", "steps", "reply", "delegations", "changes", "turnEnd"].includes(a.type)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key as keyof ThreadItem], b[key as keyof ThreadItem]));
}
