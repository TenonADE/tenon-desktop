// 独立的测试进程，模拟跨机委派的一端（参数 lead 为发起机，worker 为目标机）。只有 Runtime 是模拟的，
// 配对、授权、委派、回执和审批都经实际 daemon。只模拟电脑名，两端的设备 ID 由各自的数据目录生成。
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { setComputerName } from "./computer-name.mjs";
import { taskText } from "./task-text.mjs";

const role = process.argv[2];
// 带上内置插件，供启用 Domo 的用例使用。
const builtins = process.argv.includes("--builtins") ? resolve("../daemon/dist/builtins") : undefined;
if (!process.send || !process.env.TENON_HOME || !process.env.E2E_DEVICE || !["lead", "worker"].includes(role)) {
  throw new Error("Expected an isolated test daemon");
}
setComputerName(process.env.E2E_DEVICE);
const { startDaemon } = await import(resolve("../daemon/dist/api/server.js"));
const { Items, tool } = await import(resolve("../daemon/dist/runtime/items.js"));

function session(nativeSessionId = randomUUID()) {
  return {
    nativeSessionId,
    async *sendTurn(turn, callbacks) {
      const items = new Items();
      const first = taskText(turn.text).trim().split("\n", 1)[0];
      let suffix = "";
      // 目标机上含“需要审批”的轮次先请求审批，再问一个密文口令。原文只留在目标机。
      if (role === "worker" && turn.text.includes("需要审批")) {
        const call = { ...tool(turn.id + "-read", "read", "Read README.md", { file_path: "README.md" }), locations: [{ path: "README.md" }] };
        const decision = await callbacks.requestPermission({
          prompt: "允许读取 B 机的 README.md 吗？", tool: call, options: ["allowOnce", "deny"],
        });
        yield items.put({ ...call, status: decision === "allowOnce" ? "completed" : "failed" });
        const { text } = await callbacks.askQuestion({
          tool: tool(turn.id + "-ask", "other", "口令", null), prompt: "请输入部署口令",
          secret: true, multiSelect: false, allowFreeText: true, options: [],
        });
        suffix = text ? "（已收到口令）" : "（未收到口令）";
      }
      const text = "完成：" + first + suffix;
      const messageId = randomUUID();
      yield* items.text(messageId, "agentMessage", text);
      yield items.put({ type: "agentMessage", id: messageId, status: "completed", text });
      yield { type: "TurnEnded", status: "completed" };
    },
    async cancelTurn() {},
    async close() {},
  };
}

const daemon = await startDaemon({ builtins, drivers: [{
  harness: role, accountId: "e2e",
  // 说明走系统提示，不混进要复述的消息。
  systemInstructions: true,
  capabilities: {
    resume: true, steer: false, sessionMcp: !!builtins, disableBuiltinTools: false,
    nativeRemoteExec: false, permissionRequest: true, subSessions: false, usageReport: false,
    reasoning: false, plan: false, planMode: false, subagents: false, fork: false,
    contextCompaction: false, imageInput: false,
    // 发起会话的权限必须可判定，目标机受托会话按协作档取 auto。
    permissionModes: role === "lead" ? ["approval-required", "auto", "full-access"] : ["approval-required", "auto"],
    ...(role === "lead" ? { defaultPermissionMode: "full-access" } : {}),
  },
  async startSession() { return session(); },
  async resumeSession(_, id) { return session(id); },
  async listCommands() {
    return [{ source: "skill", name: "local", text: "/local" }];
  },
  async listHostedCommands() {
    return [{ source: "skill", name: "review", text: "/review", description: "检查项目改动" }];
  },
  async openRemote(_, __, id) { return session(id); },
}] });
process.once("SIGTERM", async () => {
  await daemon.close();
  process.disconnect();
});
process.once("disconnect", () => void daemon.close());
process.send("ready");
