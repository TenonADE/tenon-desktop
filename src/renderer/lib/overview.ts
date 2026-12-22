// 任务概览的汇总：从全部条目里取出计划、改动、一起做的任务和命令。纯函数，不依赖 React。
import type { DelegationItem, PlanItem, SessionItem, SubagentItem, ToolItem } from "@tenonade/protocol";
import { stepRunning } from "./steps";

/** 最近一次列了步骤的计划。 */
export const latestPlan = (items: readonly SessionItem[]) =>
  items.findLast((item): item is PlanItem => item.type === "plan" && item.steps.length > 0);

/** 最近一次改这个文件的步骤。 */
export const lastEdit = (edits: readonly ToolItem[], path: string) =>
  edits.findLast((edit) => edit.content.some((content) => content.type === "diff" && content.path === path));

export const isTask = (item: SessionItem): item is DelegationItem | SubagentItem => item.type === "delegation" || item.type === "subagent";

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
