// 用量的合计、每轮的耗时和输出速度。纯函数，界面和测试共用。
import type { EndStatus, SessionItem, TurnError, UsageRecord, UsageRequest } from "@tenonade/protocol";
import type { MessageKey } from "../../shared/i18n";

/** daemon 每个会话最多保留这么多次请求。 */
export const KEPT_REQUESTS = 2_000;

export const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

export const formatCost = (usd: number) => "$" + usd.toFixed(usd < 1 ? 3 : 2);

export interface UsageTotal {
  requests: number;
  /** 全部已知输入，含缓存命中。 */
  input: number;
  /** 新输入，包括写入缓存的部分。 */
  fresh: number;
  /** Agent 没有报告缓存或输出时省略，不当作 0。 */
  cached?: number;
  output?: number;
  hitRate?: number;
  /** 主线请求每秒输出的 token。 */
  speed?: number;
  /** 有些请求没有报告输出，output 比实际少。 */
  partialOutput: boolean;
}

export const freshInput = (request: UsageRequest) => request.inputTokens + (request.cacheWriteTokens ?? 0);

function generationMs({ durationMs, firstTokenMs, outputTokens }: UsageRequest): number {
  if (durationMs === undefined || firstTokenMs === undefined || !outputTokens) return 0;
  // 短回复可能在几毫秒内一起送达，速度失真。
  const ms = durationMs - firstTokenMs;
  return ms >= 500 ? ms : 0;
}

const tokensPerSecond = (tokens: number, ms: number) => ms ? tokens / (ms / 1000) : undefined;

export const requestSpeed = (request: UsageRequest) => tokensPerSecond(request.outputTokens ?? 0, generationMs(request));

export function totalOf(records: readonly UsageRecord[]): UsageTotal | undefined {
  if (records.length === 0) return;
  const total: UsageTotal = { requests: 0, input: 0, fresh: 0, partialOutput: false };
  // 命中率只看报告了缓存的请求。
  let measured = 0;
  let timedOutput = 0;
  let timedMs = 0;
  for (const { request } of records) {
    total.requests += request.calls ?? 1;
    const fresh = freshInput(request);
    total.fresh += fresh;
    if (request.cacheReadTokens !== undefined) {
      total.cached = (total.cached ?? 0) + request.cacheReadTokens;
      measured += fresh + request.cacheReadTokens;
    }
    if (request.outputTokens === undefined) {
      total.partialOutput = true;
      continue;
    }
    total.output = (total.output ?? 0) + request.outputTokens;
    const ms = generationMs(request);
    if (ms && !request.subagent) {
      timedOutput += request.outputTokens;
      timedMs += ms;
    }
  }
  total.input = total.fresh + (total.cached ?? 0);
  if (measured > 0) total.hitRate = total.cached! / measured;
  total.speed = tokensPerSecond(timedOutput, timedMs);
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

export interface TurnUsage {
  duration?: number;
  output?: number;
  /** 每秒输出的 token。 */
  speed?: number;
}

/** 一轮的耗时、主线输出和速度，records 从新到旧。 */
export function turnUsage(records: readonly UsageRecord[], turnId: string, time: TurnTime = {}): TurnUsage {
  const duration = time.startedAt !== undefined && time.endedAt !== undefined ? time.endedAt - time.startedAt : undefined;
  // 超出保留条数后，最早的一轮只剩一部分请求。
  const cut = records.length >= KEPT_REQUESTS && records.at(-1)!.turnId === turnId;
  const total = cut ? undefined : totalOf(records.filter((record) => record.turnId === turnId && !record.request.subagent));
  const output = total?.partialOutput ? undefined : total?.output;
  return { duration, output, speed: total?.speed };
}
