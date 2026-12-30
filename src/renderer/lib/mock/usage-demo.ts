// 用量和整理对话的演示任务：五种 Agent 报告的数据各不相同，另有一个上下文快满的总管。
import type { ContextSection, SessionItem, UsageRequest, UsageUpdated } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

const MINUTE = 60_000;

interface DemoTurn {
  text: string;
  reply: string;
  /** 开始于多久之前，持续多久，中间有多久在运行命令。 */
  ago: number;
  duration: number;
  tool: number;
  /** 这一轮的请求，时间按先后均匀排开。 */
  requests: Omit<UsageRequest, "at">[];
  report?: Partial<UsageUpdated>;
}

function playTurn(d: MockDaemon, sessionId: string, turn: DemoTurn): void {
  const startedAt = Date.now() - turn.ago;
  const endedAt = startedAt + turn.duration;
  const turnId = d.id("turn");
  const runId = d.sessions.get(sessionId)!.run!.id;
  const add = (item: SessionItem) => d.append(sessionId, { type: "ItemAdded", item });
  d.append(sessionId, { type: "TurnStarted", turn: { type: "Turn", id: turnId, runId, text: turn.text, config: {}, status: "running", startedAt } });
  add({ type: "userMessage", id: d.id("u"), turnId, status: "completed", text: turn.text, startedAt });
  add({
    type: "tool", id: d.id("tool"), turnId, status: "completed", kind: "execute", title: "运行测试", rawInput: { command: "pnpm test" },
    locations: [], content: [], command: "pnpm test", output: "Tests  31 passed\n", exitCode: 0, startedAt: startedAt + 2_000, endedAt: startedAt + 2_000 + turn.tool,
  });
  let inputTokens = 0;
  let outputTokens = 0;
  turn.requests.forEach((request, index) => {
    const at = Math.round(startedAt + turn.duration * (index + 1) / turn.requests.length);
    inputTokens += request.inputTokens + (request.cacheReadTokens ?? 0) + (request.cacheWriteTokens ?? 0);
    outputTokens += request.outputTokens ?? 0;
    d.append(sessionId, { type: "UsageUpdated", runId, inputTokens, outputTokens, lastRequestAt: at, request: { at, ...request }, ...turn.report });
  });
  add({ type: "agentMessage", id: d.id("msg"), turnId, status: "completed", text: turn.reply, startedAt: endedAt - 3_000, endedAt });
  d.append(sessionId, { type: "TurnEnded", turnId, status: "completed", endedAt });
}

/** 缓存逐次变长的几次请求。 */
const growing = (count: number, from: number, step: number, extra: Partial<UsageRequest> = {}): Omit<UsageRequest, "at">[] =>
  Array.from({ length: count }, (_, index) => ({
    inputTokens: 900 + index * 370 % 1_400, cacheReadTokens: from + index * step, outputTokens: 420 + index * 310 % 1_300, ...extra,
  }));

export function seedUsage(d: MockDaemon): void {
  const task = (runtimeId: string, title: string) => {
    const { id } = d.createSession("p-tenon", runtimeId, { title });
    d.startRun(id);
    return id;
  };
  const first = { text: "给导出功能补测试", reply: "补了 6 个用例，全部通过。", ago: 40 * MINUTE, duration: 95_000, tool: 31_000 };
  const second = { text: "再补一个断网重试的用例", reply: "加好了，断网 3 次后会停下并提示。", ago: 6 * MINUTE, duration: 48_000, tool: 12_000 };

  // Claude：占用分类、费用、缓存时长都有，子 Agent 不报告输出。
  const claude = task("rt-claude", "补导出功能的测试（Claude 用量）");
  playTurn(d, claude, { ...first, requests: [
    { model: "claude-opus-5-6", inputTokens: 12, cacheWriteTokens: 18_400, cacheReadTokens: 0, outputTokens: 640 },
    ...growing(5, 18_400, 6_200, { model: "claude-opus-5-6", inputTokens: 14, cacheWriteTokens: 6_200 }),
    { model: "claude-haiku-5-5", inputTokens: 5_200, cacheReadTokens: 2_100, cacheWriteTokens: 0, subagent: true },
  ] });
  playTurn(d, claude, { ...second, requests: growing(4, 52_000, 5_100, { model: "claude-opus-5-6", inputTokens: 14, cacheWriteTokens: 5_100, durationMs: 8_000, firstTokenMs: 500 }), report: {
    contextUsedTokens: 73_600, contextLimitTokens: 200_000, contextReserveTokens: 12_000, contextAutoCompactTokens: 180_000, costUsd: 1.284, cacheTtlSeconds: 3_600, context: [
      { name: "System prompt", tokens: 3_100 }, { name: "System tools", tokens: 14_800 }, { name: "MCP tools", tokens: 2_400 },
      { name: "Memory files", tokens: 4_900 }, { name: "Messages", tokens: 48_400 },
    ],
  } });

  // Codex：没有费用和缓存时长。
  const codex = task("rt-codex", "补导出功能的测试（Codex 用量）");
  const codexReport = { contextUsedTokens: 61_000, contextLimitTokens: 272_000 };
  playTurn(d, codex, { ...first, requests: growing(6, 14_000, 7_000, { model: "gpt-6.3-astra", durationMs: 10_500, firstTokenMs: 2400 }), report: codexReport });
  playTurn(d, codex, { ...second, requests: growing(6, 49_000, 4_000, { model: "gpt-6.3-astra", durationMs: 8000, firstTokenMs: 1600 }), report: codexReport });

  // Pi：有费用，没有占用分类。
  const pi = task("rt-pi", "补导出功能的测试（Pi 用量）");
  playTurn(d, pi, { ...second, requests: growing(4, 9_000, 3_000, { model: "claude-sonnet-5-6", cacheWriteTokens: 1_200 }), report: {
    contextUsedTokens: 21_500, contextLimitTokens: 200_000, costUsd: 0.083,
  } });

  // agy：不报告模型名。
  const agy = task("rt-agy", "补导出功能的测试（agy 用量）");
  playTurn(d, agy, { ...second, requests: growing(3, 11_000, 4_000), report: { contextUsedTokens: 26_000, contextLimitTokens: 1_000_000 } });

  // Grok：不报告占用，每轮只有合计。
  const grok = task("rt-grok", "补导出功能的测试（Grok 用量）");
  playTurn(d, grok, { ...first, requests: [{ model: "grok-5", inputTokens: 21_000, cacheReadTokens: 88_000, outputTokens: 3_900, calls: 7 }] });
  playTurn(d, grok, { ...second, requests: [{ model: "grok-5", inputTokens: 9_400, cacheReadTokens: 61_000, outputTokens: 1_700, calls: 4 }] });

  // 总管：自动整理失败过一次，手动整理成功过一次，现在又快满了。
  const agent = d.createAgent("rt-claude", ["p-tenon"], {
    title: "Domo：跟进导出功能", plugins: [{ pluginId: "super-agent", projectIds: ["p-tenon"] }, { pluginId: "memory" }],
  }).id;
  d.startRun(agent);
  playTurn(d, agent, { ...first, text: "盯着导出功能，周五前别发布", reply: "好的，周五前不发布。测试已经派出去了。",
    requests: growing(3, 120_000, 9_000, { model: "claude-opus-5-6" }) });
  d.append(agent, { type: "ItemAdded", item: {
    type: "contextRefresh", id: d.id("refresh"), status: "failed", trigger: "auto", sections: [], estimatedTokens: 0, reason: "Runtime start failed",
  } });
  d.refreshContext(agent);
  playTurn(d, agent, { ...second, text: "现在进展到哪了？", reply: "测试补完了，等你确认后合并。周五前不发布。",
    requests: growing(4, 140_000, 6_000, { model: "claude-opus-5-6" }),
    report: { contextUsedTokens: 164_000, contextLimitTokens: 200_000, costUsd: 3.42, cacheTtlSeconds: 300 } });
}

/** 整理时带过去的内容。 */
export const carried: ContextSection[] = [
  { kind: "plugin", pluginId: "memory", count: 2, omitted: 0, estimatedTokens: 46, text: "- release: 只在周五发布。\n- export: 导出用流式写文件，不要一次读进内存。" },
  { kind: "plugin", pluginId: "super-agent", count: 0, omitted: 0, estimatedTokens: 0, text: "", error: "Plugin did not provide its content" },
  { kind: "userMessages", count: 3, omitted: 12, estimatedTokens: 1_840, text: "- 先把导出功能的测试补齐。\n- 断网时要能重试。\n- 大文件也要试一下。" },
  { kind: "recentMessages", count: 2, omitted: 0, estimatedTokens: 62, text: "- User: 盯着导出功能，周五前别发布\n- You: 好的，周五前不发布。测试已经派出去了。" },
];

/** 普通对话交接时带过去的内容。 */
export const handedOff: ContextSection[] = [
  { kind: "compaction", count: 1, omitted: 0, estimatedTokens: 420, text: "发布前要核对测试、构建和截图。测试由 Codex 单独跑，构建只看 macOS。" },
  { kind: "tools", count: 3, omitted: 2, estimatedTokens: 96, text: "Task dl-check (running): 跑一遍全部测试，列出失败的用例。\nCommand (completed): pnpm build\nChanged: docs/release-checklist.md" },
  { kind: "userMessages", count: 2, omitted: 0, estimatedTokens: 38, text: "User: 整理发布检查表，先核对测试，再核对构建。\nUser: 截图也要列进去。" },
  { kind: "recentMessages", count: 2, omitted: 6, estimatedTokens: 1_260, text: "User: 测试交给别人跑，你接着看构建。\nAssistant: 测试已经派出去了。构建通过，剩下截图没核对。" },
];

export const totalTokens = (sections: readonly ContextSection[]) => sections.reduce((sum, section) => sum + section.estimatedTokens, 0);
