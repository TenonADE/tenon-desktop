// 提问卡填到一半的回答：选中的和自己写的分开记，换选项时写过的话还在。
import type { BatchResult, BatchResults } from "@tenonade/protocol";

export interface Pick {
  /** 选项下标，"own" 是自己输入，省略是没选。 */
  choice?: number | "own";
  text?: string;
}
/** 只用于 itemId 这张卡，picks 与问题逐项对应。 */
export interface BatchDraft { itemId: string; picks: Pick[] }

/** 自己输入但没写内容算没答。 */
export function resultOf({ choice, text }: Pick): BatchResult {
  if (choice !== "own") return choice === undefined ? {} : { option: choice };
  return text?.trim() ? { text: text.trim() } : {};
}

export const isAnswered = ({ option, text }: BatchResult) => option !== undefined || text !== undefined;
export const answeredCount = (picks: Pick[]) => picks.filter((pick) => isAnswered(resultOf(pick))).length;
export const resultsOf = (picks: Pick[]) => picks.map(resultOf) as BatchResults;
export const picksOf = (results: BatchResults): Pick[] =>
  results.map(({ option, text }) => (text === undefined ? { choice: option } : { choice: "own", text }));
