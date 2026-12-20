// 独立的测试进程。两个模拟 Runtime 直接回复首行输入，委派、回执与交接都经实际 daemon。
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

if (!process.send || !process.env.TENON_HOME) throw new Error("Expected an isolated test daemon");
const { startDaemon } = await import(resolve("../daemon/dist/api/server.js"));
const { Items } = await import(resolve("../daemon/dist/runtime/items.js"));

function session(nativeSessionId = randomUUID()) {
  return {
    nativeSessionId,
    async *sendTurn(turn) {
      const items = new Items();
      const text = "完成：" + turn.text.split("\n", 1)[0];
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
  capabilities: {
    resume: true, steer: false, sessionMcp: false, disableBuiltinTools: false,
    nativeRemoteExec: false, permissionRequest: false, subSessions: false, usageReport: false,
    reasoning: false, plan: false, planMode: false, subagents: false, fork: false,
    contextCompaction: false, imageInput: false, permissionModes: ["approval-required", "auto"],
  },
  async startSession() { return session(); },
  async resumeSession(_, id) { return session(id); },
});

const daemon = await startDaemon({ drivers: [driver("lead"), driver("worker")] });
process.once("SIGTERM", async () => {
  await daemon.close();
  process.disconnect();
});
process.once("disconnect", () => void daemon.close());
process.send("ready");
