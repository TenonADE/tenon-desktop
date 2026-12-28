// 任务概览的汇总：从全部条目里取出计划、改动、一起做的任务和命令。纯函数，不依赖 React。
import type { DelegationItem, EndStatus, PlanItem, PlanStep, SessionItem, SubagentItem, ToolItem } from "@tenonade/protocol";
import type { SessionSlice } from "../state/session-reducer";
import { firstLine, stepRunning } from "./steps";

/** 最近一次列了步骤的计划。 */
export const latestPlan = (items: readonly SessionItem[]) =>
  items.findLast((item): item is PlanItem => item.type === "plan" && item.steps.length > 0);

/** 标题栏显示的计划：只看最近一轮，进行中一直显示。正常结束就收起，出错或中断时没做完的留到下一轮开始。 */
export function headerPlan({ items, latestTurn, turnEnds }: Pick<SessionSlice, "items" | "latestTurn" | "turnEnds">): PlanItem | undefined {
  const plan = latestPlan(items);
  if (!plan || plan.turnId !== latestTurn?.id) return;
  const end = turnEnds[plan.turnId]?.status;
  // 进行中就取消的，是 Agent 自己撤掉的计划。
  const shown = end ? end !== "completed" && plan.steps.some((step) => step.status !== "completed") : plan.status !== "cancelled";
  return shown ? plan : undefined;
}

/** 这一轮出错或中断后，Agent 不会再改步骤的状态，正在做的那一步改成这一轮的结果。 */
export const settleSteps = (steps: readonly PlanStep[], end: EndStatus | undefined) =>
  steps.map((step) => (step.status === "running" && end && end !== "completed" ? { ...step, status: end } : step));

/** 最近一次改这个文件的步骤。 */
export const lastEdit = (edits: readonly ToolItem[], path: string) =>
  edits.findLast((edit) => edit.content.some((content) => content.type === "diff" && content.path === path));

export const isTask = (item: SessionItem): item is DelegationItem | SubagentItem => item.type === "delegation" || item.type === "subagent";

/** 有些 Agent 回放时只给结果，缺失任务原文的诊断不作为已完成任务的标题。 */
export const subagentSummary = (item: SubagentItem) =>
  item.taskPending ? undefined : firstLine(item.task) || (item.status === "completed" ? firstLine(item.result ?? "").replace(/^[#*\s]+|\*+$/g, "") : item.reason);

export const isCommand = (item: SessionItem): item is ToolItem => item.type === "tool" && item.kind === "execute";

/** 命令的输出会一直增加，概览只看命令和状态。 */
export const sameCommand = (a: ToolItem, b: ToolItem) =>
  a.id === b.id && a.status === b.status && a.command === b.command && a.title === b.title;

/** 没结束的和失败的单独列出，其余收起，都是新的在前。 */
export function splitCommands(commands: readonly ToolItem[]): { shown: ToolItem[]; rest: ToolItem[] } {
  const latest = commands.toReversed();
  const important = (item: ToolItem) => stepRunning(item) || item.status === "failed";
  return { shown: latest.filter(important), rest: latest.filter((item) => !important(item)) };
}

/** 每一项都没变时沿用上一次的数组，订阅它的组件就不会重渲染。 */
export const keepSame = <T,>(previous: T[], next: T[], same: (a: T, b: T) => boolean = Object.is): T[] =>
  previous.length === next.length && next.every((item, at) => same(previous[at]!, item)) ? previous : next;
