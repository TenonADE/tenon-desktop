// 独立测试进程。仅模拟模型，委派、回执、交接和插件都走真实 daemon。
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import { setComputerName } from "./computer-name.mjs";
import { taskText } from "./task-text.mjs";

if (!process.send || !process.env.TENON_HOME) throw new Error("Expected an isolated test daemon");
// 同一台机器上起两个 daemon 时，用不同的电脑名区分。
setComputerName(process.env.E2E_DEVICE ?? "本机");
const { startDaemon } = await import(resolve("../daemon/dist/api/server.js"));
const { Items, tool: runtimeTool } = await import(resolve("../daemon/dist/runtime/items.js"));

const collaboration = process.argv.includes("--collaboration");
const { Client } = await import(resolve("../daemon/dist/api/client.js"));
const { paths } = await import(resolve("../daemon/dist/paths.js"));
const { call } = await import(resolve("../daemon/dist/mcp/server.js"));

async function answer(id, turn) {
  if (!collaboration) return taskText(turn.text).split("\n", 1)[0];
  const client = await Client.connect(paths().socket, { sessionId: id, runId: turn.runId });
  try {
    const tool = (name, args) => call(client, id, name, args);
    if (turn.replyFrom) return "已按回复继续";
    if (turn.references || turn.remoteReferences) {
      const sessionId = turn.references?.[0] ?? turn.remoteReferences[0].sessionId;
      const history = await tool("session_reference", { sessionId });
      if (turn.text.includes("帮我回复")) await tool("session_reference", { sessionId, text: "按第二个方案继续" });
      return "读到 " + history.messages.at(-1).text;
    }
    if (turn.text.endsWith("列出负责项目")) return (await tool("list_projects", {})).map(p => p.name).join("、");
    if (turn.text.endsWith("交给另一台电脑")) {
      const { id: projectId } = (await tool("list_projects", {})).find(p => p.computer);
      const { targets } = await tool("list_runtimes", { includeRemote: true, projectId });
      const { peerId: targetPeerId, runtime } = targets[0];
      await tool("delegate", { delegationId: "far", projectId, targetPeerId, targetRuntimeId: runtime.id, canDelegate: false, task: "检查移动端" });
      // 那个项目的记忆存在总管所在的电脑，按带电脑的编号读写。
      await tool("memory_item", { id: "release", op: "create", content: "先不发布", projectId });
      return "已交给另一台电脑";
    }
    if (turn.text.endsWith("交回结论")) {
      await tool("submit_topic", { conclusion: "官网先上线。", noEvidenceReason: "已和你确认" });
      return "已交回";
    }
    if (turn.text.endsWith("问我几件事")) {
      await tool("ask_questions", { questions: [
        { question: "域名用哪个？", title: "域名", options: [{ label: "沿用现在的", description: "不用迁移" }, { label: "换新的", description: "更好记，要做跳转" }] },
        { question: "什么时候切换？", title: "切换时间", options: [{ label: "周末", description: "访问少" }, { label: "工作日", description: "出问题有人处理" }] },
      ] });
      return "等你定";
    }
    // 回答提问卡时原样报出收到的全文。
    if (turn.text.startsWith("Q: ")) return "收到 " + JSON.stringify(turn.text);
    if (turn.text.endsWith("记录构建命令")) {
      await tool("memory_item", { id: "build", op: "create", content: "pnpm build" });
      return "已记录";
    }
    if (turn.text.endsWith("读取构建命令")) {
      const result = await tool("memory_search", { keyword: "build" });
      return JSON.parse(result.text)[0]?.lines[0] ?? "没有记忆";
    }
    return taskText(turn.text).split("\n").at(-1);
  } finally {
    client.close();
  }
}

function session(id, nativeSessionId = randomUUID()) {
  const closing = new AbortController();
  return {
    nativeSessionId,
    async *sendTurn(turn, callbacks) {
      // 告诉测试哪个对话开了一轮、Agent 收到了什么。
      process.send({ sessionId: id, text: turn.text });
      // 这样的任务等测试发来消息才做完。
      if (taskText(turn.text).endsWith("等通知再交回。")) await once(process, "message", { signal: closing.signal });
      if (turn.text.endsWith("检查两份配置")) {
        const lines = Array.from({ length: 48 }, (_, i) => `export const timeout${i + 1} = 30;\n`).join("");
        await Promise.all(["server.ts", "client.ts"].map(path => callbacks.requestPermission({
          prompt: "修改 " + path, tool: runtimeTool(path, "edit", "Edit", { path }), options: ["allowOnce", "allowSession", "deny"],
          grant: { decision: "allowSession", scope: "session", rules: [], acceptEdits: true },
          diffs: [{ type: "diff", path, additions: 48, deletions: 0, truncated: false,
            hunks: [{ oldStart: 1, newStart: 1, oldText: "", newText: lines }] }],
        })));
      }
      const items = new Items();
      const text = "完成：" + await answer(id, turn);
      const messageId = randomUUID();
      yield* items.text(messageId, "agentMessage", text);
      yield items.put({ type: "agentMessage", id: messageId, status: "completed", text });
      yield { type: "TurnEnded", status: "completed" };
    },
    async cancelTurn() {},
    async close() { closing.abort(); },
  };
}

const driver = (harness) => ({
  harness, accountId: "e2e",
  // 说明走系统提示，不混进要复述的消息。
  systemInstructions: true,
  capabilities: {
    resume: true, steer: false, sessionMcp: collaboration, disableBuiltinTools: false,
    nativeRemoteExec: false, permissionRequest: collaboration, subSessions: false, usageReport: false,
    reasoning: false, plan: false, planMode: false, subagents: false, fork: false,
    contextCompaction: false, imageInput: false,
    permissionModes: harness === "pi" ? ["full-access"] : ["approval-required", "auto"],
    defaultPermissionMode: harness === "pi" ? "full-access" : "auto",
  },
  async startSession(input) { return session(input.session.id); },
  async resumeSession(input, id) { return session(input.session.id, id); },
});

const worker = driver("worker");
// 首次探测由界面测试释放，委派触发的重试立即成功。
worker.discover = async signal => {
  worker.discover = async () => ({ models: [] });
  await once(process, "message", { signal });
  throw new Error("worker offline");
};
const daemon = await startDaemon(collaboration
  ? { drivers: [driver("lead"), driver("pi")], builtins: resolve("../daemon/dist/builtins") }
  : { drivers: [driver("lead"), worker] });
process.once("SIGTERM", async () => {
  await daemon.close();
  process.disconnect();
});
process.once("disconnect", () => void daemon.close());
process.send("ready");
