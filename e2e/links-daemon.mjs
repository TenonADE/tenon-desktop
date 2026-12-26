// 独立的测试进程。模拟助手读一个文件、改一个文件，再在回复里提到它们，用来检查点文件名打开面板。
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

if (!process.send || !process.env.TENON_HOME) throw new Error("Expected an isolated test daemon");
const { startDaemon } = await import(resolve("../daemon/dist/api/server.js"));
const { Items, tool } = await import(resolve("../daemon/dist/runtime/items.js"));

const reply = `改好了，说明在[使用文档](docs/guide.md#L30)，入口是 \`src/main.ts:2\`，也可以只写 \`main.ts\`。

运行 \`pnpm test src/main.ts\` 检查，\`Node.js\` 和 \`text/plain\` 不是文件，[官网](https://example.com/a.ts)也不是。`;

const before = "console.log(1);\n", after = "const name = \"Tenon\";\nconsole.log(name);\n";

function session(cwd, nativeSessionId = randomUUID()) {
  return {
    nativeSessionId,
    async *sendTurn(turn) {
      const items = new Items();
      const guide = join(cwd, "docs/guide.md"), main = join(cwd, "src/main.ts");
      yield items.put({ ...tool(turn.id + "-read", "read", "Read guide.md", null, "completed"), locations: [{ path: guide, line: 40 }] });
      mkdirSync(join(cwd, "src"), { recursive: true });
      writeFileSync(main, after);
      yield items.put({ ...tool(turn.id + "-edit", "edit", "Edit main.ts", null, "completed"), locations: [{ path: main }],
        content: [{ type: "diff", path: main, hunks: [{ oldStart: 1, newStart: 1, oldText: before, newText: after }], additions: 2, deletions: 1, truncated: false }] });
      const id = randomUUID();
      yield* items.text(id, "agentMessage", reply);
      yield items.put({ type: "agentMessage", id, status: "completed", text: reply });
      yield { type: "TurnEnded", status: "completed" };
    },
    async cancelTurn() {},
    async close() {},
  };
}

const daemon = await startDaemon({ builtins: resolve("../daemon/dist/builtins"), drivers: [{
  harness: "demo", accountId: "links", systemInstructions: true,
  capabilities: {
    resume: true, steer: false, sessionMcp: true, disableBuiltinTools: false,
    nativeRemoteExec: false, permissionRequest: false, subSessions: false, usageReport: false,
    reasoning: false, plan: false, planMode: false, subagents: false, fork: false,
    contextCompaction: false, imageInput: false, permissionModes: ["full-access"],
  },
  async startSession({ project }) { return session(project.path); },
  async resumeSession({ project }, id) { return session(project.path, id); },
}] });
process.once("SIGTERM", async () => {
  await daemon.close();
  process.disconnect();
});
process.once("disconnect", () => void daemon.close());
process.send("ready");
