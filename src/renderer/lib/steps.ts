// 步骤的说法：一组步骤的摘要、单个步骤在做什么、一轮改了哪些文件。只用协议里的字段，看不出内容的类型用通用说法。
import type { DiffContent, SessionItem, ToolItem, ToolKind, ToolLocation } from "@tenonade/protocol";
import { joinList, t } from "../i18n";
import type { StepItem } from "./group-timeline";
import { mainCommand, unwrapShell } from "./shell";
import { joined, tenonTool } from "./tenon-tools";
import { tenonView } from "./tool-output";
import { excerpt, lineCount } from "./text";

const labelOf = (step: StepItem) => (step.type === "tool" ? step.title === "wait_agent" ? t("steps.waitAgent") : tenonTool(step) : undefined);

export const kindOf = (step: StepItem): ToolKind => (step.type === "reasoning" ? "think" : labelOf(step) ? "other" : step.kind);

/** 项目内的文件只显示相对路径。 */
export const relativePath = (path: string, root: string | undefined) =>
  root && path.startsWith(root + "/") ? path.slice(root.length + 1) : path;

/** 只缩短改动列表的显示文字，文件定位仍使用原路径。 */
export function changePath(path: string, root: string | undefined): string {
  const relative = relativePath(path, root);
  if (!relative.startsWith("/") && !relative.startsWith("~/")) return relative;
  // 既可从项目根，也可从任务内任一仓库查看并排的工作树。
  const task = /^(.*-tasks\/[^/]+)\/(.+)$/.exec(path);
  if (task && root && (root.startsWith(task[1] + "/") || path.startsWith(root + "-tasks/"))) return task[2]!;
  const tail = path.replace(/^(?:\/(?:Users|home)\/[^/]+|~)?\//, "");
  return "…/" + tail.split("/").slice(-3).join("/");
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;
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
export function stepDetail(step: StepItem, root?: string): string {
  if (step.type === "reasoning") return thoughtParts(step.text).title;
  const label = labelOf(step);
  if (label) return label;
  if (step.kind === "execute") return firstLine(step.command ? mainCommand(unwrapShell(step.command)) : step.title);
  if (step.kind === "search" || step.kind === "fetch") return inputText(step) ?? step.title;
  return joinList(stepFiles(step).map(({ path }) => relativePath(path, root))) || step.title;
}

export const stepRunning = (step: StepItem) => step.status === "running" || step.status === "pending";

/** 步骤前面的动词。waiting 表示在等用户批准，这时和还没开始的都不说成正在做。 */
export function stepVerb(step: StepItem, waiting = false): string {
  if (waiting) return t("steps.awaiting");
  const tense = step.status === "pending" ? "steps.pending" : step.status === "running" ? "steps.doing" : "steps.did";
  return t(`${tense}.${kindOf(step)}`);
}

/** 一步分成两段：做什么，对什么做。Tenon 工具的说法已经是完整的动作，不再加动词。 */
export function stepParts(step: StepItem, root?: string, waiting = false, chatTitle?: string): [verb: string, detail: string] {
  const label = labelOf(step);
  if (label && step.type === "tool" && !waiting && step.status !== "pending") {
    const view = tenonView(step);
    return [label, firstLine(view ? joined(chatTitle, view.detail) : inputText(step) ?? "")];
  }
  return [stepVerb(step, waiting), stepDetail(step, root)];
}

/** 一步的完整说法，例如“正在运行 pnpm test”。 */
export const stepText = (step: StepItem, root?: string, waiting = false) => stepParts(step, root, waiting).filter(Boolean).join(" ");

/** 摘要里的一段，改动的增减数单独给出以便着色。 */
export interface SummaryPart {
  text: string;
  additions?: number;
  deletions?: number;
}

export interface StepsSummary {
  parts: SummaryPart[];
  /** 最多三种，不重复，按首次出现的顺序。思考不算，除非只有思考。 */
  icons: ToolKind[];
  /** 最近一个还没结束的步骤。 */
  current?: StepItem;
}

const FILE_KINDS = ["edit", "delete", "move"] as const;

export function summarizeSteps(steps: readonly StepItem[]): StepsSummary {
  const tools = steps.filter((step): step is ToolItem => step.type === "tool" && !stepRunning(step));
  const of = (kind: ToolKind) => tools.filter((tool) => kindOf(tool) === kind);
  const parts: SummaryPart[] = [];
  const add = (key: "steps.commands" | "steps.searches" | "steps.reads" | "steps.fetches", count: number) => {
    if (count > 0) parts.push({ text: t(key, { count }) });
  };

  add("steps.commands", of("execute").length);
  for (const kind of FILE_KINDS) {
    // 失败和取消的编辑没有改动文件，只计入失败数。
    const done = of(kind).filter((tool) => tool.status === "completed");
    if (done.length === 0) continue;
    const names = [...new Set(done.flatMap(pathsOf))].map(baseName);
    const shown = joinList(names.slice(0, 2));
    const files = names.length > 2 ? t("steps.moreFiles", { files: shown, count: names.length - 2 })
      : shown || t("steps.someFiles", { count: done.length });
    const diffs = done.flatMap(diffsOf);
    parts.push({
      text: t(`steps.files.${kind}`, { files }),
      ...(diffs.length > 0 ? {
        additions: diffs.reduce((sum, diff) => sum + diff.additions, 0),
        deletions: diffs.reduce((sum, diff) => sum + diff.deletions, 0),
      } : {}),
    });
  }
  const reads = of("read");
  add("steps.reads", new Set(reads.flatMap(pathsOf)).size + reads.filter((tool) => pathsOf(tool).length === 0).length);
  add("steps.searches", of("search").length);
  add("steps.fetches", of("fetch").length);
  // Tenon 的工具写出前两种，其余和别的工具一起计数。
  const named = Map.groupBy(of("other"), labelOf);
  const shown = [...named].filter(([label]) => label).slice(0, 2);
  for (const [label, { length: count }] of shown) parts.push({ text: count > 1 ? t("steps.times", { name: label!, count }) : label! });
  const others = [...of("other").filter((tool) => !shown.some(([label]) => label === labelOf(tool))), ...of("switch_mode")];
  if (others.length === 1) parts.push({ text: t("steps.otherOne", { title: stepDetail(others[0]!) }) });
  if (others.length > 1) parts.push({ text: t("steps.others", { count: others.length }) });

  const failed = steps.filter((step) => step.status === "failed").length;
  if (failed > 0) parts.push({ text: t("steps.failed", { count: failed }) });
  const current = steps.findLast(stepRunning);
  if (parts.length === 0 && !current) {
    const title = steps.length === 1 && stepDetail(steps[0]!);
    parts.push(...(title ? [{ text: t("steps.did.think") }, { text: title }] : [{ text: t("steps.thought") }]));
  }
  const kinds = [...new Set(steps.map(kindOf))].filter((kind) => kind !== "think").slice(0, 3);
  return { parts, icons: kinds.length > 0 ? kinds : ["think"], ...(current ? { current } : {}) };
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

/** 当前这一轮正在做什么，取最后一个还没结束的条目。 */
export function currentActivity(items: readonly SessionItem[], turnId: string, root?: string): string {
  const item = items.findLast((entry) => entry.turnId === turnId && entry.status === "running" && entry.type !== "delegation");
  switch (item?.type) {
    case "tool": return stepText(item, root);
    case "reasoning": return t("steps.doing.think");
    case "agentMessage": return t("steps.replying");
    case "subagent": return t("steps.subagentWorking");
    case "compaction": return t("compaction.running");
    default: return t("steps.working");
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
