// 第 1 步和首页提示怎么分组、该做什么、失败写哪一行。
import type { Runtime } from "@tenonade/protocol";
import { expect, it } from "vitest";
import { agentRows, agentStage, failureReason, type Install } from "./agent-setup";

const runtimes = (statuses: Record<string, Runtime["discoveryStatus"]>) => Object.entries(statuses).map(([harness, discoveryStatus]): Runtime => ({
  type: "Runtime", id: harness, deviceId: "d", harness, accountId: "default", models: [], capabilities: {} as Runtime["capabilities"], discoveryStatus,
}));
const names = (rows: { name: string }[]) => rows.map(({ name }) => name);
const stage = (statuses: Record<string, Runtime["discoveryStatus"]>) => {
  const { main, more } = agentRows(runtimes(statuses), true, {});
  return agentStage([...main, ...more]);
};
const failed: Install = { phase: "failed", method: "script", alternatives: true, reason: "network" };

it("Codex 和 Claude Code 总是列出，其他没装的收起，正在装或没装成的仍直接列出", () => {
  const list = runtimes({ pi: "not-installed", grok: "failed", cursor: "not-installed", claude: "not-installed", agy: "ready", codex: "not-installed" });
  const plain = agentRows(list, true, {});
  expect(names(plain.main)).toEqual(["Codex", "Claude Code", "Antigravity", "Grok"]);
  expect(names(plain.more)).toEqual(["Cursor", "Pi"]);
  const busy = agentRows(list, true, { pi: { phase: "running", method: "npm", alternatives: true }, cursor: failed });
  expect(names(busy.main)).toEqual(["Codex", "Claude Code", "Antigravity", "Cursor", "Grok", "Pi"]);
  expect(busy.more).toEqual([]);
});

it("没读到列表时写检测中，不当成没装", () => {
  expect(agentRows([], false, {}).main.map(({ status }) => status)).toEqual(["discovering", "discovering"]);
  expect(agentStage(agentRows([], false, {}).main)).toBeUndefined();
  expect(agentStage(agentRows([], true, {}).main)).toBe("install");
});

it("安装失败后自己装好了，不再提那次失败", () => {
  expect(agentRows(runtimes({ codex: "not-installed" }), true, { codex: failed }).main[0]!.install).toBe(failed);
  expect(agentRows(runtimes({ codex: "not-logged-in" }), true, { codex: failed }).main[0]!.install).toBeUndefined();
});

it("有能用的优先，其次去登录，都没装才去安装，检测失败的不算没装", () => {
  expect(stage({ codex: "ready", claude: "discovering" })).toBe("ready");
  expect(stage({ codex: "not-logged-in", claude: "discovering" })).toBeUndefined();
  expect(stage({ codex: "not-logged-in", claude: "failed" })).toBe("login");
  expect(stage({ codex: "not-installed", claude: "not-installed" })).toBe("install");
  expect(stage({ codex: "failed", claude: "not-installed" })).toBeUndefined();
});

it("失败原因取第一行报错，没有就取最后一行", () => {
  expect(failureReason("npm error code EACCES\nnpm error A complete log of this run can be found in: x")).toBe("npm error code EACCES");
  expect(failureReason("Downloading\n安装超过 20 分钟，已停止\n")).toBe("安装超过 20 分钟，已停止");
  expect(failureReason()).toBeUndefined();
});
