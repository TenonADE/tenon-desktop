// 用量的合计、每轮的耗时和输出速度。纯函数，界面和测试共用。
import { totalOf } from "@tenonade/protocol/usage";
export { totalOf, requestSpeed } from "@tenonade/protocol/usage";
import type { EndStatus, SessionItem, TurnError, UsageRecord } from "@tenonade/protocol";
import type { MessageKey } from "../../shared/i18n";

/** daemon 每个会话最多保留这么多次请求。 */
export const KEPT_REQUESTS = 2_000;

export const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

export const formatCost = (usd: number) => "$" + usd.toFixed(usd < 1 ? 3 : 2);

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
