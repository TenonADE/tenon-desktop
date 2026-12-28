// 独立的测试进程。只有 Runtime 是模拟的，连接、审批与事件日志都经实际 daemon。
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

if (!process.send || !process.env.TENON_HOME) throw new Error("Expected an isolated test daemon");
const { startDaemon } = await import(resolve("../daemon/dist/api/server.js"));
const { Items, tool } = await import(resolve("../daemon/dist/runtime/items.js"));

function session(nativeSessionId = randomUUID()) {
  return {
    nativeSessionId,
    async *sendTurn(turn, callbacks) {
      const items = new Items();
      const call = { ...tool(turn.id, "read", "Read README.md", { file_path: "README.md" }, "pending"),
        locations: [{ path: "README.md" }] };
      yield items.put(call);
      const decision = await callbacks.requestPermission({
        prompt: "允许读取远端项目的 README.md 吗？", tool: call, options: ["allowOnce", "deny"],
      });
      const success = decision === "allowOnce";
      yield items.put(success
        ? { ...call, status: "completed", content: [{ type: "markdown", text: "pnpm dev" }] }
        : { ...call, status: "failed" });
      const text = success ? "在远端项目目录运行 `pnpm dev` 即可启动开发服务器。" : "已取消读取。";
      const messageId = randomUUID();
      yield* items.text(messageId, "agentMessage", text);
      yield items.put({ type: "agentMessage", id: messageId, status: "completed", text });
      yield { type: "TurnEnded", status: "completed" };
    },
    async cancelTurn() {},
    async close() {},
  };
}

const daemon = await startDaemon({ builtins: process.env.TENON_E2E_BUILTINS, drivers: [{
  harness: "demo", accountId: "lan",
  // 说明走系统提示，不混进要复述的消息。
  systemInstructions: true,
  capabilities: {
    resume: true, steer: false, sessionMcp: !!process.env.TENON_E2E_MODELS, disableBuiltinTools: false,
    nativeRemoteExec: false, permissionRequest: true, subSessions: false, usageReport: false,
    reasoning: false, plan: false, planMode: false, subagents: false, fork: false,
    contextCompaction: false, imageInput: false, permissionModes: ["approval-required"],
  },
  ...(process.env.TENON_E2E_MODELS && { discover: async () => ({ models: [{ id: "small", label: "Small", optionDescriptors: [] }] }) }),
  async startSession() { return session(); },
  async resumeSession(_, id) { return session(id); },
}] });
process.once("SIGTERM", async () => {
  await daemon.close();
  process.disconnect();
});
process.once("disconnect", () => void daemon.close());
process.send("ready");
