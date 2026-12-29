// Tenon 自己的工具在界面上的说法。各 Agent 给工具起的名字不同，用户自己装的 MCP 工具不在这里，照原名显示。
import type { ToolItem } from "@tenonade/protocol";
import { hasMessage, t } from "../i18n";
import { projectNote } from "./remote-projects";

/** Claude 是 mcp__tenon__delegate，Grok 是 tenon__delegate，Codex 是 tenon / delegate。 */
const NAME = /^(?:mcp__tenon__|tenon__|tenon \/ )([a-z_]+)$/;

export const tenonToolName = (title: string) => NAME.exec(title)?.[1];

/** Tenon 工具的说法，其他工具返回 undefined。同一个工具能做几件事时按 op 区分。 */
export function tenonTool({ title, rawInput }: Pick<ToolItem, "title" | "rawInput">): string | undefined {
  const name = tenonToolName(title);
  if (!name) return;
  const { op, text } = toolInput(rawInput);
  if (name === "session_reference" && typeof text === "string") return t("toolResult.reply");
  const key = [`tenonTool.${name}.${string(op)}`, `tenonTool.${name}`].find(hasMessage);
  return key && t(key);
}

export interface ToolChat {
  sessionId?: string;
  delegationId?: string;
  parentSessionId?: string;
  source?: "current" | "main";
}

export interface ToolRow {
  title?: string;
  text?: string;
  chat?: ToolChat;
  peerId?: string;
  harness?: string;
}

export const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export const string = (value: unknown) => typeof value === "string" ? value : undefined;

/** 标题和错误里偶尔直接带有内部编号。记忆的条目名和用户正文另外处理。 */
export const displayName = (value: unknown) => string(value)?.replace(/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/gi, "").trim();

export const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");

export function toolInput(input: ToolItem["rawInput"]): Record<string, unknown> {
  return object(input) ? input : {};
}

/** 任意一行形状不符就保留整份原文，不能少算或悄悄丢掉条目。 */
function rowsOf(value: unknown, read: (entry: Record<string, unknown>) => ToolRow | undefined) {
  if (!Array.isArray(value)) return;
  const rows: ToolRow[] = [];
  for (const entry of value) {
    const row = object(entry) && read(entry);
    if (!row) return;
    rows.push(row);
  }
  return rows;
}

function quotaUsage(quota: unknown) {
  if (!object(quota) || !Array.isArray(quota.windows)) return [];
  const windows = quota.windows.flatMap(w => {
    if (!object(w)) return [];
    const amount = typeof w.usedRatio === "number" ? t("quota.used", { percent: Math.round(w.usedRatio * 100) })
      : typeof w.remaining === "number" ? t("quota.remaining", { amount: `${w.remaining} ${string(w.unit) ?? ""}`.trim() }) : undefined;
    const label = displayName(w.label)?.replace(/\s*·\s*/g, " ") ?? "";
    const minutes = w.durationMinutes;
    const pool = label.replace(minutes === 300 ? /-?\b5\s*h(?:ours?)?\b/i : /-?\bweekly\b/i, "").trim();
    return amount ? [{ minutes, label, pool, amount }] : [];
  });
  return windows.map(({ minutes, label, pool, amount }) => {
    const period = minutes === 300 ? t("usage.window5h") : minutes === 10080 ? t("usage.windowWeek") : undefined;
    if (!period) return [label, amount].filter(Boolean).join(" ");
    // 同一时长有多个模型池时保留池名，去掉时长后重名的保留原标签。
    const others = windows.filter(w => w.minutes === minutes && w.label !== label);
    const name = others.some(w => w.pool === pool) ? label : others.length ? pool : "";
    return [name, period, amount].filter(Boolean).join(" ");
  });
}

function runtimeRows(data: Record<string, unknown>) {
  const remote = data.targets !== undefined;
  let available = 0;
  const rows = rowsOf(remote ? data.targets : data.runtimes, entry => {
    const runtime = remote ? entry.runtime : entry;
    if (!object(runtime)) return;
    const harness = displayName(runtime.harness);
    if (!harness) return;
    const status = runtime.discoveryStatus ?? "ready";
    const key = `discovery.${string(status)}`;
    if (!hasMessage(key)) return;
    const peerId = string(entry.peerId);
    const peer = peerId && Array.isArray(data.peers) ? data.peers.find(p => object(p) && p.peerId === peerId) : undefined;
    const computer = displayName(peer?.name);
    const usage = quotaUsage(runtime.quota);
    const readOnly = remote && entry.access === "read-only";
    if (status === "ready" && !readOnly) available++;
    return {
      harness, peerId: computer ? undefined : peerId,
      text: joined(computer, readOnly ? t("peer.access.read-only") : undefined, status !== "ready" ? t(key) : undefined, ...usage),
    };
  });
  const partners = rowsOf(data.partners ?? [], entry => {
    const title = displayName(entry.name);
    if (title) return { title, text: t("toolResult.partner") };
  });
  if (rows && partners) return { rows: [...rows, ...partners], available };
}

export const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === "string");

export function toolList(name: string, result: unknown): { rows: ToolRow[]; available?: number } | undefined {
  const data = object(result) ? result : {};
  let rows: ToolRow[] | undefined;
  switch (name) {
    case "memory_list":
    case "memory_search":
      rows = rowsOf(result, entry => {
        const title = string(entry.id);
        const text = name === "memory_list" ? string(entry.content) : strings(entry.lines) ? entry.lines.join("\n") : undefined;
        if (title && text !== undefined) return { title, text };
      });
      break;
    case "list_projects":
      rows = rowsOf(result, entry => {
        const title = displayName(entry.name);
        const { unavailable } = entry;
        if (!title || (unavailable !== undefined && unavailable !== "offline" && unavailable !== "removed" &&
          unavailable !== "revoked" && unavailable !== "unsupported")) return;
        const status = unavailable && projectNote({ id: string(entry.id) ?? "", name: title, unavailable });
        return { title, text: joined(displayName(entry.computer), status) };
      });
      break;
    case "list_sessions":
      rows = rowsOf(data.sessions, entry => {
        const sessionId = string(entry.id);
        if (!sessionId || (entry.title !== undefined && typeof entry.title !== "string")) return;
        const text = entry.archived ? t("archived.title") : entry.readOnly || data.readOnly ? t("peer.access.read-only")
          : entry.background ? t("chatLink.background") : undefined;
        return { title: displayName(entry.title), text, chat: { sessionId } };
      });
      break;
    case "task":
      rows = rowsOf(data.tasks ?? data.versions, entry => {
        const title = displayName(entry.title);
        if (!title || (entry.closed !== undefined && typeof entry.closed !== "boolean")) return;
        return { title, text: t(entry.closed ? "domo.finished" : "toolResult.open") };
      });
      break;
    case "get_delegation_tree":
      rows = rowsOf(data.delegations, entry => {
        const key = `delegation.${string(entry.state)}`;
        const delegationId = string(entry.id);
        if (!delegationId || !hasMessage(key)) return;
        return { text: t(key), chat: { delegationId, parentSessionId: string(entry.parentSessionId), sessionId: string(entry.childSessionId) } };
      });
      break;
    case "list_runtimes": return runtimeRows(data);
  }
  if (rows) return { rows };
}
