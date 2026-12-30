// 工具条目展开后的内容：命令和输出合成一段，改动、图片和引用各一段。
import type { DiffContent, RefContent, ToolItem } from "@tenonade/protocol";
import { unwrapShell } from "./shell";
import { intlLocale, t } from "../i18n";
import { displayName, joined, object, string, strings, tenonTool, tenonToolName, toolInput, toolList, type ToolChat, type ToolRow } from "./tenon-tools";

export type ToolSection =
  | { type: "body"; text: string; label?: string }
  | { type: "list"; rows: ToolRow[] }
  | { type: "memory"; id: string; text: string; projectId?: string }
  /** 命令去掉了 shell 外壳，退出码只在不为 0 时给出。没有命令的工具只有输出。 */
  | { type: "run"; command?: string; cwd?: string; output: string; exitCode?: number }
  | { type: "diff"; diff: DiffContent }
  | { type: "image"; name: string; itemId: string; contentIndex?: number }
  | { type: "link"; link: RefContent };

export interface DiffLine {
  mark: "+" | "-" | "@";
  /** 新文件（删除行为旧文件）里的行号。 */
  number?: number;
  text: string;
}

const linesOf = (text: string) => (text ? text.replace(/\n$/, "").split("\n") : []);

/** 协议的 hunk 只含改动行，不含上下文；没有 hunk 时把新旧全文各当成一段。 */
export function diffLines(diff: DiffContent): DiffLine[] {
  const hunks = diff.hunks.length > 0 ? diff.hunks
    : [{ oldStart: 1, newStart: 1, oldText: diff.oldText ?? "", newText: diff.newText ?? "" }];
  return hunks.flatMap(({ oldStart, newStart, oldText, newText }, at): DiffLine[] => [
    ...(at > 0 ? [{ mark: "@" as const, text: `@@ -${oldStart} +${newStart} @@` }] : []),
    ...linesOf(oldText).map((text, i) => ({ mark: "-" as const, number: oldStart + i, text })),
    ...linesOf(newText).map((text, i) => ({ mark: "+" as const, number: newStart + i, text })),
  ]);
}

export const diffText = (diff: DiffContent) =>
  diffLines(diff).map((line) => (line.mark === "@" ? line.text : line.mark + line.text)).join("\n");

interface ToolView {
  detail?: string;
  chat?: ToolChat;
  jump?: boolean;
  /** undefined 沿用原文，空数组表示只有标题。 */
  sections?: ToolSection[];
}

function decode(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return object(value) && value.type === "PluginToolResult" && typeof value.text === "string" ? JSON.parse(value.text) : value;
  } catch {
    return undefined;
  }
}

function body(text: unknown, label?: string): ToolSection[] {
  const content = strings(text) ? text.join("\n") : string(text);
  return content ? [{ type: "body", text: content, label }] : [];
}

/** 每件一行：标题、要求和要用户决定的事。 */
function taskLines(tasks: unknown): string[] | undefined {
  if (!Array.isArray(tasks) || !tasks.length) return;
  return tasks.filter(object).map(({ title, request, decision }) =>
    "- " + [string(title), string(request), string(decision) && `${t("result.decision")}: ${string(decision)}`].filter(Boolean).join(" · "));
}

function present(item: ToolItem, name: string): ToolView {
  const input = toolInput(item.rawInput);
  const { op } = input;
  const clipped = item.outputTruncated;
  const raw = item.content.find(c => c.type === "markdown")?.text || item.output;
  const done = item.status === "completed";
  const result = !clipped && raw && (done || item.status === "failed") ? decode(raw) : undefined;
  const data = object(result) ? result : {};
  const fallback = clipped ? { sections: [] } : {};
  if (item.status === "failed") {
    const send = name === "send_message" || (name === "session_reference" && input.text !== undefined);
    const message = string(data.message);
    return { detail: t(send ? "toolResult.unsent" : "toolResult.failed"), ...(message ? { sections: body(displayName(message)) } : fallback) };
  }
  const chat = { sessionId: string(input.sessionId), delegationId: string(input.delegationId) };
  const query = displayName(name === "memory_search" ? input.keyword : input.query);
  const term = query ? t("toolResult.search", { term: query }) : undefined;
  const submitted = done && (clipped || !raw || data.type === "Ok");
  const sent = submitted || (done && data.type === "Turn");
  const summary: ToolView = { ...fallback };
  switch (name) {
    case "memory_item": {
      const id = string(input.id);
      if (!id) return fallback;
      summary.detail = id;
      const write = op === "create" || op === "update";
      if (op === "delete" && data.op === "delete") return { detail: id, sections: [] };
      if (op !== "read" && !write) break;
      if (write && raw && !clipped && data.op !== "create" && data.op !== "update") break;
      // 写入和更新回看当时提交的正文，不受后续覆盖、删除影响。
      const text = string(write ? input.content : data.content);
      if (!done || text === undefined) break;
      const projectId = displayName(input.projectId);
      return text ? { detail: id, sections: [{ type: "memory", id, text, ...(projectId && { projectId }) }] }
        : { detail: joined(id, t("toolResult.empty")), sections: [] };
    }
    case "send_message":
    case "session_reference":
    case "read_session":
    case "read_history": {
      summary.chat = chat;
      if (name === "send_message" || (name === "session_reference" && input.text !== undefined)) {
        if (sent && string(input.text)) summary.sections = body(input.text);
        break;
      }
      if (name === "read_history") summary.chat = { sessionId: string(data.sessionId) ?? chat.sessionId, source: "current" };
      if (name === "read_session" && !chat.sessionId && !chat.delegationId) summary.chat = { source: "main" };
      summary.detail = term;
      const page = data.items ?? data.messages;
      if (done && ((Array.isArray(page) && page.every(object)) || clipped || !raw)) {
        summary.jump = true;
        summary.sections = [];
        if (Array.isArray(page) && !page.length) summary.detail = joined(term, t(term ? "toolResult.none" : "toolResult.empty"));
      }
      break;
    }
    case "submit_result":
    case "submit_topic": {
      const taskResult = name === "submit_result";
      if (taskResult) {
        if (input.outcome !== "done" && input.outcome !== "partial" && input.outcome !== "blocked") break;
        summary.detail = t(input.outcome === "done" ? "delegation.completed" : `result.${input.outcome}`);
      }
      const conclusion = taskResult ? input.summary : input.conclusion;
      if (submitted && string(conclusion)) summary.sections = [
        ...body(conclusion),
        ...body(strings(input.evidence) && input.evidence.length ? input.evidence : input.noEvidenceReason, t("toolResult.evidence")),
        ...body(input.openIssues, t("result.openIssues")),
        ...body(taskLines(input.tasks), t("result.tasks")),
        ...body(input.decision, t("result.decision")),
        ...body(input.files, t("composer.mentionFiles")),
      ];
      break;
    }
    case "task":
      if (op === "list") break;
      if (op === "add") {
        const titles = Array.isArray(input.tasks) ? input.tasks.filter(object).map((task) => displayName(task.title) || displayName(task.request)) : [];
        summary.detail = titles.filter(Boolean).join(t("domo.sep")) || undefined;
        if (done) summary.sections = body(taskLines(input.tasks));
        return summary;
      }
      // upsert 是旧版本的操作，历史记录里还有。
      if (op !== "update" && op !== "close" && op !== "cancel" && op !== "upsert") return fallback;
      summary.detail = displayName(data.title) || displayName(input.title) || displayName(input.request);
      if (done && (clipped || !raw || string(data.title))) summary.sections = [
        ...body(data.request ?? input.request), ...body(data.decision ?? input.decision, t("result.decision")),
      ];
      return summary;
    case "cancel":
      summary.chat = chat;
      if (submitted) summary.sections = [];
      break;
    case "approve":
    case "escalate":
      summary.detail = displayName(input.reason);
      if (submitted) summary.sections = [];
      break;
    case "propose_topics":
    case "ask_questions":
      if (submitted) summary.sections = [];
      break;
    case "delegate":
      summary.detail = displayName(input.task);
      if (data.type === "Delegation") summary.sections = [];
      break;
    case "memory_search": summary.detail = term; break;
  }
  const list = toolList(name, result);
  if (!list) return summary;
  const { rows, available } = list;
  const count = !rows.length ? t(term ? "toolResult.none" : "toolResult.empty")
    : available === undefined ? t("toolResult.count", { count: rows.length }) : t("toolResult.available", { count: available });
  return { detail: joined(term, count), sections: rows.length ? [{ type: "list", rows }] : [] };
}

// 仅在过程行展开、要显示单步时解析。标题、正文和再次展开共用同一份结果。
const views = new WeakMap<ToolItem, { locale: string; view: ToolView }>();

export function tenonView(item: ToolItem): ToolView | undefined {
  const cached = views.get(item);
  if (cached && cached.locale === intlLocale()) return cached.view;
  const name = tenonToolName(item.title);
  if (!name || !tenonTool(item)) return;
  const locale = intlLocale();
  const view = present(item, name);
  views.set(item, { locale, view });
  return view;
}

export function toolSections(item: ToolItem, images = false): ToolSection[] {
  const view = tenonView(item);
  if (view?.sections) return view.sections;
  if (item.outputTruncated && tenonToolName(item.title)) return [];
  const sections: ToolSection[] = [];
  function preview(text: string) {
    if (!item.outputTruncated) return text;
    const chars = Array.from(text);
    return chars.length === 1024 ? chars.slice(0, 512).join("") + "\n…\n" + chars.slice(512).join("") : text;
  }
  const { command, cwd, exitCode } = item;
  if (item.kind === "execute") {
    // 命令之外的说明（例如被拒绝的原因）接在输出后面。
    const output = [item.output ?? "", ...item.content.map((content) => (content.type === "markdown" ? content.text : ""))]
      .filter(Boolean).map((text) => preview(text).replace(/\n$/, "")).join("\n\n");
    if (command || output || exitCode) {
      sections.push({ type: "run", ...(command && { command: unwrapShell(command) }), ...(command && cwd && { cwd }), output, ...(exitCode && { exitCode }) });
    }
  }
  for (const [index, content] of item.content.entries()) {
    if (content.type === "markdown") {
      if (item.kind !== "execute" && content.text) sections.push({ type: "run", output: preview(content.text) });
    } else if (content.type === "diff") sections.push({ type: "diff", diff: content });
    else if (content.uri.startsWith("tenon-image:")) {
      if (images && item.status === "completed") sections.push({ type: "image", itemId: item.id, name: content.title, contentIndex: index });
    } else sections.push({ type: "link", link: content });
  }
  if (!sections.length && item.output && tenonToolName(item.title)) sections.push({ type: "run", output: item.output });
  const path = item.locations[0]?.path;
  if (images && item.kind === "read" && item.status === "completed" && item.locations.length === 1 &&
      path && (item.title === "image_view" || /\.(?:png|gif|webp|jpe?g)$/i.test(path)) && !sections.some(s => s.type === "image")) {
    sections.unshift({ type: "image", name: path.split("/").at(-1)!, itemId: item.id });
  }
  return sections;
}
