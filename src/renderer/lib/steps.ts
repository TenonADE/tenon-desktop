// 步骤的说法：一组步骤的摘要、单个步骤在做什么、一轮改了哪些文件。只用协议里的字段，看不出内容的类型用通用说法。
import type { DiffContent, SessionItem, ToolItem, ToolKind, ToolLocation } from "@tenonade/protocol";
import { joinList, t } from "../i18n";
import { displayPath, type FileRoots } from "./file-refs";
import type { StepItem } from "./group-timeline";
import { mainCommand, unwrapShell } from "./shell";
import { joined, tenonTool } from "./tenon-tools";
import { tenonView } from "./tool-output";
import { excerpt, lineCount } from "./text";

const labelOf = (step: StepItem) => (step.type === "tool" ? step.title === "wait_agent" ? t("steps.waitAgent") : tenonTool(step) : undefined);

export const kindOf = (step: StepItem): ToolKind => (step.type === "reasoning" ? "think" : labelOf(step) ? "other" : step.kind);

const baseName = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1) || path;
const diffsOf = (tool: ToolItem) => tool.content.filter((content): content is DiffContent => content.type === "diff");
export const firstLine = (text: string) => text.trim().split("\n", 1)[0] ?? "";

function pathsOf(tool: ToolItem): string[] {
  const diffs = diffsOf(tool);
  return [...new Set((diffs.length > 0 ? diffs : tool.locations).map((item) => item.path))];
}

/** 搜索和网页的标题常常只有工具名，输入里有查询词或网址时用它。 */
function inputText(tool: ToolItem): string | undefined {
  const input = tool.rawInput;
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  return [input.pattern, input.query, input.url, input.keyword, input.command].find((value): value is string => typeof value === "string" && value !== "");
}

/** 标题里列出的文件，带上工具给的行号。命令、搜索和网页的标题不是文件。 */
export function stepFiles(step: StepItem): ToolLocation[] {
  if (step.type === "reasoning" || labelOf(step) || ["execute", "search", "fetch"].includes(step.kind)) return [];
  return pathsOf(step).map((path) => step.locations.find((location) => location.path === path) ?? { path });
}

/** 思考分成标题和点开后的正文。整行加粗或带 # 的首行是标题，正文不再重复它。只有一句短话时没有正文。 */
export function thoughtParts(text: string): { title: string; body: string } {
  const full = text.trim();
  const line = firstLine(full);
  const rest = full.slice(line.length).trim();
  const heading = /^(?:#{1,6}\s.*|\*\*[^*]+\*\*)$/.test(line.trim());
  return { title: excerpt(line), body: heading ? rest : rest || lineCount(line) > 1 ? full : "" };
}

/** 这一步的对象：命令、文件、查询词、Tenon 工具的说法或标题。 */
export function stepDetail(step: StepItem, root?: FileRoots): string {
  if (step.type === "reasoning") return thoughtParts(step.text).title;
  const label = labelOf(step);
  if (label) return label;
  if (step.kind === "execute") return firstLine(step.command ? mainCommand(unwrapShell(step.command)) : step.title);
  if (step.kind === "search" || step.kind === "fetch") return inputText(step) ?? step.title;
  return joinList(stepFiles(step).map(({ path }) => displayPath(path, root))) || step.title;
}

export const stepRunning = (step: StepItem) => step.status === "running" || step.status === "pending";

/** 步骤前面的动词。waiting 表示在等用户批准，这时和还没开始的都不说成正在做。 */
export function stepVerb(step: StepItem, waiting = false): string {
  if (waiting) return t("steps.awaiting");
  const tense = step.status === "pending" ? "steps.pending" : step.status === "running" ? "steps.doing" : "steps.did";
  return t(`${tense}.${kindOf(step)}`);
}

/** 一步分成两段：做什么，对什么做。Tenon 工具的说法已经是完整的动作，不再加动词。 */
export function stepParts(step: StepItem, root?: FileRoots, waiting = false, chatTitle?: string): [verb: string, detail: string] {
  const label = labelOf(step);
  if (label && step.type === "tool" && !waiting && step.status !== "pending") {
    const view = tenonView(step);
    return [label, firstLine(view ? joined(chatTitle, view.detail) : inputText(step) ?? "")];
  }
  return [stepVerb(step, waiting), stepDetail(step, root)];
}

/** 一步的完整说法，例如“正在运行 pnpm test”。 */
export const stepText = (step: StepItem, root?: FileRoots, waiting = false) => stepParts(step, root, waiting).filter(Boolean).join(" ");

export type StepAction = "edit" | "execute" | "read" | "other";

/** 摘要里的一个动作。text 是完整说法，悬停和读屏时用。 */
export interface StepGroup {
  action: StepAction;
  count: number;
  text: string;
  additions?: number;
  deletions?: number;
}

export interface StepsSummary {
  /** 做完的步骤按动作合并，固定按改、运行、看、其他的顺序。 */
  groups: StepGroup[];
  /** 写成文字的一步，只有一次工具调用时才有。 */
  step?: StepItem;
  failed: number;
  /** 只有思考时的说法。 */
  thought?: string;
}

const FILE_KINDS = ["edit", "delete", "move"] as const;

export const lineTotals = (tools: readonly ToolItem[]) => {
  const diffs = tools.flatMap(diffsOf);
  return diffs.length === 0 ? {} : {
    additions: diffs.reduce((sum, diff) => sum + diff.additions, 0),
    deletions: diffs.reduce((sum, diff) => sum + diff.deletions, 0),
  };
};

/** 同一个文件只算一次，没给路径的每次算一个。 */
const fileCount = (tools: readonly ToolItem[]) =>
  new Set(tools.flatMap(pathsOf)).size + tools.filter((tool) => pathsOf(tool).length === 0).length;

/** 做完的一段步骤怎么写成一行。 */
export function summarizeSteps(steps: readonly StepItem[]): StepsSummary {
  const failed = steps.filter((step) => step.status === "failed").length;
  const tools = steps.filter((step) => step.type === "tool");
  if (tools.length === 1) return { groups: [], step: tools[0]!, failed };
  if (tools.length === 0) {
    const title = steps.length === 1 && stepDetail(steps[0]!);
    return { groups: [], failed, thought: title ? `${t("steps.did.think")} · ${title}` : t("steps.thought") };
  }

  const of = (kind: ToolKind) => tools.filter((tool) => kindOf(tool) === kind);
  const groups: StepGroup[] = [];
  const add = (action: StepAction, count: number, texts: string[], lines = {}) => {
    if (count > 0) groups.push({ action, count, text: texts.join(" · "), ...lines });
  };

  // 失败和取消的编辑没有改动文件，只计入失败数。
  const edits = FILE_KINDS.map((kind) => ({ kind, done: of(kind).filter((tool) => tool.status === "completed") })).filter(({ done }) => done.length > 0);
  const edited = edits.flatMap(({ done }) => done);
  add("edit", fileCount(edited), edits.map(({ kind, done }) => {
    const names = [...new Set(done.flatMap(pathsOf))].map(baseName);
    const shown = joinList(names.slice(0, 2));
    return t(`steps.files.${kind}`, {
      files: names.length > 2 ? t("steps.moreFiles", { files: shown, count: names.length - 2 }) : shown || t("steps.someFiles", { count: done.length }),
    });
  }), lineTotals(edited));

  const commands = of("execute").length;
  add("execute", commands, [t("steps.commands", { count: commands })]);

  const looks = [["steps.reads", fileCount(of("read"))], ["steps.searches", of("search").length], ["steps.fetches", of("fetch").length]] as const;
  add("read", looks.reduce((sum, [, count]) => sum + count, 0), looks.filter(([, count]) => count > 0).map(([key, count]) => t(key, { count })));

  const others = [...of("other"), ...of("think"), ...of("switch_mode")];
  const named = Map.groupBy(others, labelOf);
  const unnamed = named.get(undefined)?.length ?? 0;
  add("other", others.length, [
    ...[...named].flatMap(([label, { length: count }]) => label ? [count > 1 ? t("steps.times", { name: label, count }) : label] : []),
    ...(unnamed > 0 ? [t("steps.others", { count: unnamed })] : []),
  ]);
  return { groups, failed };
}

/** 一段步骤从什么时候算起：第一步开始的时刻，往后推掉等用户批准的时间。同时在等的几步只算一次。 */
export function stepsSince(steps: readonly StepItem[], decidedAt: Readonly<Record<string, number>>): number | undefined {
  const first = steps[0]!.startedAt;
  if (first === undefined) return undefined;
  let since = first;
  let counted = first;
  for (const { id, startedAt = Infinity } of steps) {
    const decided = decidedAt[id] ?? 0;
    since += Math.max(0, decided - Math.max(startedAt, counted));
    if (decided > startedAt) counted = Math.max(counted, decided);
  }
  return since;
}

/** 进行中的几种状态，各有自己的颜色。 */
export type RunState = "starting" | "thinking" | "tool" | "agent" | "waiting";

export function runState(step: StepItem | undefined, waiting = false): RunState {
  if (waiting) return "waiting";
  if (step?.type !== "tool") return "thinking";
  return step.title === "wait_agent" ? "agent" : "tool";
}

/** 这一轮最后一个还没结束的条目。 */
export const currentItem = (items: readonly SessionItem[], turnId: string) =>
  items.findLast((entry) => entry.turnId === turnId && entry.status === "running" && entry.type !== "delegation");

/** 没有写在过程行里时，这一轮正在做什么。 */
export function activityOf(item: SessionItem | undefined): { state: RunState; text: string } {
  switch (item?.type) {
    case "tool": return { state: runState(item), text: stepText(item) };
    case "reasoning": return { state: "thinking", text: stepVerb(item) };
    case "agentMessage": return { state: "thinking", text: t("steps.replying") };
    case "subagent": return { state: "agent", text: t("steps.subagentWorking") };
    case "compaction": return { state: "thinking", text: t("compaction.running") };
    default: return { state: "thinking", text: t("steps.working") };
  }
}

export interface FileChange {
  path: string;
  additions: number;
  deletions: number;
  diffs: DiffContent[];
}

/** 合并同一文件的多次改动，按改动行数从多到少排列。 */
export function fileChanges(edits: readonly ToolItem[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const diff of edits.flatMap(diffsOf)) {
    const file = files.get(diff.path) ?? { path: diff.path, additions: 0, deletions: 0, diffs: [] };
    file.additions += diff.additions;
    file.deletions += diff.deletions;
    file.diffs.push(diff);
    files.set(diff.path, file);
  }
  return [...files.values()].sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions));
}

/** 计时文字，例如“42 秒”“1 分 08 秒”。 */
export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  if (h > 0) return t("steps.elapsedHours", { h, m });
  return m > 0 ? t("steps.elapsedMinutes", { m, s: String(s).padStart(2, "0") }) : t("steps.elapsedSeconds", { s });
}
