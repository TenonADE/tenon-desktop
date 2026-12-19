// 模拟模式的演示数据：几个处在不同状态的会话，以及收到消息后播放的一轮回复。
import type { Device, Project, Runtime } from "@tenonade/protocol";
import { MockDaemon } from "./mock-daemon";

const device: Device = { type: "Device", id: "dev-local", name: "本机（模拟）" };

const projects: Project[] = [
  { type: "Project", id: "p-tenon", deviceId: device.id, name: "tenon", path: "~/Developer/tenon" },
  { type: "Project", id: "p-site", deviceId: device.id, name: "website", path: "~/Developer/website" },
];

const capabilities = {
  resume: true,
  steer: true,
  sessionMcp: true,
  disableBuiltinTools: true,
  nativeRemoteExec: false,
  permissionRequest: true,
  subSessions: false,
  usageReport: true,
};

const runtimes: Runtime[] = [
  { type: "Runtime", id: "rt-claude", deviceId: device.id, harness: "claude", accountId: "personal", capabilities },
  { type: "Runtime", id: "rt-codex", deviceId: device.id, harness: "codex", accountId: "personal", capabilities },
];

type Step =
  | { say: string }
  | { tool: string; input: string; output: string; ms?: number; fail?: boolean; approval?: string };

interface PlayOptions {
  /** 为 true 时不等待，直接写完；遇到审批后转为实时播放。 */
  instant?: boolean;
  signal?: AbortSignal;
  end?: { status: "completed" | "failed" | "cancelled"; reason?: string };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function play(d: MockDaemon, sessionId: string, turnId: string, steps: Step[], options: PlayOptions = {}) {
  let instant = options.instant ?? false;
  const aborted = () => options.signal?.aborted ?? false;
  let messageId: string | undefined;
  let messageText = "";

  const finishMessage = () => {
    if (!messageId) return;
    d.append(sessionId, { type: "MessageFinal", turnId, messageId, role: "assistant", text: messageText });
    messageId = undefined;
    messageText = "";
  };

  for (const step of steps) {
    if (aborted()) return;
    if ("say" in step) {
      messageId ??= d.id("msg");
      let offset = 0;
      while (offset < step.say.length) {
        if (aborted()) return;
        // 偶尔整段涌入，覆盖平滑输出的快档。
        const burst = !instant && Math.random() < 0.08;
        const size = burst ? 60 + Math.floor(Math.random() * 60) : 2 + Math.floor(Math.random() * 6);
        const delta = step.say.slice(offset, offset + size);
        offset += size;
        messageText += delta;
        d.append(sessionId, { type: "TextDelta", turnId, messageId, delta });
        if (!instant) await sleep(25 + Math.random() * 30);
      }
      continue;
    }
    finishMessage();
    const toolCallId = d.id("tool");
    d.append(sessionId, { type: "ToolStarted", turnId, toolCallId, name: step.tool, input: step.input });
    if (step.approval) {
      const decision = await d.requestApproval(sessionId, turnId, step.approval, toolCallId);
      instant = false;
      if (aborted()) return;
      if (decision === "deny") {
        d.append(sessionId, { type: "ToolFinished", turnId, toolCallId, success: false, output: "用户拒绝执行" });
        messageId = d.id("msg");
        messageText = "好的，这一步先不执行。";
        d.append(sessionId, { type: "TextDelta", turnId, messageId, delta: messageText });
        break;
      }
    }
    if (!instant) await sleep(step.ms ?? 600);
    if (aborted()) return;
    d.append(sessionId, { type: "ToolFinished", turnId, toolCallId, success: !step.fail, output: step.output });
  }
  finishMessage();
  const end = options.end ?? { status: "completed" };
  d.endTurn(sessionId, turnId, end.status, end.reason);
}

function liveReply(text: string): Step[] {
  return [
    { say: `收到：「${text.slice(0, 40)}」。先看一下相关代码。\n\n` },
    { tool: "Read", input: "src/renderer/lib/client.ts", output: "312 行", ms: 500 },
    { tool: "Grep", input: "Credit", output: "client.ts: 6 处\nmock-daemon.ts: 4 处", ms: 400 },
    { tool: "Read", input: "src/renderer/lib/mock/mock-daemon.ts", output: "268 行", ms: 450 },
    {
      say:
        "## 结论\n\n客户端在**处理完事件之后**才补发额度，所以消费跟不上时 daemon 会自然停下来：\n\n" +
        "```ts\nif (sub.consumed >= this.creditWindow / 2) {\n  this.send({ type: \"Credit\", streamId, credit: sub.consumed });\n  sub.consumed = 0;\n}\n```\n\n" +
        "接下来跑一遍测试确认。\n",
    },
    { tool: "Bash", input: "pnpm test", output: "Test Files  6 passed\nTests  31 passed", ms: 1400, approval: "运行 `pnpm test`" },
    { say: "测试全部通过。需要的话我可以再补一个断线重连的用例。" },
  ];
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

  const history = (projectId: string, runtimeId: string, title: string) => {
    const session = d.createSession(projectId, runtimeId, title);
    d.startRun(session.id);
    return session.id;
  };
  const seed = (sessionId: string, text: string, steps: Step[], options: PlayOptions = {}) => {
    const { turn, signal } = d.startTurn(sessionId, text, false);
    return play(d, sessionId, turn.id, steps, { ...options, instant: true, signal });
  };

  // 已完成，未读。
  const a = history("p-tenon", "rt-claude", "daemon-link 重连改成指数退避");
  void seed(
    a,
    "把 daemon-link 的重连改成指数退避，上限 5 秒",
    [
      { say: "先找到现在的重连逻辑。\n" },
      { tool: "Grep", input: "reconnect", output: "src/renderer/lib/client.ts:212" },
      { tool: "Read", input: "src/renderer/lib/client.ts", output: "312 行" },
      { tool: "Edit", input: "src/renderer/lib/client.ts", output: "+6 −3" },
      {
        say:
          "改好了，等待时间依次是 **250ms → 500ms → 1s → 2s → 5s**，之后一直按 5 秒重试：\n\n" +
          "```ts\nconst delay = delays[Math.min(attempt, delays.length - 1)];\n```\n\n" +
          "- 握手成功后计数清零\n- 版本被拒绝时不再重试\n",
      },
    ],
  );

  // 等待你审批。
  const b = history("p-tenon", "rt-claude", "给 smoothStream 补测试");
  void seed(
    b,
    "给 smoothStream 补几个测试，覆盖快档和收尾",
    [
      { say: "我会覆盖三种情况：慢速输入、突发输入切到快档、流结束时一次吐完。\n" },
      { tool: "Read", input: "src/renderer/lib/smooth-stream.ts", output: "96 行" },
      { tool: "Write", input: "src/renderer/lib/smooth-stream.test.ts", output: "+74" },
      { tool: "Bash", input: "pnpm vitest run smooth-stream", output: "Tests  5 passed", approval: "运行 `pnpm vitest run smooth-stream`" },
      { say: "5 个用例全部通过。" },
    ],
  );

  // 出错。
  const c = history("p-site", "rt-codex", "排查 CI 偶发失败");
  void seed(
    c,
    "CI 上 e2e 偶尔超时，帮我看看",
    [
      { say: "先复现一下。\n" },
      { tool: "Bash", input: "pnpm e2e --repeat 5", output: "3 failed: timeout after 30000ms", fail: true, ms: 0 },
    ],
    { end: { status: "failed", reason: "Bash 退出码 1：3 个用例超时" } },
  );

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
