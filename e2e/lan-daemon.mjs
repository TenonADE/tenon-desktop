// 独立的测试进程。只有 Runtime 是模拟的，连接、审批与事件日志都经实际 daemon。
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

if (!process.send || !process.env.TENON_HOME) throw new Error("Expected an isolated test daemon");
const { startDaemon } = await import(resolve("../daemon/dist/api/server.js"));

function session(nativeSessionId = randomUUID()) {
  return {
    nativeSessionId,
    async *sendTurn(turn, callbacks) {
      const toolCallId = turn.id;
      yield { type: "ToolStarted", toolCallId, name: "Read", input: "README.md" };
      const decision = await callbacks.requestPermission({ toolCallId, prompt: "允许读取远端项目的 README.md 吗？" });
      const success = decision === "allow";
      yield { type: "ToolFinished", toolCallId, success, output: success ? "pnpm dev" : "" };
      const text = success ? "在远端项目目录运行 `pnpm dev` 即可启动开发服务器。" : "已取消读取。";
      const messageId = randomUUID();
      yield { type: "TextDelta", messageId, delta: text };
      yield { type: "MessageFinal", messageId, role: "assistant", text };
      yield { type: "TurnEnded", status: "completed" };
    },
    async cancelTurn() {},
    async close() {},
  };
}

const daemon = await startDaemon({ drivers: [{
  harness: "demo", accountId: "lan",
  capabilities: {
    resume: true, steer: false, sessionMcp: false, disableBuiltinTools: false,
    nativeRemoteExec: false, permissionRequest: true, subSessions: false, usageReport: false,
  },
  async startSession() { return session(); },
  async resumeSession(_, id) { return session(id); },
}] });
process.once("SIGTERM", async () => {
  await daemon.close();
  process.disconnect();
});
process.once("disconnect", () => void daemon.close());
process.send("ready");
