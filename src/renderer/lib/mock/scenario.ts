import { playWorkbench, seedWorkbench } from "./workbench-demo";
// 模拟模式的演示数据：直接装入 protocol 的 fixtures/events 样例，另有几个按脚本播放的会话，
// 以及收到消息后播放的一轮回复。
import type {
  ApprovalGrant,
  CommandList,
  Delegation,
  DelegationItem,
  Device,
  DiffContent,
  InputCommand,
  JsonValue,
  ListCommands,
  Partner,
  PluginActivityItem,
  PluginInfo,
  PluginManifest,
  PluginTool,
  Project,
  QuestionBatchItem,
  QuestionItem,
  QuestionOption,
  QuotaWindow,
  RemoteRuntime,
  RemoteTarget,
  Runtime,
  RuntimeCapabilities,
  RuntimeModel,
  SelectOptionDescriptor,
  Session,
  SessionEvent,
  ToolItem,
  ToolKind,
  Turn,
} from "@tenonade/protocol";
import { decodeCommand, delegationItemStatus, tenonCommands } from "@tenonade/protocol";
import { LOCAL_HOST } from "../../../shared/bridge";
import { t } from "../../i18n";
import { encodeBytes } from "../attachments";
import { fixture } from "./fixtures";
import { seedBoard, seedRelease } from "./board-demo";
import { playChatDemo } from "./chat-demo";
import { seedDomos } from "./domo-demo";
import { handbook, landing, seedGroups } from "./groups-demo";
import { exportQuestions, fileQuestions, seedTopics } from "./topics-demo";
import { seedUsage } from "./usage-demo";
import { demoUpdates } from "./update-demo";
import { commandError, MockDaemon, MockError, type Reply } from "./mock-daemon";

const device: Device = { type: "Device", id: "dev-local", name: "本机" };

const projects: Project[] = [
  { type: "Project", id: "p-tenon", deviceId: device.id, name: "tenon", path: "/Users/demo/Developer/tenon",
    repository: { id: "repo-tenon", repositoryKey: "tenon", root: "/Users/demo/Developer/tenon", branch: "main", worktree: false } },
  { type: "Project", id: "p-tenon-ui", deviceId: device.id, name: "tenon-ui", path: "/Users/demo/Developer/tenon-ui",
    repository: { id: "repo-tenon", repositoryKey: "tenon", root: "/Users/demo/Developer/tenon-ui", branch: "feat/ui", worktree: true } },
  { type: "Project", id: "p-site", deviceId: device.id, name: "website", path: "/Users/demo/Developer/website" },
  handbook,
  { type: "Project", kind: "scratch", id: "p-scratch-demo", deviceId: device.id, name: "临时工作区", path: "~/.tenon/scratch/demo" },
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
  permissionModes: ["approval-required", "auto-accept-edits", "auto", "full-access"],
};

const HOUR = 3_600_000;

/** 未就绪的 Runtime 只有静态能力，没有额度和更新能力。 */
const bare: RuntimeCapabilities = {
  ...capabilities, quotaReport: false, refreshQuota: false, checkCliUpdate: false, updateCli: false,
};

const runtime = (id: string, harness: string, extra: Partial<Runtime>): Runtime => ({
  type: "Runtime", id, deviceId: device.id, harness, accountId: "personal", models: [], capabilities: bare, ...extra,
});

const effort = (...levels: [string, ...string[]]): SelectOptionDescriptor => {
  const [first, ...rest] = levels.map((id) => ({ id, label: id }));
  return { type: "select", id: "effort", label: "Reasoning effort", options: [first!, ...rest] };
};
const claudeModels: RuntimeModel[] = [
  { id: "default", label: "Default (recommended)", optionDescriptors: [] },
  { id: "opus", label: "Opus 5.6", optionDescriptors: [{ ...effort("low", "medium", "high", "xhigh", "max"), defaultValue: "medium" }, { type: "boolean", id: "fast", label: "Fast mode" }] },
  { id: "sonnet", label: "Sonnet 5.6", optionDescriptors: [effort("low", "medium", "high")] },
  { id: "haiku", label: "Haiku 5.5", optionDescriptors: [] },
];
const codexModels: RuntimeModel[] = [
  { id: "gpt-6.3-astra", label: "GPT 6.3 Astra", optionDescriptors: [
    { ...effort("low", "medium", "high", "xhigh", "max", "ultra", "persistent"), defaultValue: "medium" },
    { type: "select", id: "serviceTier", label: "Speed", options: [{ id: "standard", label: "Standard" }, { id: "fast", label: "Fast" }] },
  ] },
  { id: "gpt-6.2-sol", label: "GPT 6.2 Sol", optionDescriptors: [{ ...effort("low", "medium", "high"), defaultValue: "medium" }] },
];

/** 五种探测状态各有一个：可用（带额度）、探测中、未登录、未安装、失败。 */
function demoRuntimes(now: number): Runtime[] {
  return [
    runtime("rt-claude", "claude", {
      discoveryStatus: "ready", cliVersion: "2.1.0", models: claudeModels, defaultModelId: "opus",
      capabilities: { ...capabilities, quotaReport: true, refreshQuota: true, checkCliUpdate: true, updateCli: true },
      quota: { windows: [{ id: "5h", label: "5 hours", durationMinutes: 300, usedRatio: 0.4, resetsAt: now + 3 * HOUR, source: "response", updatedAt: now }] },
    }),
    runtime("rt-codex", "codex", {
      discoveryStatus: "ready", cliVersion: "0.177.4", models: codexModels,
      capabilities: { ...capabilities, quotaReport: true, refreshQuota: false, checkCliUpdate: true, updateCli: false },
    }),
    runtime("rt-claude-work", "claude", { accountId: "work", discoveryStatus: "discovering" }),
    runtime("rt-agy", "agy", { discoveryStatus: "not-logged-in", cliVersion: "1.6.1" }),
    runtime("rt-pi", "pi", {
      discoveryStatus: "not-installed", capabilities: { ...bare, permissionModes: ["full-access"], defaultPermissionMode: "full-access" },
    }),
    runtime("rt-grok", "grok", { discoveryStatus: "failed", cliVersion: "1.0.116", models: [{ id: "grok-5", label: "Grok 5", optionDescriptors: [] }], discoveryError: "启动超时：10 秒内没有完成 ACP 握手" }),
    runtime("rt-cursor", "cursor", {
      discoveryStatus: "ready", models: [{ id: "auto", label: "Auto", optionDescriptors: [] }],
      capabilities: { ...capabilities, quotaReport: true },
      quota: { windows: [{ id: "monthly", label: "每月", usedRatio: 0.75, resetsAt: now + 72 * HOUR, source: "response", updatedAt: now }] },
    }),
  ];
}

const partners: Partner[] = [
  { id: "pt-review", name: "代码审查", runtimeId: "rt-codex", config: { modelId: "gpt-6.3-astra", options: { effort: "high" }, permissionMode: "approval-required" },
    description: "只读审查改动，找出会出错的地方", instructions: "只看不改，按严重程度列出问题，每条写明在哪个文件、怎么触发。" },
  { id: "pt-ui", name: "界面开发", runtimeId: "rt-claude", config: { modelId: "opus", options: { effort: "medium" } },
    description: "写桌面端界面，改完附上深浅两张截图", instructions: "只用语义颜色，文案同时写中文和英文。" },
  { id: "pt-lookup", name: "查资料", runtimeId: "rt-claude", config: { modelId: "haiku" } },
];

// 其他电脑：MacBook 给本机完全档，三个 Agent 依次是支持远程执行且已开启、支持但没开启、不支持；实验机只给只读档。
export const MACBOOK = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
const LAB = "2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y";
const onMacbook: RemoteTarget = { peerId: MACBOOK };
const remoteRuntimes: RemoteRuntime[] = [
  { peerId: MACBOOK, name: "MacBook", runtime: runtime("MacBook:claude:personal", "claude", { deviceId: "MacBook", discoveryStatus: "ready", models: claudeModels, defaultModelId: "opus", capabilities }), access: "full", remoteExecution: true, remoteExecutionEnabled: true },
  { peerId: MACBOOK, name: "MacBook", runtime: runtime("MacBook:grok:personal", "grok", { deviceId: "MacBook", discoveryStatus: "ready", models: [{ id: "grok-5", label: "Grok 5", optionDescriptors: [] }], capabilities }), access: "full", remoteExecution: true, remoteExecutionEnabled: false },
  { peerId: MACBOOK, name: "MacBook", runtime: runtime("MacBook:agy:personal", "agy", { deviceId: "MacBook", discoveryStatus: "ready", capabilities: { ...capabilities, sessionMcp: false } }), access: "full" },
  { peerId: LAB, name: "lab", runtime: runtime("lab:codex:personal", "codex", { deviceId: "lab", discoveryStatus: "ready", capabilities }), access: "read-only", remoteExecution: true },
];

const unsupported = (runtimeId: string, capability: "refreshQuota" | "checkCliUpdate" | "updateCli") =>
  new MockError({ type: "UnsupportedCapability", runtimeId, capability });

const UPDATE_FAILURE = `Error: Update failed
Installed via Homebrew. Run \`brew upgrade --cask claude-code\` instead.

  at checkInstallMethod (/opt/homebrew/lib/claude/cli.js:2011:13)
  exit code 1
`;

type Step =
  /** ms 是说完后再等多久。 */
  | { say: string; ms?: number }
  | { think: string }
  | { tool: ToolKind; title: string; path?: string; command?: string; input?: JsonValue; output: string; ms?: number; fail?: boolean; approval?: string;
    diffs?: DiffContent[]; grant?: ApprovalGrant }
  /** 编辑一个文件，before 和 after 是改动前后的几行。 */
  | { edit: string; before: string; after: string }
  /** 一份计划，做完 done 步，下一步正在做。不写 done 是全部做完。 */
  | { plan: string[]; done?: number }
  | { ask: string; options?: QuestionOption[] }
  /** 一张提问卡，提完就结束，不等回答。 */
  | { batch: QuestionBatchItem["questions"] };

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
  // 瞬间写完的历史步骤不记时间。
  const now = () => instant ? undefined : Date.now();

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
      if (step.ms && !instant) await sleep(step.ms);
      if (aborted()) return;
      continue;
    }
    if ("think" in step) {
      const item = { type: "reasoning" as const, id: d.id("think"), turnId, text: step.think, startedAt: now() };
      if (!instant) {
        d.append(sessionId, { type: "ItemAdded", item: { ...item, status: "running" } });
        await sleep(500);
        if (aborted()) return;
      }
      d.append(sessionId, { type: instant ? "ItemAdded" : "ItemUpdated", item: { ...item, status: "completed", endedAt: now() } });
      continue;
    }
    if ("batch" in step) {
      d.askQuestions(sessionId, turnId, step.batch);
      continue;
    }
    if ("plan" in step) {
      const { plan, done = plan.length } = step;
      d.append(sessionId, { type: step.done ? "ItemUpdated" : "ItemAdded", item: {
        type: "plan", id: `plan-${turnId}`, turnId, status: done < plan.length ? "running" : "completed",
        steps: plan.map((text, at) => ({ text, status: at < done ? "completed" : at === done ? "running" : "pending" })),
      } });
      continue;
    }
    if ("edit" in step) {
      const { edit: path, before, after } = step;
      const count = (text: string) => (text ? text.trimEnd().split("\n").length : 0);
      const item: Omit<ToolItem, "status"> = {
        type: "tool", id: d.id("tool"), turnId, kind: "edit", title: "Edit", rawInput: { file_path: path }, locations: [{ path }], content: [], startedAt: now(),
      };
      if (!instant) {
        d.append(sessionId, { type: "ItemAdded", item: { ...item, status: "running" } });
        await sleep(400);
        if (aborted()) return;
      }
      d.append(sessionId, { type: instant ? "ItemAdded" : "ItemUpdated", item: { ...item, status: "completed", endedAt: now(), content: [{
        type: "diff", path, hunks: [{ oldStart: 12, newStart: 12, oldText: before, newText: after }],
        additions: count(after), deletions: count(before), truncated: false,
      }] } });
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
        canSkip: true,
        options: step.options ?? [],
        multiSelect: false,
        allowFreeText: true,
        secret: false,
      });
      instant = false;
      if (aborted() || reply.type === "DecideApproval") return;
      d.append(sessionId, { type: "ItemUpdated", item: { ...tool, status: "completed" } });
      if (reply.type === "SkipQuestion") continue;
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
      rawInput: step.input ?? (execute ? { command: step.command ?? "" } : step.path ? { path: step.path } : null),
      locations: step.path ? [{ path: step.path }] : [],
      content: [],
      startedAt: now(),
      ...(execute ? { command: step.command ?? "", output: "" } : {}),
    };
    d.append(sessionId, { type: "ItemAdded", item: { ...base, status: "running" } });
    if (step.approval) {
      const reply = await d.request(sessionId, {
        type: "approval",
        id: d.id("ap"),
        turnId,
        parentItemId: toolId,
        status: "pending",
        prompt: step.approval,
        options: ["allowOnce", step.grant?.decision ?? "allowSession", "deny"],
        ...(step.diffs ? { diffs: step.diffs } : {}),
        ...(step.grant ? { grant: step.grant } : {}),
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
      d.append(sessionId, { type: "ItemDelta", itemId: toolId, field: "output", delta: step.output, endStatus: status, exitCode: step.fail ? 1 : 0, endedAt: now() });
    } else {
      d.append(sessionId, { type: "ItemUpdated", item: { ...base, status, endedAt: now(), content: [{ type: "markdown", text: step.output }] } });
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

/** 发“改配置”时演示：批准前先看改动，并说明“总是允许”会记住什么。 */
const EDIT_REPLY: Step[] = [
  {
    tool: "edit", title: "Edit", path: "/Users/demo/Developer/tenon/config.json", output: "已保存", approval: "修改超时，并补一份说明",
    diffs: [
      { type: "diff", path: "/Users/demo/Developer/tenon/config.json", additions: 1, deletions: 1, truncated: false,
        hunks: [{ oldStart: 3, newStart: 3, oldText: '  "timeout": 10,\n', newText: '  "timeout": 30,\n' }] },
      { type: "diff", path: "/Users/demo/Developer/tenon/docs/timeout.md", oldText: "", additions: 2, deletions: 0, truncated: false,
        hunks: [{ oldStart: 1, newStart: 1, oldText: "", newText: "# 超时\n默认 30 秒。\n" }] },
    ],
    grant: { decision: "allowSession", scope: "session", rules: [], acceptEdits: true },
  },
  {
    tool: "execute", title: "运行测试", command: "pnpm test config", output: "Tests  4 passed\n", approval: "确认新的超时没有影响现有用例",
    grant: { decision: "allowAlways", scope: "project", rules: [{ type: "commandPrefix", value: "pnpm test" }] },
  },
  { say: "超时已改成 30 秒，测试通过。" },
];

/** 发带这几个字的话，等 3 秒后这一轮出错。 */
const FAIL = "模拟出错";
/** 发带这几个字的话，回复结束后后台命令还在跑。 */
const BACKGROUND = "后台构建";
const endOf = (text: string): PlayOptions => text.includes(FAIL) ? { end: { status: "failed", reason: FAIL } } : {};

const PLAN = ["核对现有用例", "补上断线重连的用例", "正在跑测试", "更新说明文档", "整理提交"];
/** 发带“按计划”的话，逐步做完一份计划，跑测试前等批准。再带“模拟出错”，批准后停在这一步。 */
function planReply(text: string): Step[] {
  const tests: Step = { tool: "execute", title: "运行测试", command: "pnpm test", output: "Tests  12 passed\n", approval: "确认断线重连没有问题" };
  const start: Step[] = [
    { plan: PLAN, done: 0 }, { say: "先核对现有用例。", ms: 300 }, { plan: PLAN, done: 1 }, { say: "缺一条断线重连的，补上。", ms: 300 }, { plan: PLAN, done: 2 }, tests,
  ];
  if (text.includes(FAIL)) return start;
  return [...start, { plan: PLAN, done: 3 }, { say: "测试通过，更新说明。", ms: 1500 }, { plan: PLAN, done: 5 }, { say: "都做完了，最后核对一遍。", ms: 3000 }];
}

function liveReply(text: string): Step[] {
  if (text.includes("按计划")) return planReply(text);
  if (text.startsWith("改配置")) return EDIT_REPLY;
  // 用来看步骤进行中的用时。
  if (text.includes("完整构建")) {
    return [
      { tool: "execute", title: "完整构建", command: "pnpm build", output: "built in 6.0s\n", ms: 6000 },
      { say: "构建通过。" },
    ];
  }
  // 回复结束后命令一直在后台跑，用来看侧栏的标记和归档前的确认。
  if (text.includes(BACKGROUND)) return [{ say: "构建放到后台跑了，跑完我再说结果。" }];
  // 用来看每个选项都带说明的提问。
  if (text.includes("带说明的提问")) {
    return [
      { ask: "Domo 的名字怎么来？", options: [
        { id: "own", label: "必填，由用户起", description: "输入框留空，提示“例如：Tenon 发布”。多个 Domo 容易分清，代价是每次要想一个名字，建好以后也只能由用户自己修改。" },
        { id: "default", label: "预填默认名，可以改", description: "直接点创建也行。" },
      ] },
      { say: "记下了。" },
    ];
  }
  // 用来看一行放不下的命令。
  if (text.includes("长命令")) {
    return [
      { tool: "execute", title: "查看状态", command: "git status", output: "clean\n", ms: 100 },
      { tool: "execute", title: "列出目录", command: `ls ${"desktop daemon protocol docs ".repeat(12)}`, output: "", ms: 6000 },
      { say: "都看过了。" },
    ];
  }
  // 用来看长代码一边输出一边显示。
  if (text.includes("长代码")) {
    return [
      { say: "下面是完整的重试模块。\n\n```ts src/lib/retry.ts\n" + Array.from({ length: 9 }, (_, i) =>
        `/** 第 ${i + 1} 档的等待时间。 */\nexport function wait${i + 1}(count: number) {\n  return Math.min(60, count * ${i + 1});\n}\n`).join("\n") + "```\n\n每一档都有上限，不会越等越久。", ms: 300 },
    ];
  }
  if (text.includes("记住左侧栏宽度")) {
    const input = { id: "desktop-sidebar-preference", op: "update", projectId: "/Users/demo/Developer/tenon",
      content: "左侧栏默认和双击复位时都用 308 px，保留已保存的宽度，仍可拖宽到 544 px。" };
    return [
      { tool: "other", title: "tenon / memory_item", input, ms: 100,
        output: JSON.stringify({ type: "PluginToolResult", text: JSON.stringify({ id: input.id, op: input.op }) }) },
      { say: "已更新左侧栏偏好。" },
    ];
  }
  if (text.includes("查看工具结果")) {
    const matches = ["构建", "测试", "审查", "备份", "安装", "发布"].map(id => ({ id, lines: [id + "前检查版本"] }));
    return [
      { tool: "other", title: "tenon / memory_search", input: { keyword: "版本" }, ms: 100,
        output: JSON.stringify({ type: "PluginToolResult", text: JSON.stringify(matches) }) },
      { tool: "other", title: "tenon__read_session", input: { sessionId: "s-worker", query: "README" }, ms: 100,
        output: JSON.stringify({ items: [{ excerpt: "省略对话原文" }] }) },
      { tool: "other", title: "tenon / send_message", input: { sessionId: "s-worker", text: "继续检查" }, fail: true, ms: 100,
        output: JSON.stringify({ type: "CommandError", code: "PermissionDenied", message: "Access denied" }) },
      { say: "检查结束，消息没有发出。" },
    ];
  }
  // 用来看 Tenon 自己的工具和用户装的 MCP 工具怎么显示。
  if (text.includes("内部工具")) {
    return [
      { tool: "other", title: "mcp__tenon__delegate", input: { task: "核对测试" }, output: JSON.stringify({ type: "Delegation", id: "d1" }), ms: 100 },
      { tool: "other", title: "mcp__tenon__task", input: { op: "list" }, ms: 100,
        output: JSON.stringify({ type: "PluginToolResult", text: JSON.stringify({ tasks: [{ title: "核对测试", closed: false }] }) }) },
      { say: "任务派出去了，再补一句说明。" },
      { tool: "other", title: "mcp__tenon__send_message", input: { sessionId: "s-worker", text: "先跑单测" }, output: JSON.stringify({ type: "Ok" }), ms: 100 },
      { tool: "other", title: "mcp__github__create_issue", input: { title: "补用例" }, output: "#12", ms: 100 },
      { tool: "other", title: "mcp__github__create_issue", input: { repo: "tenon/desktop", title: "补一条断线重连的用例", labels: ["test"] }, output: "#13", ms: 100,
        approval: "在 GitHub 上新建一条 issue" },
      { say: "都办好了。" },
    ];
  }
  if (text.includes(FAIL)) return [{ say: "先等一会儿，再看结果。" }, { tool: "execute", title: "等一会儿", command: "sleep 3", output: "", ms: 3000 }];
  return [
    { say: `收到：「${text.slice(0, 40)}」。先看一下相关代码。\n\n` },
    { think: "先弄清楚额度在哪里补发，再看模拟 daemon 怎么配合。" },
    { tool: "read", title: "读取 client.ts", path: "src/renderer/lib/client.ts", output: "371 行", ms: 500 },
    { tool: "search", title: "Credit", output: "client.ts: 6 处\nmock-daemon.ts: 4 处", ms: 400 },
    { tool: "read", title: "读取 mock-daemon.ts", path: "src/renderer/lib/mock/mock-daemon.ts", output: "330 行", ms: 450 },
    {
      say:
        "## 结论\n\n客户端在**处理完事件之后**才补发额度，所以消费跟不上时 daemon 会自然停下来：\n\n" +
        "```ts\nif (sub.consumed >= this.creditWindow / 2) {\n  this.send({ type: \"Credit\", streamId, credit: sub.consumed });\n  sub.consumed = 0;\n}\n```\n\n" +
        "接下来跑一遍测试确认。\n",
    },
    {
      edit: "/Users/demo/Developer/tenon/src/renderer/lib/client.ts",
      before: "  // 补发额度\n", after: "  // 事件处理完才补发额度，消费跟不上时 daemon 自然暂停发送。\n",
    },
    {
      tool: "execute",
      title: "运行测试",
      command: "pnpm test",
      output: "Test Files  6 passed\nTests  31 passed\n",
      ms: 1400,
      approval: "跑一遍测试，确认改动没有影响其他用例",
    },
    { say: "测试全部通过。需要的话我可以再补一个断线重连的用例。" },
    { ask: "还需要我补充什么？直接写下来就行。" },
  ];
}

const LONG_CONCLUSION = `**官网和安装包分开发**，官网先上线，观察一天再发安装包。

### 顺序

1. 官网周二上午发，出问题可以一键撤回。
2. 安装包周三先放给 **5%** 的用户，运行 \`pnpm release --rollout 5\`。
3. 24 小时没有新增崩溃，再放到 50%，周五全量。

### 为什么不一起发

安装包发出去以后撤不回来，只能再发一个版本；官网可以随时退回上一版。过去三次发布的崩溃都在第一天出现，所以留一天观察就够了，不需要等一周。

### 要先做的事

- 下载页写明新版本分批推送，暂时没收到的用户不用着急。
- 崩溃率超过 0.5% 时自动停止推送，并通知值班的人。`;

/** 话题里说“交回”就把结论交给主对话，说“先聊聊”就分两批提问，其余只聊。 */
function topicReply(d: MockDaemon, sessionId: string, { id, text }: Turn): Step[] {
  if (text.includes("先聊聊")) return [{ say: "我看了代码：客户列表最多的一家有 8 万行，字段里有手机号。现在没有后台任务，也没有导出权限。\n\n先定下面几件事。" }, { batch: exportQuestions }];
  if (text.startsWith(`Q: ${exportQuestions[0].question}`)) {
    return [{ say: `记下了。${text.includes("(no answer)") ? "跳过的题我先按推荐考虑，会写进结论里标明。" : ""}还剩两件事要你定。` }, { batch: fileQuestions }];
  }
  if (text.startsWith("Q: ")) return [{ say: "都定了，我整理一下就交给主对话。" }];
  if (!text.includes("交回")) return [{ say: "先对齐目标，再列几种做法比较。你更看重省事，还是更看重能随时撤回？" }];
  if (text.includes("长结论")) {
    d.submitTopic(sessionId, id, { conclusion: LONG_CONCLUSION, noEvidenceReason: "演示", tasks: [{ title: "灰度期间由谁盯崩溃率", request: "灰度期间由谁盯崩溃率" }, { title: "旧版本保留多久，用户能不能自己退回去", request: "旧版本保留多久，用户能不能自己退回去" }] }, !text.includes("先不送达"));
    return [{ say: "已经交给主对话。" }];
  }
  d.submitTopic(sessionId, id, { conclusion: "先放一小部分用户试，没问题再全量。", noEvidenceReason: "演示", tasks: [{ title: "试用名单还没定", request: "试用名单还没定" }] });
  return [{ say: "已经交给主对话。" }];
}

const RUNTIME_KEYS = new Set(["runtimeId"]);
const SESSION_KEYS = new Set(["sessionId", "id"]);

/** 读取样例，把其中的 Runtime ID 换成模拟 Runtime，委派卡片才能显示名称。sessions 用来给重名的样例会话改 ID。 */
function sample(name: string, ids: Record<string, string>, sessions: Record<string, string> = {}): SessionEvent[] {
  return JSON.parse(JSON.stringify(fixture(name)), (key, value: unknown) => {
    if (typeof value !== "string") return value;
    if (RUNTIME_KEYS.has(key)) return ids[value] ?? value;
    return SESSION_KEYS.has(key) ? (sessions[value] ?? value) : value;
  }) as SessionEvent[];
}

// —— 插件演示：清单只用于渲染，模拟 daemon 不运行任何代码 ——

const pluginTool = (name: string, description: string, properties: Record<string, unknown>, required: string[]): PluginTool => ({
  name, description, inputSchema: { type: "object", properties, required, additionalProperties: false },
});
const nonEmpty = { type: "string", minLength: 1 };

const superAgent: PluginManifest = {
  id: "super-agent", name: "Domo", version: "0.1.0", api: 1, entry: "dist/main.mjs",
  restart: { max: 3, windowSec: 60 },
  contributes: {
    coordinator: true,
    sessionMessages: true,
    session: {
      instructions: "【协调】你在用户交代的范围内用 delegate 派活，用 task 记录任务和版本，不扩大范围。范围不清、额度用完或要换 harness 时先问用户。\n",
      tools: [
        pluginTool("task", "维护任务账本。add 新增任务，update 修订，close 完成，cancel 取消，list 查看。",
          { op: { type: "string", enum: ["add", "update", "close", "cancel", "list"] }, taskId: nonEmpty }, ["op"]),
      ],
    },
    actions: [{
      id: "policy", title: "更新策略",
      fields: [
        { id: "quota", title: "额度用完时", type: "enum", options: ["先问我", "自动换 Runtime"] },
        { id: "notify", title: "唤醒时通知我", type: "boolean" },
        { id: "session", title: "协调会话", type: "selector", source: "session" },
        { id: "note", title: "备注", type: "text" },
      ],
    }, {
      id: "cancel", title: { zh: "取消任务", en: "Cancel task" }, item: true, fields: [],
      confirm: { zh: "Domo 将不再处理，记录移至“已结束”。", en: "Domo will stop working on it. The record moves to Finished." },
    }],
    panels: [{ id: "board", title: { zh: "任务面板", en: "Task board" }, icon: "list", kind: "native", requires: "session" }],
  },
};

/** 每轮开始前和结束时自动运行，用来演示插件活动和插件出错。 */
const checks: PluginManifest = {
  id: "checks", name: "Checks", version: "0.1.0", api: 1, entry: "dist/main.mjs",
  restart: { max: 3, windowSec: 60 },
  contributes: { turnHooks: ["starting", "ending"] },
};

const workbench: PluginManifest = {
  id: "workbench", name: { zh: "工作台", en: "Workbench" }, api: 1, entry: "dist/main.mjs", version: "0.1.0",
  contributes: { session: { tools: [pluginTool("publish_artifact", "Publish a page.", { path: nonEmpty }, ["path"])] } },
};

const memory: PluginManifest = {
  id: "memory", name: { zh: "记忆", en: "Memory" }, api: 1, entry: "dist/main.mjs", version: "0.1.0",
  contributes: { session: { tools: [
    pluginTool("memory_list", "List all memory IDs and contents.", {}, []),
    pluginTool("memory_search", "Grep memory.", { keyword: nonEmpty }, ["keyword"]),
    pluginTool("memory_item", "Read or change one memory.", { id: nonEmpty, op: nonEmpty }, ["id", "op"]),
  ] } },
};

/** 带整页的插件，两台电脑都有，各看各的数字。 */
const usage: PluginManifest = {
  id: "usage", name: "Usage", version: "0.1.0", api: 1, entry: "dist/main.mjs",
  contributes: { pages: [{ id: "usage", title: { zh: "用量", en: "Usage" }, icon: "chart", kind: "native" }] },
};
function addUsage(d: MockDaemon, models: [name: string, tokens: string][]) {
  d.setPlugin(usage.id, installed(usage, { builtin: true }));
  d.setPluginView(usage.id, "usage", { type: "list", items: models.map(([title, tokens]) => ({ id: title, title, status: `${tokens} tokens` })) });
}

/** 与 protocol 样例 plugins.ndjson 相同的探针插件，供“从目录安装”预览。 */
const probe: PluginManifest = {
  id: "probe", name: "Probe", version: "0.1.0", api: 1, entry: "dist/main.mjs",
  contributes: {
    session: { tools: [pluginTool("probe_echo", "原样返回一段文字。", { text: { type: "string", minLength: 1 } }, ["text"])] },
    actions: [{ id: "echo", title: "回显", fields: [{ id: "text", title: "内容", type: "text" }] }],
    commands: [{ name: "echo", description: "原样返回一段文字", argumentHint: "<文字>", prompt: "Call probe_echo with the text below." }],
    panels: [
      { id: "recent", title: "最近消息", icon: "chat", kind: "native" },
      { id: "folder", title: "项目文件夹", icon: "folder", kind: "native", requires: "project" },
    ],
  },
};

const demoFiles = ["README.md", "package.json", "src/app.tsx", "src/lib/client.ts", "src/lib/client.test.ts", "docs/getting-started.md"];

/** 与真实 daemon 一样，按任务或草稿选的 Agent 列出命令。 */
const listCommands = (d: MockDaemon, { sessionId, runtimeId, remote }: ListCommands): CommandList => {
  const session = sessionId ? d.sessions.get(sessionId)!.session : undefined;
  const assistant = d.runtimes.find((item) => item.id === (runtimeId ?? session?.runtimeId));
  const prefix = assistant?.harness === "codex" ? "$" : "/";
  return { type: "CommandList", commands: [
    ...tenonCommands.map((name): InputCommand => ({ source: "tenon", name })),
    ...[...d.plugins.values()].filter((plugin) => plugin.enabled).flatMap(({ manifest }) => (manifest.contributes.commands ?? []).map(
      ({ name, description, argumentHint }): InputCommand => ({
        source: "plugin", name: `${manifest.id}:${name}`, text: `/${manifest.id}:${name}`, description, argumentHint, pluginId: manifest.id,
      }))),
    ...((runtimeId ? remote : session?.remote) || !assistant ? [] : [
      ...(prefix === "/" ? [{
        source: "runtime", name: "compact", text: "/compact", description: "Summarize the conversation to free up context", argumentHint: "[instructions]",
      }, { source: "runtime", name: "review", text: "/review", description: "Review the current changes" }] satisfies InputCommand[] : []),
      { source: "skill", name: "release-notes", text: prefix + "release-notes", description: "Write release notes from recent commits", argumentHint: "<version>" },
      { source: "skill", name: "tidy-docs", text: prefix + "tidy-docs", description: "Find and fix outdated project docs" },
    ] satisfies InputCommand[]),
  ] };
};

const installed = (manifest: PluginManifest, extra: Partial<PluginInfo>): PluginInfo =>
  ({ type: "PluginInfo", manifest, enabled: true, status: "running", ...extra });
const off = { builtin: true, enabled: false, status: "disabled" } as const;

/** 装入样例，停在第 pauseAt 条（待答请求）之后；回答后跳过样例里的回答，接着播放剩余部分。 */
function loadPaused(d: MockDaemon, events: SessionEvent[], pauseAt: number, patch: Partial<Session>) {
  const request = events[pauseAt - 1];
  if (request?.type !== "ItemAdded") throw new Error(`mock: 第 ${pauseAt} 条不是请求`);
  if (request.item.type === "question" && !request.item.secret && !request.item.elicitation) request.item.canSkip = true;
  const sessionId = d.load(events.slice(0, pauseAt), patch);
  d.onReply(sessionId, request.item.id, (reply: Reply) => {
    const allowed = reply.type === "AnswerQuestion" || reply.type === "DecideApproval" && reply.decision.startsWith("allow");
    if (allowed) d.replay(events.slice(pauseAt + 1));
    else d.endTurn(sessionId, request.item.turnId!, "completed");
  });
}

type Seed = (sessionId: string, text: string, steps: Step[]) => Promise<void>;

async function seedShowcase(id: string, seed: Seed) {
  const auth = "/Users/demo/Developer/tenon/src/auth";
  await seed(id, "看一下登录这块现在是怎么做的，有没有历史包袱", [
    { think: "先找出所有读写登录状态的地方。" },
    { tool: "search", title: "password | session", output: "src/auth/session.ts\nsrc/pages/Login.tsx" },
    { tool: "read", title: "Read", path: `${auth}/session.ts`, output: "export const session = createSession();" },
    { tool: "read", title: "Read", path: "/Users/demo/Developer/tenon/src/pages/Login.tsx", output: "export function Login() {}" },
    { say: "现在是账号加密码登录，会话保存在 `session.ts`。主要包袱有两处：\n\n- 老版本的“记住我”还在写一份明文标记，没有任何地方读它。\n- 登录失败的提示分散在三个页面里，文案各不相同。\n\n> 已有会话的有效期是 30 天。" },
  ]);
  await seed(id, "改成手机验证码登录，老用户不要被踢下线", [
    { think: "先确认老会话的有效期，再决定要不要迁移。" },
    { tool: "execute", title: "运行登录测试", command: "pnpm vitest run auth", output: "Test Files  4 passed (4)\nTests  31 passed (31)\n" },
    {
      say: "方案定了：新登录走验证码，已有会话继续有效，直到自然过期。\n\n| 场景 | 现在的做法 | 改完以后 | 对老用户的影响 | 需要的接口 | 备注 |\n| --- | --- | --- | --- | --- | --- |\n"
        + "| 首次登录 | 账号和密码 | 手机号和验证码 | 没有 | `POST /sms/send` | 60 秒内不能重复获取 |\n| 会话还有效 | 读取 `session.ts` | 不变 | 没有 | 没有 | 到期后走新流程 |\n| 会话过期 | 跳到登录页 | 跳到新登录页 | 需要重新登录一次 | `POST /sms/verify` | 提示语统一 |",
    },
  ]);
  await seed(id, "可以，开始吧", [
    { plan: ["核对现有分支", "接入短信验证码", "替换登录页", "跑全部测试"] },
    { say: "开始。先核对现有分支，避免和正在进行的改动撞上。" },
    { tool: "execute", title: "核对工作区", command: "for d in app api; do\n  git -C $d status --short --branch\ndone", output: "## main...origin/main\n## main...origin/main\n" },
    { edit: `${auth}/code-login.ts`, before: "", after: Array.from({ length: 71 }, (_, i) => `// 第 ${i + 1} 行\n`).join("") },
    { edit: `${auth}/session.ts`, before: "const TTL = 7;\nwrite(\"remember_plain\", \"1\");\n", after: "const TTL = 30;\n" },
    { tool: "execute", title: "运行验证码测试", command: "pnpm vitest run code-login", output: "✗ 验证码过期后应提示重新获取\n  expected 'expired' to be 'resend'\n", fail: true },
    { edit: `${auth}/code-login.ts`, before: "return \"expired\";\n", after: "return \"resend\";\n" },
    { edit: "/Users/demo/Developer/tenon/src/pages/Login.tsx", before: "<Password />\n<Remember />\n", after: "<Phone />\n<Code />\n<Resend after={60} />\n" },
    { edit: "/Users/demo/Developer/tenon/src/api/sms.ts", before: "", after: "export const send = (phone: string) => post(\"/sms/send\", { phone });\nexport const verify = (phone: string, code: string) => post(\"/sms/verify\", { phone, code });\n" },
    { edit: "/Users/demo/Developer/tenon/src/i18n/login.ts", before: "failed: \"登录失败\",\n", after: "failed: \"验证码不对，请重新输入\",\n" },
    { tool: "execute", title: "运行全部测试", command: "pnpm test", output: "Test Files  32 passed (32)\nTests  214 passed (214)\n" },
    {
      say: "### 改好了\n\n1. 登录页改为手机号加验证码，60 秒内不能重复获取。\n2. 已登录的老用户不受影响，会话到期后才需要重新登录。\n3. 删掉了没人读的明文标记 `remember_plain`。\n\n214 项测试通过。短信发送用的是测试通道，**还没有用真实手机号试过**。\n\n"
        + "```ts src/auth/code-login.ts\nexport async function verify(phone: string, code: string) {\n  const saved = await codes.take(phone);\n  if (!saved) return { ok: false, reason: \"resend\" };\n  return { ok: saved.code === code };\n}\n\n"
        + Array.from({ length: 6 }, (_, i) => `/** 第 ${i + 1} 种重试间隔 */\nexport function retry${i + 1}(count: number) {\n  return Math.min(60, count * ${i + 1});\n}\n`).join("\n") + "```\n",
    },
  ]);
}

async function seedLong(id: string, seed: Seed) {
  for (let i = 1; i <= 80; i++) {
    const file = `/Users/demo/Developer/tenon/packages/p${i}/package.json`;
    await seed(id, `第 ${i} 个包：升级依赖并跑测试`, [
      { think: `看 p${i} 用到了哪些依赖。` },
      { tool: "read", title: "Read", path: file, output: `{ "name": "p${i}" }` },
      { say: `p${i} 有 ${(i % 5) + 1} 个依赖落后。${"逐个核对更新说明，没有破坏性改动。".repeat(i % 4)}` },
      { edit: file, before: "\"vite\": \"7.0.0\"\n", after: "\"vite\": \"8.4.4\"\n" },
      { tool: "execute", title: "测试", command: `pnpm --filter p${i} test`, output: `Tests  ${i} passed\n`, fail: i % 9 === 0 },
      { say: i % 3 === 0 ? `p${i} 改完了。\n\n\`\`\`json\n{\n  "vite": "8.4.4"\n}\n\`\`\`` : `p${i} 改完了，测试${i % 9 === 0 ? "有一项没过，已记下" : "通过"}。` },
    ]);
  }
}

/** 建一个带演示数据的模拟 daemon。 */
export function createDemoDaemon(macbook: MockDaemon): MockDaemon {
  const now = Date.now();
  // 模型调用返回后按 ID 合并 response 窗口，推送完整 Runtime。
  const reportQuota = (runtimeId: string) => {
    const current = d.runtime(runtimeId);
    if (!current.capabilities.quotaReport || !current.quota) return;
    const windows = current.quota.windows.map((window): QuotaWindow => window.source === "response" && window.usedRatio !== undefined
      ? { ...window, usedRatio: Math.min(1, Math.round((window.usedRatio + 0.05) * 100) / 100), updatedAt: Date.now() }
      : window);
    d.setRuntime({ ...current, quota: { windows } });
  };
  // 对话越长，占用越多。
  const reportUsage = (sessionId: string, runId: string) => {
    const turns = d.sessions.get(sessionId)!.log.filter((event) => event.type === "TurnStarted").length;
    d.append(sessionId, {
      type: "UsageUpdated", runId, inputTokens: 21_000 * turns, outputTokens: 1200 * turns,
      contextUsedTokens: Math.min(200_000, 46_000 * turns), contextLimitTokens: 200_000,
      request: { at: Date.now(), inputTokens: 3_000, cacheReadTokens: 18_000, outputTokens: 1_200 },
    });
  };
  const d: MockDaemon = new MockDaemon({
    device,
    projects,
    runtimes: demoRuntimes(now),
    importable: [
      { runtimeId: "rt-claude", nativeSessionId: "cache", title: "优化图片缓存", updatedAt: now - 5 * 60_000, cwd: "/Users/demo/Developer/tenon", worktree: false },
      { runtimeId: "rt-codex", nativeSessionId: "sidebar", title: "调整侧栏间距", updatedAt: now - HOUR, cwd: "/Users/demo/Developer/tenon-ui", worktree: true, branch: "feat/ui" },
      { runtimeId: "rt-claude", nativeSessionId: "retry", title: "补上断线重连测试", updatedAt: now - 3 * HOUR, cwd: "/Users/demo/Developer/tenon", worktree: false },
      { runtimeId: "rt-claude", nativeSessionId: "home", title: "调整首页布局", updatedAt: now - HOUR, cwd: "/Users/demo/Developer/website", worktree: false },
      { runtimeId: "rt-cursor", nativeSessionId: "theme", title: "修复深色主题", updatedAt: now - 2 * HOUR, cwd: "/Users/demo/Developer/website", worktree: false },
    ],
    runStartDelayMs: 900,
    features: { resourceAccess: true, workbench: true, artifacts: true, artifactFiles: true, sessionWorktree: true, plugins: true, pluginPanels: true, remoteRun: true, agentApproval: true, sessionCollaboration: true, sessionManagement: true, readSync: true, sessionImport: true, builtinPlugins: true,
      lanControl: true, relayControl: true, relayService: true, relayEnrollment: true, directAssist: true, projectDirectories: true, projectSetup: true, assistSettings: true, inputSuggestions: true, attachments: true,
      inputCommands: true, fileSearch: true, messageSearch: true, projectRemoval: true, usageHistory: true, contextRefresh: true, remoteProjects: true, instructionSettings: true, steerReferences: true, displaySettings: true, backgroundTasks: true, sessionActivity: true, sessionOrganization: true, superAgentSettings: true, topics: true, questionBatches: true, questionCards: true, questionSkipping: true, projectAvatars: true, partners: true, favoriteModels: true, projectPlugins: true, proxySettings: true, sessionDeletion: true },
    files: demoFiles,
    remoteRuntimes,
    // 任选一个目录都预览为 Probe。
    pluginSource: () => probe,
    onTurn: (sessionId, turn, signal) => {
      if (playWorkbench(d, sessionId, turn)) return;
      if (playChatDemo(d, sessionId, turn, macbook, MACBOOK)) return;
      reportUsage(sessionId, turn.runId);
      const { session } = d.sessions.get(sessionId)!;
      const { topicOf } = session;
      if (turn.text === "并行检查两个目录") {
        const workItems = ["desktop", "mobile"].map(async (name) => {
          const id = d.id("child");
          const child = d.createSession(session.projectId, session.runtimeId, {
            kind: "subagent", readOnly: true, canDelegate: false, parentSessionId: sessionId, parentItemId: id,
          });
          d.startRun(child.id);
          const task = "检查 " + name;
          const work = d.startTurn(child.id, task, undefined, false);
          const item = { type: "subagent" as const, id, turnId: turn.id, childSessionId: child.id, task, agentName: name, startedAt: Date.now(), toolCount: 1 };
          d.append(sessionId, { type: "ItemAdded", item: { ...item, status: "running" } });
          await play(d, child.id, work.turn.id, [
            { tool: "execute", title: "检查目录", command: "ls " + name, approval: task, output: "ok", ms: 0 },
          ], { instant: true });
          d.append(sessionId, { type: "ItemUpdated", item: { ...item, status: "completed", result: "检查结束" } });
        });
        void Promise.all(workItems).then(() => d.endTurn(sessionId, turn.id, "completed"));
        return;
      }
      if (turn.text === "核对各项界面改动") {
        d.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("reply"), turnId: turn.id, status: "completed", text: "界面改动已核对。" } });
        for (const [result, agentName, toolCount, durationMs] of [
          ["长提问卡从首题开始显示", "review_questions", 3, 42_221],
          ["模型选项可滚动", "picker", 52, 937_251],
          ["左右侧栏底色已对齐", "panels", 24, 326_082],
          ["用量页支持大字号", "usage", 15, 450_834],
          ["设置页标题已对齐", "pages", 20, 444_645],
          ["任务卡保留授权说明", "delegation_card", 25, 438_472],
          ["终端保留阅读底色", undefined, undefined, undefined],
        ] as const) {
          const id = d.id("child");
          const child = d.createSession(session.projectId, session.runtimeId, {
            kind: "subagent", readOnly: true, canDelegate: false, parentSessionId: sessionId, parentItemId: id, title: result,
          });
          d.startRun(child.id);
          const work = d.startTurn(child.id, "核对界面", undefined, false);
          void play(d, child.id, work.turn.id, [{ say: result }], { instant: true });
          d.append(sessionId, { type: "ItemAdded", item: { type: "subagent", id, turnId: turn.id, status: "completed",
            childSessionId: child.id, task: "", agentName, toolCount, durationMs, reason: "Original subtask text unavailable in native history", result } });
        }
        d.endTurn(sessionId, turn.id, "completed");
        return;
      }
      if (turn.text.includes(BACKGROUND)) d.update(sessionId, { ...session, background: true, backgroundTasks: [
        { id: turn.text.includes("停止失败") ? "blocked" : "build", kind: "command", name: "构建桌面端", command: "pnpm build", startedAt: Date.now() - 5000, stoppable: true },
        { id: "watch", kind: "watch", name: "等待构建结果", startedAt: Date.now(), stoppable: true },
      ] });
      void play(d, sessionId, turn.id, topicOf && !turn.text.includes("按计划") ? topicReply(d, sessionId, turn) : liveReply(turn.text), { signal, ...endOf(turn.text) })
        .then(() => {
          const { runtimeId, remote } = d.sessions.get(sessionId)!.session;
          // 用其他电脑上的 Agent 时，额度是那台电脑的，本机列表里没有。
          if (!remote) reportQuota(runtimeId);
        });
    },
    commands: {
      StopBackgroundTask: async ({ sessionId, taskId }) => {
        await sleep(400);
        if (taskId === "blocked") throw commandError("StopFailed", "终端没有确认停止");
        const { session } = d.sessions.get(sessionId)!;
        const tasks = session.backgroundTasks?.filter(task => task.id !== taskId);
        d.update(sessionId, { ...session, background: tasks?.length ? true : undefined, backgroundTasks: tasks?.length ? tasks : undefined });
        return { type: "Ok" };
      },
      ListCommands: (command) => listCommands(d, command),
      ListRemoteProjects: ({ linked }) => ({ type: "RemoteProjects", computers: linked && !macbook.online ? [] : [{
        peerId: MACBOOK, name: "MacBook", state: macbook.online ? "online" : "offline",
        projects: !linked && macbook.online ? macbook.projects.filter(({ kind }) => kind !== "scratch").map(({ id, name }) => ({ id, name })) : [],
      }] }),
      // 先推“探测中”，再推结果。用户没去安装或登录时，结果保持原状态。
      RefreshRuntime: async ({ runtimeId }) => {
        const before = d.runtime(runtimeId);
        const { discoveryError: _, ...rest } = before;
        d.setRuntime({ ...rest, discoveryStatus: "discovering" });
        await sleep(700);
        return d.setRuntime(before.discoveryStatus === "discovering"
          ? { ...rest, discoveryStatus: "ready", cliVersion: "2.1.0", capabilities } : before);
      },
      RefreshQuota: async ({ runtimeId }) => {
        const current = d.runtime(runtimeId);
        if (!current.capabilities.refreshQuota) throw unsupported(runtimeId, "refreshQuota");
        await sleep(500);
        const latest = d.runtime(runtimeId);
        const weekly: QuotaWindow = {
          id: "weekly", label: "Weekly", durationMinutes: 10_080, remaining: 27, unit: "requests",
          resetsAt: Date.now() + 96 * HOUR, source: "query", updatedAt: Date.now(),
        };
        const windows = [...(latest.quota?.windows ?? []).filter((window) => window.id !== weekly.id), weekly];
        return d.setRuntime({ ...latest, quota: { windows } });
      },
      CheckRuntimeUpdate: async ({ runtimeId }) => {
        const current = d.runtime(runtimeId);
        if (!current.capabilities.checkCliUpdate) throw unsupported(runtimeId, "checkCliUpdate");
        await sleep(400);
        return current.capabilities.updateCli
          ? { type: "RuntimeUpdateInfo", runtimeId, currentVersion: current.cliVersion!, latestVersion: "2.1.3", canUpdate: true, method: "native", instructions: "claude update" }
          : { type: "RuntimeUpdateInfo", runtimeId, currentVersion: current.cliVersion!, latestVersion: "0.178.0", canUpdate: false, method: "manual", instructions: "通过 Homebrew 安装，请在终端运行 brew upgrade codex。" };
      },
      // 原生更新失败：报错原文原样返回，保留换行。
      UpdateRuntime: async ({ runtimeId }) => {
        if (!d.runtime(runtimeId).capabilities.updateCli) throw unsupported(runtimeId, "updateCli");
        await sleep(1200);
        throw commandError("RuntimeUpdateFailed", UPDATE_FAILURE);
      },
    },
  });
  d.partners = partners;
  // 第二个账号的首次探测较慢，结束后推送更新。
  setTimeout(() => {
    const work = d.runtime("rt-claude-work");
    if (work.discoveryStatus === "discovering") d.setRuntime({ ...work, discoveryStatus: "ready", cliVersion: "2.1.0", capabilities });
  }, 30_000);
  const claude = { projectId: "p-tenon", runtimeId: "rt-claude" };
  const codex = { projectId: "p-site", runtimeId: "rt-codex" };
  const asClaude = { r1: "rt-claude" };
  const asCodex = { r1: "rt-codex" };

  // 插件：Domo 运行中，记忆停用。
  d.setPlugin(superAgent.id, installed(superAgent, { builtin: true }));
  d.setPlugin(workbench.id, installed(workbench, { ...off, autoBind: false }));
  d.setPlugin(memory.id, installed(memory, { ...off, autoBind: false }));
  // 放在最前面，排在列表最后。
  seedGroups(d, macbook);
  seedUsage(d);

  // 协议样例：历史会话。
  d.load(sample("streaming", asClaude), { ...claude, title: "总结这个项目", titleSource: "generated" });
  d.load(sample("edit", asClaude), { ...claude, title: "更新 README 标题和测试命令" });
  d.load(sample("approval-edit", asClaude), { ...claude, title: "调整超时（在另一台电脑上批准）" });
  d.load(sample("execute", asCodex), { ...codex, title: "运行测试" });
  d.load(sample("plan", asClaude), { ...claude, title: "核对开发流程" });
  d.load(sample("compaction", asCodex), { ...codex, title: "整理现有上下文" });
  d.load(sample("interrupted", asCodex), { ...codex, title: "读取测试配置（进程退出）" });
  d.load(sample("subagent-parent", asClaude), { ...claude, title: "请子 agent 核对测试命令" });
  d.load(sample("subagent-child", asClaude), { ...claude, title: "子 agent：检查测试命令" });
  // 委派：发起会话里一张多轮回执的卡片，受托会话可续聊。
  const delegated = { r1: "rt-claude", r2: "rt-codex" };
  d.load(sample("delegation-parent", delegated), { projectId: "p-tenon", title: "请同事核对测试和构建命令" });
  d.load(sample("delegation-child", delegated), { projectId: "p-tenon", title: "受托：核对 README 测试命令", titleSource: "delegation" });
  // 协议样例：停在待答请求上，回答后接着播放。
  loadPaused(d, sample("approval", asClaude), 6, { ...claude, title: "查看测试配置" });
  loadPaused(d, sample("question", asClaude), 6, { ...claude, title: "准备报告" });
  loadPaused(d, sample("secret", asCodex), 6, { ...codex, title: "完成身份确认" });

  const history = (projectId: string, runtimeId: string, title: string) => {
    const session = d.createSession(projectId, runtimeId, { title });
    d.startRun(session.id);
    return session.id;
  };
  const seed = (sessionId: string, text: string, steps: Step[], options: PlayOptions = {}) => {
    const { turn, signal } = d.startTurn(sessionId, text, undefined, false);
    return play(d, sessionId, turn.id, steps, { ...options, instant: true, signal });
  };

  // 交接：派出测试后换成 Codex，在新对话里接着做。原对话末尾有去向，任务卡写明由谁接手。
  const list = history("p-tenon", "rt-claude", "整理发布检查表（交接）");
  const listTurn = d.startTurn(list, "整理发布检查表，测试交给别人跑", undefined, false).turn;
  const check: DelegationItem = {
    type: "delegation", id: d.id("work"), turnId: listTurn.id, status: "running", task: "跑一遍全部测试，列出失败的用例。", notification: "after_turn",
    delegation: {
      type: "Delegation", id: "dl-check", rootSessionId: list, parentSessionId: list, childSessionId: "s-worker", depth: 1,
      deviceId: device.id, runtimeId: "rt-codex", projectId: "p-tenon", state: "running", permissionMode: "auto", revision: 0,
    },
  };
  d.append(list, { type: "ItemAdded", item: check });
  d.append(list, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: listTurn.id, status: "completed", text: "测试已经派出去了。构建通过，剩下截图没核对。" } });
  d.endTurn(list, listTurn.id, "completed");
  const next = d.handoff({ type: "Handoff", sessionId: list, toRuntimeId: "rt-codex" });
  d.update(next.id, { ...next, title: "核对发布截图" });
  d.append(list, { type: "ItemUpdated", item: {
    ...check, status: "completed", takenOverBy: next.id, delegation: { ...check.delegation, state: "completed", revision: 1 },
    receipt: { turnId: "t1", revision: 1, status: "completed", text: "测试全部通过。" },
  } });
  void seed(next.id, "接着核对截图", [{ say: "截图都是最新的，检查表已经补齐。" }]);

  // 完整的一段任务过程：多轮、思考、命令、失败、多文件改动、长代码和宽表。
  void seedShowcase(history("p-tenon", "rt-claude", "登录改成验证码方式"), seed);
  // 几百条的长任务，用来看滚动。
  void seedLong(history("p-tenon", "rt-claude", "整理依赖版本（长任务）"), seed);

  // 中断。
  const e = history("p-site", "rt-claude", "整理 README");
  void seed(e, "把 README 按新目录结构重写", [{ say: "好的，先读一下现在的 README……" }], {
    end: { status: "cancelled", reason: "用户停止" },
  });

  // 后台委派仍在运行：发起轮已结束，受托会话的首轮还在跑。
  const f = history("p-tenon", "rt-claude", "并行跑基准");
  const task = "跑一遍 pnpm bench，汇总各用例的耗时。";
  const { turn } = d.startTurn(f, "把基准测试委派给 Codex 跑", undefined, false);
  const worker = d.createSession("p-tenon", "rt-codex", {
    title: "受托：跑基准",
    config: { permissionMode: "full-access" },
    delegatedFrom: { sessionId: f, delegationId: "dl-bench" },
  });
  d.startRun(worker.id);
  d.startTurn(worker.id, task, undefined, false);
  d.append(f, {
    type: "ItemAdded",
    item: {
      type: "delegation",
      id: d.id("work"),
      turnId: turn.id,
      status: "running",
      delegation: {
        type: "Delegation",
        id: "dl-bench",
        rootSessionId: f,
        parentSessionId: f,
        childSessionId: worker.id,
        depth: 1,
        deviceId: device.id,
        runtimeId: "rt-codex",
        projectId: "p-tenon",
        state: "running",
        permissionMode: "full-access",
        revision: 0,
      },
      task,
      notification: "after_turn",
    },
  });
  // 同一轮派给搭档的活，已经做完。
  const { id: partnerId, name: partnerName, config: partnerConfig, runtimeId: partnerRuntime, instructions } = partners[0]!;
  const reviewTask = "审查基准脚本的改动，确认统计口径没变。";
  const reviewed = d.createSession("p-tenon", partnerRuntime, {
    title: "审查基准脚本", config: partnerConfig, partner: { id: partnerId, name: partnerName, instructions },
    delegatedFrom: { sessionId: f, delegationId: "dl-review" },
  }).id;
  d.startRun(reviewed);
  void seed(reviewed, reviewTask, [{ say: "没有发现问题，统计口径和改动前一致。" }]);
  d.append(f, {
    type: "ItemAdded",
    item: {
      type: "delegation", id: d.id("work"), turnId: turn.id, status: "completed", task: reviewTask, notification: "after_turn",
      delegation: {
        type: "Delegation", id: "dl-review", rootSessionId: f, parentSessionId: f, childSessionId: reviewed, depth: 1,
        deviceId: device.id, runtimeId: partnerRuntime, projectId: "p-tenon", state: "completed", permissionMode: "approval-required", revision: 1,
        partner: { id: partnerId, name: partnerName },
      },
      receipt: { turnId: turn.id, revision: 1, status: "completed", text: "没有发现问题，统计口径和改动前一致。", deliveredToTurnId: "t2" },
    },
  });
  d.append(f, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: turn.id, status: "completed", text: "已委派，跑完会回报。" } });
  d.endTurn(f, turn.id, "completed");

  // 跨机委派：目标机 b-host 上的受托会话。发起机只有委派记录、回执和待办引用，没有正文。
  const remote = history("p-tenon", "rt-claude", "跨机委派（卡片状态）");
  const remoteTurn = d.startTurn(remote, "把测试和构建交给 b-host 跑", undefined, false).turn;
  const remoteCard = (id: string, text: string, fields: Partial<Delegation>, extra: Partial<DelegationItem> = {}) => {
    const delegation: Delegation = {
      type: "Delegation", id, rootSessionId: remote, parentSessionId: remote, childSessionId: "remote-" + id, depth: 1,
      deviceId: "b-host", runtimeId: "b-host:codex:work", projectId: "p-remote", state: "running", revision: 0,
      targetPeerId: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA", parentDeviceId: device.id, rootDeviceId: device.id,
      permissionMode: "auto",
      base: { type: "Branch", value: "main", resolvedCommit: "4f2a9c1e0b7d3a6f5e8c2b1d0a9f8e7d6c5b4a39" },
      ...fields,
    };
    d.append(remote, {
      type: "ItemAdded",
      item: {
        type: "delegation", id: d.id("work"), turnId: remoteTurn.id, status: delegationItemStatus(delegation.state),
        task: text, notification: "after_turn", delegation, ...extra,
      },
    });
  };
  const ref = (itemId: string, kind: string) =>
    ({ deviceId: "b-host", sessionId: "remote-test", itemId, turnId: "t1", kind, status: "pending" as const });
  remoteCard("test", "在 b-host 上运行 pnpm test 并汇报失败用例。", { state: "awaiting_input" },
    { pending: [ref("a1", "approval"), ref("q1", "question"), ref("a2", "approval")] });
  remoteCard("build", "在 b-host 上运行 pnpm build。", { state: "unknown" }, { reason: "Remote connection lost" });
  remoteCard("lint", "在 b-host 上运行 pnpm lint。", { state: "unknown", cancelPending: true });
  remoteCard("docs", "核对 README 的安装步骤。", { state: "completed", revision: 2, permissionMode: "full-access" }, {
    receipt: { turnId: "t2", revision: 2, status: "completed", text: "README 的安装步骤与 package.json 一致。" },
  });
  d.endTurn(remote, remoteTurn.id, "completed");

  // 无人值守已开启：两条审批自动通过，“总是允许”由用户处理；MCP 表单和网址确认仍等你。
  const mcp = sample("elicitation", asClaude);
  const mcpId = d.load(mcp.slice(0, 13), { ...claude, title: "导出报告（MCP 表单与网址）" });
  const form = mcp[12]!;
  const url = mcp[14]!;
  if (form.type !== "ItemAdded" || url.type !== "ItemAdded" || url.item.type !== "question") throw new Error("mock: 样例结构变了");
  const urlItem = url.item;
  d.onReply(mcpId, form.item.id, async (reply) => {
    const turnId = form.item.turnId!;
    if (reply.type !== "AnswerQuestion" || reply.answer.selected[0] !== "accept") {
      d.endTurn(mcpId, turnId, "completed");
      return;
    }
    const answer = await d.request(mcpId, urlItem as QuestionItem);
    const tool = mcp[4]!;
    if (tool.type === "ItemAdded") {
      d.append(mcpId, { type: "ItemUpdated", item: { ...tool.item, status: "completed" } as ToolItem });
    }
    const went = answer.type === "AnswerQuestion" && answer.answer.selected[0] === "accept";
    d.append(mcpId, {
      type: "ItemAdded",
      item: { type: "agentMessage", id: d.id("msg"), turnId, status: "completed", text: went ? "已生成导出链接，在浏览器里确认即可。" : "好的，不前往导出页面。" },
    });
    d.endTurn(mcpId, turnId, "completed");
  });

  // 额度用完：原生重试的提示照常显示，失败轮次按分类提示恢复时间。
  d.load(sample("quota-error", asClaude), { ...claude, title: "继续核对（额度用完）" });

  // 无项目会话：显示在“无项目”分组，普通项目选择器里看不到。
  const scratch = history("p-scratch-demo", "rt-codex", "检查 codex CLI 更新");
  void seed(scratch, "codex 显示有新版，怎么升级？", [{ say: "codex 通过 Homebrew 安装，在终端运行 `brew upgrade codex` 即可。" }]);

  // 分叉：从“总结这个项目”的回复处分出的新会话，顶部显示来源。
  const summary = [...d.sessions.values()].find((s) => s.session.title === "总结这个项目")!.session.id;
  d.fork({ type: "ForkSession", sessionId: summary, at: { kind: "item", id: "m1" }, title: "总结这个项目（分叉）" });

  // 唤醒轮：绑定 Domo 的根会话（root）被审批唤醒；上级批准记录：受托会话的审批由 root 允许一次。
  d.load(sample("plugin-wake", asClaude), {
    projectId: d.scratch("agents"), title: "Domo 协调（唤醒）", plugins: [{ pluginId: superAgent.id, projectIds: ["p-tenon"] }],
  });
  d.load(sample("agent-approval", asCodex, { "s-approval": "s-agent-approval" }), {
    projectId: "p-tenon", title: "受托：读取配置（上级已批准）",
  });
  // 判断中：审批卡立即出现，上级会话判断期间你仍可直接作答。
  const review = d.createSession("p-tenon", "rt-codex", {
    title: "受托：运行迁移（上级判断中）", delegatedFrom: { sessionId: "root", delegationId: "d2" },
  });
  d.startRun(review.id);
  const reviewTurn = d.startTurn(review.id, "运行数据库迁移脚本", undefined, false).turn;
  const migrate: Omit<ToolItem, "status"> = {
    type: "tool", id: d.id("tool"), turnId: reviewTurn.id, kind: "execute", title: "运行迁移",
    rawInput: { command: "pnpm migrate" }, locations: [], content: [], command: "pnpm migrate", output: "",
  };
  d.append(review.id, { type: "ItemAdded", item: { ...migrate, status: "pending" } });
  void d.request(review.id, {
    type: "approval", id: d.id("ap"), turnId: reviewTurn.id, parentItemId: migrate.id, status: "pending",
    prompt: "运行 `pnpm migrate`", options: ["allowOnce", "allowSession", "deny"], reviewingSession: "root",
  }).then((reply) => {
    const allowed = reply.type === "DecideApproval" && reply.decision.startsWith("allow");
    d.append(review.id, { type: "ItemUpdated", item: { ...migrate, status: allowed ? "completed" : "failed" } });
    d.endTurn(review.id, reviewTurn.id, "completed");
  });

  // 远端 Run：会话在本机项目里，Run 在 MacBook 上。轮次钩子显示为插件活动，钩子失败时本轮记插件错误。
  const reply = (sessionId: string, turnId: string, text: string) =>
    d.append(sessionId, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId, status: "completed", text } });
  const activity = (
    sessionId: string, phase: PluginActivityItem["phase"], status: "completed" | "failed", message: string, turnId: string,
  ) => {
    const item: PluginActivityItem = { type: "pluginActivity", id: d.id("activity"), pluginId: checks.id, phase, status: "running", turnId };
    d.append(sessionId, { type: "ItemAdded", item });
    d.append(sessionId, { type: "ItemUpdated", item: { ...item, status, message } });
  };
  const checkedTurn = (sessionId: string, text: string, answer: string, ending: "completed" | "failed" = "completed") => {
    const turnId = d.startTurn(sessionId, text, undefined, false).turn.id;
    activity(sessionId, "turnStarting", "completed", "已读取检查规则", turnId);
    reply(sessionId, turnId, answer);
    activity(sessionId, "turnEnding", ending, ending === "completed" ? "检查通过" : "检查未通过：src/login.css", turnId);
    if (ending === "completed") d.endTurn(sessionId, turnId, "completed");
    else d.endTurn(sessionId, turnId, "failed", "checks · turn.ending: 检查未通过：src/login.css 第 12 行颜色没有用 token", { kind: "plugin" });
  };
  const onMac = d.createSession("p-tenon", "MacBook:claude:personal", {
    title: "在 MacBook 上修复登录页暗色样式", remote: onMacbook, plugins: [{ pluginId: checks.id }],
  });
  d.startRun(onMac.id);
  checkedTurn(onMac.id, "登录页按钮在暗色主题下看不清，修一下", "已把按钮前景色改为 `--fg-on-accent`，暗色下对比度 7.1:1。");
  checkedTurn(onMac.id, "顺便把输入框边框也调一下", "边框改用 `--line-strong`。", "failed");

  // 同一个对话换过电脑：先在本机，再用 MacBook 上的 Agent，最后回到本机。历史里每段标出运行的机器。
  const moved = history("p-tenon", "rt-claude", "交接：本机 → MacBook → 本机");
  const first = d.startTurn(moved, "读一下 README，列出待办", undefined, false).turn;
  reply(moved, first.id, "README 里有三条待办：补测试、整理脚本、更新截图。");
  d.endTurn(moved, first.id, "completed");
  d.switchRuntime(moved, "MacBook:claude:personal", onMacbook);
  checkedTurn(moved, "在 MacBook 上补测试", "已补 3 个用例。");
  d.switchRuntime(moved, "rt-claude");
  const last = d.startTurn(moved, "回到本机，跑一遍测试", undefined, false).turn;
  reply(moved, last.id, "31 个测试全部通过。");
  d.endTurn(moved, last.id, "completed");

  // 重启超限后停下，等用户重试。
  d.setPlugin(checks.id, installed(checks, { status: "failed", error: "进程退出（code 1），60 秒内已重启 3 次，等你重试" }));
  addUsage(d, [["Claude Opus 5.6", "8.2M"], ["GPT 6.2 Sol", "3.4M"]]);

  // 唤醒轮 token：本轮前后同一 Run 的累计用量之差。
  const coord = d.createAgent("rt-claude", ["p-tenon"], { title: "Domo 协调（唤醒 token）" });
  d.startRun(coord.id);
  const runId = d.sessions.get(coord.id)!.run!.id;
  const ask = d.startTurn(coord.id, "把数据库迁移派给 Codex，有审批时帮我看一下", undefined, false).turn;
  reply(coord.id, ask.id, "已派给 Codex，等它的回执。");
  d.append(coord.id, { type: "UsageUpdated", runId, inputTokens: 12_000, outputTokens: 800 });
  d.endTurn(coord.id, ask.id, "completed");
  const wakeText = "子会话「运行迁移」请求审批：读取 config/database.json。请用 approve 或 escalate 作答。";
  const wake: Turn = {
    type: "Turn", id: d.id("turn"), runId, origin: { kind: "plugin", pluginId: superAgent.id }, text: wakeText, config: {}, status: "running",
  };
  d.append(coord.id, { type: "TurnStarted", turn: wake });
  d.append(coord.id, { type: "ItemAdded", item: { type: "userMessage", id: d.id("u"), turnId: wake.id, status: "completed", text: wakeText } });
  reply(coord.id, wake.id, "只读取配置，在任务范围内，已允许一次。");
  d.append(coord.id, { type: "UsageUpdated", runId, inputTokens: 15_400, outputTokens: 950 });
  d.endTurn(coord.id, wake.id, "completed");

  // 正在运行，跑完后变成未读。
  const g = history("p-tenon", "rt-claude", "设计 token 明暗主题");
  setTimeout(() => d.startTurn(g, "检查一下明暗两套 token 的对比度"), 300);

  return d;
}

/** 演示会话没有真实时间，按列表顺序每条往前推 40 分钟。 */
function date(d: MockDaemon): void {
  [...d.sessions.values()].toReversed().forEach((s, index) => {
    const updatedAt = Date.now() - (index * 40 + 3) * 60_000;
    s.session = { ...s.session, updatedAt };
    s.log = s.log.map((event) => "session" in event ? { ...event, session: { ...event.session, updatedAt } } : event);
  });
}

/** 两台电脑刻意使用相同的项目、仓库和 Runtime ID。用其他电脑 Agent 的会话和直连会话分别演示。 */
export function createDemoHosts() {
  const macbook = demoRemote("MacBook");
  const local = createDemoDaemon(macbook);
  // 本机总管派到 MacBook 的任务，停在审批上。
  const child = macbook.createSession("p-tenon", "rt-codex", {
    title: "受托：真机安装测试", titleSource: "delegation",
    delegatedFrom: { sessionId: "root", delegationId: "dl-device", deviceId: device.id, peerId: LAB },
  });
  macbook.startRun(child.id);
  const { turn } = macbook.startTurn(child.id, "在真机上安装并跑一遍冒烟测试", undefined, false);
  macbook.append(child.id, {
    type: "ItemAdded",
    item: {
      type: "tool", id: "tool-device", turnId: turn.id, status: "pending", kind: "execute", title: "安装到真机",
      rawInput: { command: "pnpm device:install" }, locations: [], content: [], command: "pnpm device:install", output: "",
    },
  });
  const review = [...local.sessions.values()].find((s) => s.session.title === "受托：运行迁移（上级判断中）")!.session.id;
  const decided = seedBoard(local, "root", review, { peerId: MACBOOK, sessionId: child.id });
  seedRelease(local, device.id, { peerId: MACBOOK, sessionId: child.id });
  seedTopics(local, device.id);
  seedDomos(local);
  void macbook.request(child.id, {
    type: "approval", id: "ap-device", turnId: turn.id, parentItemId: "tool-device", status: "pending",
    prompt: "运行 `pnpm device:install`", options: ["allowOnce", "deny"],
  }).then(() => {
    macbook.endTurn(child.id, turn.id, "completed");
    decided();
  });
  // 同一仓库的附加工作树里的任务。
  const tree = local.createSession("p-tenon-ui", "rt-claude", { title: "调整侧栏间距" });
  local.startRun(tree.id);
  local.endTurn(tree.id, local.startTurn(tree.id, "侧栏行距再紧一点", undefined, false).turn.id, "completed");
  local.resourcePeers.set("MacBook", macbook);
  macbook.resourcePeers.set(device.id, local);
  seedWorkbench(local, macbook);
  date(local);
  date(macbook);
  return [
    { id: LOCAL_HOST, name: device.name, daemon: local },
    { id: MACBOOK, name: "MacBook", daemon: macbook },
  ];
}

/** 演示模式的邀请只用来创建内存中的模拟电脑，绝不经真实配对通道拨号。 */
export function pairDemoHost(link: string) {
  try {
    decodeCommand({ type: "PairPeer", link });
  } catch {
    throw new Error(t("main.invalidLink"));
  }
  const { searchParams } = new URL(link);
  return { id: searchParams.get("pk")!, name: searchParams.get("id")! };
}

export function demoRemote(name: string) {
  // MacBook 只装后台服务，studio 装完整 App，两台都是旧版，不能远程更新。
  const old = name === "MacBook" || name === "studio";
  const updates = demoUpdates(name, () => remote);
  const remote: MockDaemon = new MockDaemon({
    device: { type: "Device", id: name, name },
    get daemon() {
      return name === "MacBook" ? { ...updates.daemon(), install: "standalone" as const } : updates.daemon();
    },
    projects: [{
      type: "Project", deviceId: name, id: "p-tenon", name: "mobile", path: "/Users/demo/mobile",
      repository: { id: "repo-tenon", repositoryKey: "tenon", root: "/Users/demo/mobile", branch: "develop", worktree: false },
    }, ...(name === "MacBook" ? [landing] : [])],
    runtimes: [runtime("rt-codex", "codex", {
      deviceId: name, discoveryStatus: "ready", accountId: "work", models: codexModels, capabilities,
    })],
    // 没有 superAgentSettings 和 topics，用来看旧版电脑上的提示。studio 也没有 sessionOrganization、messageSearch 和 proxySettings，只有全局置顶，搜不了消息内容，不显示系统代理开关。都没有 sessionActivity，Domo 那一行没有文字。
    features: { resourceAccess: true, workbench: true, artifacts: true, artifactFiles: true, sessionWorktree: true, plugins: true, pluginPanels: true, agentApproval: true, sessionCollaboration: true, sessionManagement: true, readSync: true, builtinPlugins: true,
      projectDirectories: true, projectSetup: !old, projectAvatars: !old, assistSettings: true, inputSuggestions: true, attachments: true,
      inputCommands: true, fileSearch: true, messageSearch: name !== "studio", projectRemoval: true, usageHistory: true, contextRefresh: true, remoteProjects: true, instructionSettings: true, steerReferences: true, displaySettings: true, logExport: name !== "studio", remoteUpdate: !old, sessionOrganization: name !== "studio", proxySettings: name !== "studio", sessionDeletion: name !== "studio" },
    commands: {
      ...updates.commands,
      // 启动 Agent 才能列出，比本机慢一些。
      ListCommands: async (command) => { await sleep(300); return listCommands(remote, command); },
      ReadLogs: async () => {
        const line = JSON.stringify({ time: Date.now(), msg: "Daemon started", version: "0.2.0" }) + "\n";
        const data = await new Response(new Blob([line]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
        return { type: "LogData", data: encodeBytes(new Uint8Array(data)), truncated: false };
      },
      // 任务在自己的 worktree 里，比登记的目录多一个文件。
      SearchFiles: ({ sessionId, query }) => ({ type: "FileMatches",
        paths: [...demoFiles, ...(sessionId ? ["ci/mobile.yml"] : [])].filter((path) => path.includes(query.toLowerCase())) }),
    },
    onTurn: (sessionId, turn, signal) => { if (!playWorkbench(remote, sessionId, turn)) void play(remote, sessionId, turn.id, liveReply(turn.text), { signal, ...endOf(turn.text) }); },
  });
  remote.setPlugin(superAgent.id, installed(superAgent, off));
  remote.setPlugin(workbench.id, installed(workbench, { ...off, autoBind: false }));
  remote.setPlugin(memory.id, installed(memory, { ...off, autoBind: false }));
  addUsage(remote, [["GPT 6.2 Sol", "1.1M"]]);
  const session = remote.createSession("p-tenon", "rt-codex", {
    title: "检查移动端构建", titleSource: "generated",
    workspace: { path: "/Users/demo/mobile-ci", branch: "ci/mobile", worktree: true },
  });
  remote.startRun(session.id);
  const { turn } = remote.startTurn(session.id, "检查移动端构建", undefined, false);
  remote.endTurn(session.id, turn.id, "completed");
  // 升级前建的总管，仍能打开和改设置。
  const agent = remote.createAgent("rt-codex", ["p-tenon"], { title: "Domo：移动端" });
  remote.startRun(agent.id);
  remote.endTurn(agent.id, remote.startTurn(agent.id, "盯住移动端发布", undefined, false).turn.id, "completed");
  return remote;
}
