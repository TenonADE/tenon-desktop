// 独立测试进程。仅模拟模型，委派、回执、交接和插件都走真实 daemon。
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";

if (!process.send || !process.env.TENON_HOME) throw new Error("Expected an isolated test daemon");
const { startDaemon } = await import(resolve("../daemon/dist/api/server.js"));
const { Items } = await import(resolve("../daemon/dist/runtime/items.js"));

const collaboration = process.argv.includes("--collaboration");
const { Client } = await import(resolve("../daemon/dist/api/client.js"));
const { paths } = await import(resolve("../daemon/dist/paths.js"));
const { call } = await import(resolve("../daemon/dist/mcp/server.js"));

async function answer(id, turn) {
  if (!collaboration) return turn.text.split("\n", 1)[0];
  const client = await Client.connect(paths().socket, { sessionId: id, runId: turn.runId });
  try {
    const tool = (name, args) => call(client, id, name, args);
    if (turn.replyFrom) return "已按回复继续";
    if (turn.references) {
      const sessionId = turn.references[0];
      const history = await tool("session_reference", { sessionId });
      if (turn.text.includes("帮我回复")) await tool("session_reference", { sessionId, text: "按第二个方案继续" });
      return "读到 " + history.messages.at(-1).text;
    }
    if (turn.text.endsWith("列出负责项目")) return (await tool("list_projects", {})).map(p => p.name).join("、");
    if (turn.text.endsWith("记录构建命令")) {
      await tool("memory_item", { id: "build", op: "create", content: "pnpm build" });
      return "已记录";
    }
    if (turn.text.endsWith("读取构建命令")) {
      const result = await tool("memory_search", { keyword: "build" });
      return JSON.parse(result.text)[0]?.lines[0] ?? "没有记忆";
    }
    return turn.text.split("\n").at(-1);
  } finally {
    client.close();
  }
}

function session(id, nativeSessionId = randomUUID()) {
  return {
    nativeSessionId,
    async *sendTurn(turn) {
      const items = new Items();
      const text = "完成：" + await answer(id, turn);
      const messageId = randomUUID();
      yield* items.text(messageId, "agentMessage", text);
      yield items.put({ type: "agentMessage", id: messageId, status: "completed", text });
      yield { type: "TurnEnded", status: "completed" };
    },
    async cancelTurn() {},
    async close() {},
  };
}

const driver = (harness) => ({
  harness, accountId: "e2e",
  // 说明走系统提示，不混进要复述的消息。
  systemInstructions: true,
  capabilities: {
    resume: true, steer: false, sessionMcp: collaboration, disableBuiltinTools: false,
    nativeRemoteExec: false, permissionRequest: false, subSessions: false, usageReport: false,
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
