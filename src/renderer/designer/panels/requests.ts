// 请求面板的插件进程那一侧。请求从演示对话的内容推出来，对话继续时跟着增加。
import type { Run, ToolItem, Turn } from "@tenonade/protocol";
import {
  SECTIONS, type Harness, type ItemRow, type Kind, type Match, type Note, type RequestRow, type Section, type SectionPage, type SourceRow, type ToPage, type ToProcess,
} from "../../../../../plugins/requests/src/messages";
import { itemsOf, type MockDaemon } from "../../lib/mock/mock-daemon";
import { relativeTo, type Folder } from "./folder";
import type { OpenProcess } from "./host";
import { hashOf } from "./repo";

const POLL_MS = 1500;
const PAGE = 100;
const TEXT = 150_000;
const PARALLEL = 3;

interface Item { kind: Kind; name?: string; text: string }
interface Part { items: Item[]; notes: Note[] }
interface Request { row: RequestRow; parts: Record<Section, Part> }
interface Source { row: SourceRow; requests: Request[]; lines: string[] }

const part = (items: Item[], ...notes: Note[]): Part => items.length ? { items, notes } : { items, notes: ["absent"] };
const json = (value: unknown) => JSON.stringify(value, null, 2);
const rowOf = ({ kind, name, text }: Item): ItemRow => ({ kind, ...(name && { name }), preview: text.slice(0, 320).replace(/\s+/g, " ").trim().slice(0, 160), size: text.length });

const RULES = `你是在用户电脑上工作的编程 Agent。先弄清楚要做什么，再动手。

# 做事

- 改文件之前先读一遍，保持原来的写法和缩进。
- 一次只做一件事。发现别的问题时说出来，不要顺手改掉。
- 删除文件、推送代码、改动线上数据之前先问用户。
- 命令失败时先看完整的输出，不要原样重试。

# 回答

- 先说结论，再说依据。
- 提到文件时写出相对路径和行号，例如 src/app.tsx:12。
- 没有验证过的地方要说明。`;

const TOOLS: [name: string, description: string, parameters: Record<string, string>][] = [
  ["Read", "读取一个文件。文件很长时用 offset 和 limit 分段读。", { file_path: "文件的绝对路径", offset: "从第几行开始", limit: "读多少行" }],
  ["Edit", "把文件里的一段文字换成另一段。原文必须只出现一次。", { file_path: "文件的绝对路径", old_string: "原来的文字", new_string: "换成的文字" }],
  ["Write", "写入一个新文件，已有同名文件时覆盖。", { file_path: "文件的绝对路径", content: "全部内容" }],
  ["Bash", "在项目文件夹里运行一条命令，返回输出和退出码。", { command: "要运行的命令", timeout: "最长等待的毫秒数" }],
  ["Grep", "按正则表达式搜索文件内容。", { pattern: "正则表达式", path: "从哪个文件夹开始找" }],
  ["Task", "交给一个子 agent 单独完成，只返回结论。", { prompt: "要做的事", description: "几个字的说明" }],
  ["mcp__tenon__delegate", "交给另一个 Agent 完成，可以在别的电脑上运行。", { task: "要做的事", runtimeId: "由哪个 Agent 做" }],
];
const tools = TOOLS.map(([name, description, parameters]): Item => ({ kind: "tool", name, text: json({
  name, description, input_schema: { type: "object", properties: Object.fromEntries(Object.entries(parameters).map(([key, text]) => [key, { type: "string", description: text }])), required: [Object.keys(parameters)[0]] },
}) }));

const NAMES: Partial<Record<ToolItem["kind"], string>> = { read: "Read", edit: "Edit", execute: "Bash", search: "Grep" };
/** 读文件的结果用演示项目里的真实内容，对话里只写了行数。 */
function resultOf(item: ToolItem, folder: Folder | undefined): string {
  const [location] = item.locations;
  const path = folder && location && relativeTo(folder.path, location.path);
  const content = item.kind === "read" && path !== undefined ? folder!.work.get(path) : undefined;
  return typeof content === "string" ? content : item.output || item.content.map((entry) => entry.type === "markdown" ? entry.text : entry.type === "diff" ? "已修改 " + entry.path : "").join("\n") || (item.status === "failed" ? "命令失败" : "完成");
}

/** 记录里写的是完整的模型名。 */
const FULL_NAMES: Record<string, string> = { opus: "claude-opus-5-6", sonnet: "claude-sonnet-5-6", haiku: "claude-haiku-5-5" };
const harnessOf = (runtimeId: string) => runtimeId.split("-")[1] as Harness;

/** 每次请求发出的时间，第一次见到时定下，之后不变。 */
const times = new WeakMap<MockDaemon, Map<string, number>>();

/** 从对话记录推出一段段请求。 */
function sourcesOf(daemon: MockDaemon, sessionId: string, folder: Folder | undefined, subagent = false): { sources: Source[]; remoteRuns: number } {
  const { session, log } = daemon.sessions.get(sessionId)!;
  const runs = new Map<string, Run>();
  const turns = new Map<string, Turn>();
  const ended = new Map<string, string>();
  for (const event of log) {
    if (event.type === "RunStarted") runs.set(event.run.id, event.run);
    if (event.type === "TurnStarted") turns.set(event.turn.id, event.turn);
    if (event.type === "TurnEnded") ended.set(event.turnId, event.status);
  }
  const context: Item[] = [
    ...(folder ? [{ kind: "context" as const, name: "environment", text: `工作目录：${folder.path}\n系统：macOS 15.4\n\n项目里的文件：\n${[...folder.work.keys()].filter((path) => !folder.isIgnored(path)).join("\n")}` }] : []),
    // 很长的内容，要分几次读完。
    ...(session.title?.includes("依赖") && folder ? [{ kind: "context" as const, name: "pnpm-lock.yaml", text: String(folder.work.get("pnpm-lock.yaml") ?? "") }] : []),
  ];
  const known = times.get(daemon) ?? new Map<string, number>();
  times.set(daemon, known);
  const first = !known.has(sessionId);
  known.set(sessionId, 0);

  const sources = new Map<string, Source>();
  const drafts: { request: Request; key: string; turnId?: string; before: Item[]; results: Item[] }[] = [];
  let history: Item[] = [...context];
  let current: (typeof drafts)[number] | undefined;
  const close = () => {
    if (current) history = [...history, ...current.request.parts.output.items, ...current.results];
    current = undefined;
  };
  const open = (id: string, turn: Turn, compact = false) => {
    const run = runs.get(turn.runId)!;
    const harness = harnessOf(run.runtimeId);
    const key = `${harness}:${run.nativeSessionId}`;
    if (!sources.has(key)) sources.set(key, { row: { harness, files: [] }, requests: [], lines: [] });
    const source = sources.get(key)!;
    const runtime = daemon.runtimes.find((item) => item.id === run.runtimeId);
    const modelId = turn.config.modelId ?? runtime?.defaultModelId ?? runtime?.models[0]?.id;
    const model = modelId && (FULL_NAMES[modelId] ?? modelId);
    const row: RequestRow = { key: `${sessionId}:${id}`, harness, state: "open", ...(model && { model }), ...(subagent && { subagent }), ...(compact && { compact }) };
    const bare = harness === "agy" || compact;
    const request: Request = { row, parts: {
      params: harness === "claude" ? part([{ kind: "params", text: json({ model, max_tokens: 32_000, stream: true, thinking: { type: "enabled", budget_tokens: 16_000 } }) }]) : part([]),
      system: bare ? part([]) : part([{ kind: "system", text: RULES }, { kind: "system", text: `# 项目说明\n\n${String(folder?.work.get("README.md") ?? "这个文件夹里没有说明。")}` }]),
      tools: bare ? part([]) : part(tools),
      history: { items: history, notes: compact ? ["range"] : harness === "claude" || harness === "codex" ? [] : ["inferred"] },
      output: { items: [], notes: [] }, raw: { items: [], notes: [] },
    } };
    source.requests.push(request);
    drafts.push(current = { request, key: row.key, turnId: turn.id, before: history, results: [] });
  };
  for (const item of itemsOf(log)) {
    const turn = turns.get(("turnId" in item && item.turnId) || "") ?? (item.type === "compaction" ? [...turns.values()].at(-1) : undefined);
    // 新对话的第一次运行稍后才登记。
    const run = turn && runs.get(turn.runId);
    if (!turn || !run || run.peerId) continue;
    if (item.type === "userMessage") {
      close();
      history = [...history, { kind: "user", text: item.text }, ...(item.attachments ?? []).map(({ name }): Item => ({ kind: "image", name, text: "" }))];
    } else if (item.type === "compaction") {
      close();
      open(item.id, turn, true);
      if (item.status === "completed") current!.request.parts.output.items.push({ kind: "assistant", text: item.summary ?? "已整理前面的对话，保留了目标、已完成的改动和待办。" });
      history = [...context, { kind: "context", name: "summary", text: item.summary ?? "已整理前面的对话，保留了目标、已完成的改动和待办。" }];
      current = undefined;
    } else if (item.type === "reasoning" || item.type === "agentMessage" || item.type === "tool") {
      if (current && (item.type === "tool" ? current.results.length >= PARALLEL : current.results.length)) close();
      if (!current) open(item.id, turn);
      const { output } = current!.request.parts;
      if (item.type !== "tool") output.items.push({ kind: item.type === "reasoning" ? "thinking" : "assistant", text: item.text });
      else {
        const name = NAMES[item.kind] ?? item.title;
        output.items.push({ kind: "call", name, text: json(item.rawInput ?? {}) });
        current!.results.push({ kind: "result", name, text: item.status === "pending" || item.status === "running" ? "" : resultOf(item, folder) });
      }
    }
  }
  // 正在等第一段回复。
  const last = [...turns.values()].at(-1);
  if (last && !ended.has(last.id) && !runs.get(last.runId)?.peerId && !drafts.some(({ turnId }) => turnId === last.id)) {
    close();
    open(last.id, last);
  }

  drafts.forEach(({ request: { row, parts }, key, turnId, before }, i) => {
    const seed = parseInt(hashOf(key).slice(0, 6), 16);
    const at = known.get(key) ?? (first ? (session.updatedAt ?? Date.now()) - (drafts.length - i) * 24_000 : Date.now());
    known.set(key, at);
    row.at = at;
    const isLast = drafts[i + 1]?.turnId !== turnId;
    const status = ended.get(turnId!);
    if (isLast && !status) return;
    row.state = isLast && status !== "completed" ? "failed" : "done";
    if (!parts.output.items.length) return void (parts.output.notes = ["noReply"]);
    row.ms = 1_800 + seed % 14_000;
    if (row.harness === "codex") row.approximate = true;
    const sizeOf = (list: Item[]) => Math.round(list.reduce((sum, { text }) => sum + text.length, 0) / 2);
    const total = 12_000 + sizeOf(before);
    const cached = i && !row.compact ? Math.min(total, 12_000 + sizeOf(drafts[i - 1]!.before)) : 0;
    // Grok 只记整轮合计，写在最后一次请求上。
    if (row.harness === "grok" && !isLast) return;
    const calls = drafts.filter((draft) => draft.turnId === turnId).length;
    if (row.harness === "grok") {
      parts.output.notes.push("turnTotal");
      if (calls > 1) row.calls = calls;
    }
    if (row.harness === "codex" && parts.output.items.some(({ kind }) => kind === "thinking")) parts.output.notes.push("encrypted");
    if (row.harness === "agy") return;
    Object.assign(row, {
      input: row.harness === "claude" ? 4 + seed % 20 : total - cached, cacheRead: cached, output: 40 + sizeOf(parts.output.items) + seed % 300,
      ...(row.harness === "claude" && { cacheWrite: total - cached }),
    });
  });

  for (const [key, source] of sources) {
    for (const { row, parts } of source.requests) {
      const lines = [
        JSON.stringify({ type: "request", id: row.key, model: row.model, messages: parts.history.items.length }),
        ...parts.output.items.map(({ kind, name, text }) => JSON.stringify({ type: kind === "call" ? "tool_use" : "assistant", ...(name && { name }), content: text })),
      ];
      parts.raw.items = lines.map((text) => ({ kind: "raw", name: JSON.parse(text).type as string, text }));
      source.lines.push(...lines);
    }
    // Agent 进程退出时最后一行没有写完。
    const broken = session.title?.includes("进程退出");
    if (broken) source.lines.push(`{"type":"assistant","content":"测试配置里`);
    source.row.files = [{ name: `${key.split(":")[1]}.jsonl`, size: source.lines.reduce((sum, line) => sum + line.length + 1, 0), lines: source.lines.length, bad: broken ? 1 : 0 }];
    if (session.title?.includes("认不出")) source.requests = [];
    // 临时对话的记录已经被 Agent 自己清理掉。
    if (session.projectId?.startsWith("p-scratch")) Object.assign(source, { requests: [], lines: [], row: { ...source.row, files: [] } });
  }
  // 子 agent 和交给本机其他 Agent 的任务。
  const delegated = itemsOf(log).flatMap((item) => item.type === "delegation" ? [item.delegation.childSessionId] : []);
  const children = [...daemon.sessions.values()].filter((child) => child.session.parentSessionId === sessionId || delegated.includes(child.session.id))
    .map((child) => sourcesOf(daemon, child.session.id, folder, true));
  return {
    sources: [...sources.values(), ...children.flatMap((child) => child.sources)],
    remoteRuns: [...runs.values()].filter(({ peerId }) => peerId).length,
  };
}

const pageOf = (name: Section, { items, notes }: Part, start: number): SectionPage => {
  const from = Math.max(0, start);
  return { name, notes, total: items.length, from, items: items.slice(from, from + PAGE).map(rowOf) };
};

export const openRequests: OpenProcess = ({ daemon, context, folder }, push) => {
  const post = (message: ToPage) => push({ ...message });
  if (!folder) {
    void post({ type: "remote" });
    return { receive() {} };
  }
  const sessionId = context.sessionId!;
  let limit = PAGE;
  let sent = "";
  let sources: Source[] = [];
  let failOnce = daemon.sessions.get(sessionId)!.session.title?.includes("进程退出");

  const list = () => {
    // 状态页用标题演示一直读不完和认不出的记录。
    const title = daemon.sessions.get(sessionId)?.session.title;
    if (!daemon.sessions.has(sessionId) || title?.includes("记录读取中")) return;
    const result = sourcesOf(daemon, sessionId, folder);
    sources = result.sources;
    const rows = sources.flatMap(({ requests }) => requests.map(({ row }) => row)).toSorted((a, b) => a.at! - b.at!);
    const message: ToPage = { type: "list", rows: rows.slice(-limit), total: rows.length, sources: sources.map(({ row }) => row), remoteRuns: result.remoteRuns };
    const text = JSON.stringify(message);
    if (text !== sent) void post(message);
    sent = text;
  };
  void post({ type: "reading" });
  const first = setTimeout(list, 400);
  const timer = setInterval(list, POLL_MS);

  const answer = (message: Exclude<ToProcess, { type: "list" }>): ToPage => {
    const { id } = message;
    const slice = (text: string, from: number): ToPage => ({ type: "text", id, text: text.slice(from, from + TEXT), total: text.length });
    if (message.type === "lines") {
      const { lines } = sources[message.source]!;
      return { type: "lines", id, from: message.from, total: lines.length, items: lines.slice(message.from, message.from + PAGE).map((text) => rowOf({ kind: "raw", name: /"type":"(\w+)"/.exec(text)?.[1], text })) };
    }
    if (message.type === "line") return slice(sources[message.source]!.lines[message.line]!, message.from);
    const { row, parts } = sources.flatMap(({ requests }) => requests).find((request) => request.row.key === message.key)!;
    switch (message.type) {
      // 历史从最近的看起，其他段从头看起。
      case "detail": return { type: "detail", id, row, sections: SECTIONS.map((name) => pageOf(name, parts[name], name === "history" ? parts[name].items.length - PAGE : 0)) };
      case "items": return { type: "items", id, page: pageOf(message.section, parts[message.section], message.from) };
      case "text": return slice(parts[message.section].items[message.index]!.text, message.from);
      case "search": {
        const query = message.query.toLowerCase();
        const matches = SECTIONS.filter((section) => section !== "raw").flatMap((section) => parts[section].items.flatMap((item, index): Match[] => {
          const at = item.text.toLowerCase().indexOf(query);
          if (at < 0 && !item.name?.toLowerCase().includes(query)) return [];
          const start = Math.max(0, at - 40);
          return [{ section, index, item: rowOf(item), snippet: item.text.slice(start, Math.max(at, 0) + query.length + 100).replace(/\s+/g, " ") }];
        }));
        return { type: "found", id, matches: matches.slice(0, 200), more: matches.length > 200 };
      }
    }
  };

  return {
    receive(payload) {
      const message = payload as unknown as ToProcess;
      if (message.type === "list") {
        limit = message.limit;
        return list();
      }
      if (message.type === "detail" && failOnce) {
        failOnce = false;
        return void post({ type: "failed", id: message.id });
      }
      void post(answer(message));
    },
    close() {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
};
