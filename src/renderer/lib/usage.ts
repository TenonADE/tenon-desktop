// 用量的合计、每轮的耗时和输出速度。纯函数，界面和测试共用。
import type { EndStatus, SessionItem, TurnError, UsageRecord, UsageRequest } from "@tenonade/protocol";
import type { MessageKey } from "../../shared/i18n";

/** daemon 每个会话最多保留这么多次请求。 */
export const KEPT_REQUESTS = 2_000;

export const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

export const formatCost = (usd: number) => "$" + usd.toFixed(usd < 1 ? 3 : 2);

export interface UsageTotal {
  requests: number;
  /** 不含缓存命中的输入，包括写入缓存的部分。 */
  input: number;
  /** Agent 没有报告缓存或输出时省略，不当作 0。 */
  cached?: number;
  output?: number;
  hitRate?: number;
  /** 有些请求没有报告输出，output 比实际少。 */
  partialOutput: boolean;
}

export const freshInput = (request: UsageRequest) => request.inputTokens + (request.cacheWriteTokens ?? 0);

export function totalOf(records: readonly UsageRecord[]): UsageTotal | undefined {
  if (records.length === 0) return;
  const total: UsageTotal = { requests: 0, input: 0, partialOutput: false };
  // 命中率只看报告了缓存的请求。
  let measured = 0;
  for (const { request } of records) {
    total.requests += request.calls ?? 1;
    total.input += freshInput(request);
    if (request.cacheReadTokens !== undefined) {
      total.cached = (total.cached ?? 0) + request.cacheReadTokens;
      measured += freshInput(request) + request.cacheReadTokens;
    }
    if (request.outputTokens !== undefined) total.output = (total.output ?? 0) + request.outputTokens;
    else total.partialOutput = true;
  }
  if (measured > 0) total.hitRate = total.cached! / measured;
  return total;
}

/** 费用算到哪里为止。Pi 每次启动都从零累计，其他 Agent 按原生会话累计，整理对话或换 Agent 后重新计算。 */
export function costLabel(harness: string | undefined, items: readonly SessionItem[]): MessageKey {
  if (harness === "pi") return "usage.costRun";
  return items.some((item) => item.type === "contextRefresh" && item.status === "completed") ? "usage.costSince" : "usage.cost";
}

export interface TurnTime {
  startedAt?: number;
  endedAt?: number;
}

/** 一轮怎么结束的。 */
export interface TurnEnd {
  status: EndStatus;
  reason?: string;
  error?: TurnError;
  /** 这一轮用的是其他电脑上的 Agent 时，是哪台、哪个。 */
  remote?: { peerId: string; runtimeId: string };
}

/** 这些时间里模型没有在输出。委派卡片的生命周期独立于发起它的一轮，不算在内。 */
const PAUSES: ReadonlySet<SessionItem["type"]> = new Set(["tool", "subagent", "approval", "question", "pluginActivity", "compaction"]);

/** 一轮里模型自己花的时间：整轮时长减去运行工具和等人确认的时间，重叠的只减一次。算不准时返回 undefined。 */
export function modelTime(items: readonly SessionItem[], turnId: string, { startedAt, endedAt }: TurnTime): number | undefined {
  if (startedAt === undefined || endedAt === undefined) return;
  const pauses: [number, number][] = [];
  for (const item of items) {
    if (item.turnId !== turnId || !PAUSES.has(item.type)) continue;
    // 自动通过的审批等一出现就已结束，只有开始时间。工具缺少结束时间时不知道跑了多久。
    if (item.endedAt === undefined && (item.type === "tool" || item.type === "subagent")) return;
    if (item.startedAt === undefined) return;
    pauses.push([item.startedAt, item.endedAt ?? item.startedAt]);
  }
  let time = endedAt - startedAt;
  let until = startedAt;
  for (const [from, to] of pauses.toSorted((a, b) => a[0] - b[0])) {
    const end = Math.min(to, endedAt);
    if (end > until) time -= end - Math.max(from, until);
    until = Math.max(until, end);
  }
  return time;
}

export interface TurnUsage {
  duration?: number;
  output?: number;
  /** 每秒输出的 token。 */
  speed?: number;
}

/** 一轮的耗时、主线输出和速度，records 从新到旧。 */
export function turnUsage(records: readonly UsageRecord[], items: readonly SessionItem[], turnId: string, time: TurnTime): TurnUsage {
  const duration = time.startedAt !== undefined && time.endedAt !== undefined ? time.endedAt - time.startedAt : undefined;
  // 超出保留条数后，最早的一轮只剩一部分请求。
  const cut = records.length >= KEPT_REQUESTS && records.at(-1)!.turnId === turnId;
  const total = cut ? undefined : totalOf(records.filter((record) => record.turnId === turnId && !record.request.subagent));
  const output = total?.partialOutput ? undefined : total?.output;
  const model = output && modelTime(items, turnId, time);
  // 不到半秒的时间差误差太大。
  return { duration, output, speed: output && model && model >= 500 ? output / (model / 1000) : undefined };
}
