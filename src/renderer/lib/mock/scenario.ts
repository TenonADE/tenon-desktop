// 模拟模式的演示数据：直接装入 protocol 的 fixtures/events 样例，另有几个按脚本播放的会话，
// 以及收到消息后播放的一轮回复。
import type {
  Device,
  Project,
  QuestionOption,
  Runtime,
  RuntimeCapabilities,
  Session,
  ToolItem,
  ToolKind,
} from "@tenonade/protocol";
import { fixture } from "./fixtures";
import { MockDaemon, type Reply } from "./mock-daemon";

const device: Device = { type: "Device", id: "dev-local", name: "本机（模拟）" };

const projects: Project[] = [
  { type: "Project", id: "p-tenon", deviceId: device.id, name: "tenon", path: "~/Developer/tenon" },
  { type: "Project", id: "p-site", deviceId: device.id, name: "website", path: "~/Developer/website" },
];

const capabilities: RuntimeCapabilities = {
  resume: true,
  steer: true,
  sessionMcp: true,
  disableBuiltinTools: true,
  nativeRemoteExec: false,
  permissionRequest: true,
  subSessions: false,
  usageReport: true,
  reasoning: true,
  plan: true,
  planMode: true,
  subagents: true,
  fork: false,
  contextCompaction: true,
  imageInput: false,
  permissionModes: ["approval-required", "auto-accept-edits", "full-access"],
};

const runtimes: Runtime[] = [
  { type: "Runtime", id: "rt-claude", deviceId: device.id, harness: "claude", accountId: "personal", models: [], capabilities },
  { type: "Runtime", id: "rt-codex", deviceId: device.id, harness: "codex", accountId: "personal", models: [], capabilities },
];

type Step =
  | { say: string }
  | { tool: ToolKind; title: string; path?: string; command?: string; output: string; ms?: number; fail?: boolean; approval?: string }
  | { ask: string; options?: QuestionOption[] };

interface PlayOptions {
  /** 为 true 时不等待，直接写完；遇到审批或提问后转为实时播放。 */
  instant?: boolean;
  signal?: AbortSignal;
  end?: { status: "completed" | "failed" | "cancelled"; reason?: string };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function play(d: MockDaemon, sessionId: string, turnId: string, steps: Step[], options: PlayOptions = {}) {
  let instant = options.instant ?? false;
  const aborted = () => options.signal?.aborted ?? false;

  const say = async (text: string) => {
    const id = d.id("msg");
    if (instant) {
      d.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id, turnId, status: "completed", text } });
      return;
    }
    d.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id, turnId, status: "running", text: "" } });
    let offset = 0;
    while (offset < text.length) {
      if (aborted()) return;
      // 偶尔整段涌入，覆盖平滑输出的快档。
      const burst = Math.random() < 0.08;
      const size = burst ? 60 + Math.floor(Math.random() * 60) : 2 + Math.floor(Math.random() * 6);
      d.append(sessionId, { type: "ItemDelta", itemId: id, field: "text", delta: text.slice(offset, offset + size) });
      offset += size;
      await sleep(25 + Math.random() * 30);
    }
    d.append(sessionId, { type: "ItemUpdated", item: { type: "agentMessage", id, turnId, status: "completed", text } });
  };

  for (const step of steps) {
    if (aborted()) return;
    if ("say" in step) {
      await say(step.say);
      continue;
    }
    if ("ask" in step) {
      const toolId = d.id("tool");
      const tool: Omit<ToolItem, "status"> = {
        type: "tool",
        id: toolId,
        turnId,
        kind: "other",
        title: "向你确认",
        rawInput: null,
        locations: [],
        content: [],
      };
      d.append(sessionId, { type: "ItemAdded", item: { ...tool, status: "running" } });
      const reply = await d.request(sessionId, {
        type: "question",
        id: d.id("q"),
        turnId,
        parentItemId: toolId,
        status: "pending",
        prompt: step.ask,
        options: step.options ?? [],
        multiSelect: false,
        allowFreeText: true,
        secret: false,
      });
      instant = false;
      if (aborted() || reply.type !== "AnswerQuestion") return;
      d.append(sessionId, { type: "ItemUpdated", item: { ...tool, status: "completed" } });
      const picked = reply.answer.selected.map((id) => step.options?.find((option) => option.id === id)?.label ?? id);
      await say(`好的：${[...picked, reply.answer.text].filter(Boolean).join("，")}。这一轮先到这里。`);
      continue;
    }
    const toolId = d.id("tool");
    const execute = step.tool === "execute";
    const base: Omit<ToolItem, "status"> = {
      type: "tool",
      id: toolId,
      turnId,
      kind: step.tool,
      title: step.title,
      rawInput: execute ? { command: step.command ?? "" } : step.path ? { path: step.path } : null,
      locations: step.path ? [{ path: step.path }] : [],
      content: [],
      ...(execute ? { command: step.command ?? "", output: "" } : {}),
    };
    d.append(sessionId, { type: "ItemAdded", item: { ...base, status: step.approval ? "pending" : "running" } });
    if (step.approval) {
      const reply = await d.request(sessionId, {
        type: "approval",
        id: d.id("ap"),
        turnId,
        parentItemId: toolId,
        status: "pending",
        prompt: step.approval,
        options: ["allowOnce", "allowSession", "deny"],
      });
      instant = false;
      if (aborted()) return;
      if (reply.type !== "DecideApproval" || !reply.decision.startsWith("allow")) {
        d.append(sessionId, {
          type: "ItemUpdated",
          item: { ...base, status: "failed", content: [{ type: "markdown", text: "用户拒绝执行" }] },
        });
        await say("好的，这一步先不执行。");
        break;
      }
      d.append(sessionId, { type: "ItemUpdated", item: { ...base, status: "running" } });
    }
    if (!instant) await sleep(step.ms ?? 600);
    if (aborted()) return;
    const status = step.fail ? "failed" : "completed";
    if (execute) {
      d.append(sessionId, { type: "ItemDelta", itemId: toolId, field: "output", delta: step.output, endStatus: status, exitCode: step.fail ? 1 : 0 });
    } else {
      d.append(sessionId, { type: "ItemUpdated", item: { ...base, status, content: [{ type: "markdown", text: step.output }] } });
    }
  }
  if (aborted()) return;
  const end = options.end ?? { status: "completed" };
  if (end.status === "failed") {
    d.append(sessionId, {
      type: "ItemAdded",
      item: { type: "error", id: d.id("err"), turnId, status: "failed", message: end.reason ?? "这一轮失败了", retryable: true },
    });
  }
  d.endTurn(sessionId, turnId, end.status, end.reason);
}

function liveReply(text: string): Step[] {
  return [
    { say: `收到：「${text.slice(0, 40)}」。先看一下相关代码。\n\n` },
    { tool: "read", title: "读取 client.ts", path: "src/renderer/lib/client.ts", output: "371 行", ms: 500 },
    { tool: "search", title: "搜索 Credit", output: "client.ts: 6 处\nmock-daemon.ts: 4 处", ms: 400 },
    { tool: "read", title: "读取 mock-daemon.ts", path: "src/renderer/lib/mock/mock-daemon.ts", output: "330 行", ms: 450 },
    {
      say:
        "## 结论\n\n客户端在**处理完事件之后**才补发额度，所以消费跟不上时 daemon 会自然停下来：\n\n" +
        "```ts\nif (sub.consumed >= this.creditWindow / 2) {\n  this.send({ type: \"Credit\", streamId, credit: sub.consumed });\n  sub.consumed = 0;\n}\n```\n\n" +
        "接下来跑一遍测试确认。\n",
    },
    {
      tool: "execute",
      title: "运行测试",
      command: "pnpm test",
      output: "Test Files  6 passed\nTests  31 passed\n",
      ms: 1400,
      approval: "运行 `pnpm test`",
    },
    { say: "测试全部通过。需要的话我可以再补一个断线重连的用例。" },
    { ask: "还需要我补充什么？直接写下来就行。" },
  ];
}

/** 装入样例，停在第 pauseAt 条（待答请求）之后；回答后跳过样例里的回答，接着播放剩余部分。 */
function loadPaused(d: MockDaemon, name: string, pauseAt: number, patch: Partial<Session>) {
  const events = fixture(name);
  const request = events[pauseAt - 1];
  if (request?.type !== "ItemAdded") throw new Error(`mock: ${name} 第 ${pauseAt} 条不是请求`);
  const sessionId = d.load(events.slice(0, pauseAt), patch);
  d.onReply(sessionId, request.item.id, (reply: Reply) => {
    const allowed = reply.type === "AnswerQuestion" || reply.decision.startsWith("allow");
    if (allowed) d.replay(events.slice(pauseAt + 1));
    else d.endTurn(sessionId, request.item.turnId!, "completed");
  });
}

/** 建一个带演示数据的模拟 daemon。 */
export function createDemoDaemon(): MockDaemon {
  const d: MockDaemon = new MockDaemon({
    device,
    projects,
    runtimes,
    runStartDelayMs: 900,
    onTurn: (sessionId, turn, signal) => void play(d, sessionId, turn.id, liveReply(turn.text), { signal }),
  });
  const claude = { projectId: "p-tenon", runtimeId: "rt-claude" };
  const codex = { projectId: "p-site", runtimeId: "rt-codex" };

  // 协议样例：历史会话。
  d.load(fixture("streaming"), { ...claude, title: "总结这个项目" });
  d.load(fixture("edit"), { ...claude, title: "更新 README 标题和测试命令" });
  d.load(fixture("execute"), { ...codex, title: "运行测试" });
  d.load(fixture("plan"), { ...claude, title: "核对开发流程" });
  d.load(fixture("compaction"), { ...codex, title: "整理现有上下文" });
  d.load(fixture("interrupted"), { ...codex, title: "读取测试配置（进程退出）" });
  d.load(fixture("subagent-parent"), { ...claude, title: "请子 agent 核对测试命令" });
  d.load(fixture("subagent-child"), { ...claude, title: "子 agent：检查测试命令" });
  // 协议样例：停在待答请求上，回答后接着播放。
  loadPaused(d, "approval", 6, { ...claude, title: "查看测试配置" });
  loadPaused(d, "question", 6, { ...claude, title: "准备报告" });
  loadPaused(d, "secret", 6, { ...codex, title: "完成身份确认" });

  const history = (projectId: string, runtimeId: string, title: string) => {
    const session = d.createSession(projectId, runtimeId, title);
    d.startRun(session.id);
    return session.id;
  };
  const seed = (sessionId: string, text: string, steps: Step[], options: PlayOptions = {}) => {
    const { turn, signal } = d.startTurn(sessionId, text, undefined, false);
    return play(d, sessionId, turn.id, steps, { ...options, instant: true, signal });
  };

  // 中断。
  const e = history("p-site", "rt-claude", "整理 README");
  void seed(e, "把 README 按新目录结构重写", [{ say: "好的，先读一下现在的 README……" }], {
    end: { status: "cancelled", reason: "用户停止" },
  });

  // 后台委派仍在运行。
  const f = history("p-tenon", "rt-codex", "并行跑基准");
  void seed(f, "把基准测试委派给 Codex 跑", [{ say: "已委派，跑完会回报。" }]).then(() =>
    d.append(f, { type: "DelegationStateChanged", delegationId: "dl-1", revision: 2, state: "running" }),
  );

  // 正在运行，跑完后变成未读。
  const g = history("p-tenon", "rt-claude", "设计 token 明暗主题");
  setTimeout(() => d.startTurn(g, "检查一下明暗两套 token 的对比度"), 300);

  return d;
}
