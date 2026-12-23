import type { PluginInfo, PluginManifest } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { emptySlice } from "../state/session-reducer";
import { applyPlugins, bindableIds, bindingBlocked, contributionRows, coordinatorPlugin, fieldDefault, manageProjects, superAgent, superAgentMemory, toggleBinding } from "./plugins";

/** 声明了全部贡献种类的清单。 */
const FULL: PluginManifest = {
  id: "full", name: "Full", version: "1.0.0", api: 1, entry: "dist/main.mjs",
  contributes: {
    workspaceProvider: true,
    turnHooks: ["starting", "ending"],
    peer: true,
    coordinator: true,
    sessionMessages: true,
    usageHistory: true,
    contextRefresh: true,
    session: {
      instructions: "【说明】只做交代的事。",
      tools: [
        { name: "tool_a", description: "工具甲", inputSchema: { type: "object" } },
        { name: "tool_b", description: "工具乙", inputSchema: { type: "object" } },
      ],
    },
    commands: [{ name: "check", description: "核对改动", prompt: "Check the changes." }],
    actions: [{ id: "go", title: "执行", fields: [{ id: "x", title: "参数", type: "text" }] }],
    panels: [{ id: "queue", title: { zh: "队列", en: "Queue" }, icon: "inbox", kind: "native" }, { id: "files", title: "文件", icon: "file", kind: "web", entry: "ui/index.html" }],
    pages: [{ id: "board", title: "看板", icon: "table", kind: "native" }],
    cards: [{ id: "usage", title: "用量", icon: "gauge" }],
    openers: [{ accepts: ["file", "diff"], panel: "files" }],
  },
};

const info = (manifest: PluginManifest, status: PluginInfo["status"] = "disabled"): PluginInfo =>
  ({ type: "PluginInfo", manifest, enabled: status !== "disabled", peer: false, status });

describe("contributionRows", () => {
  it("逐项列出全部贡献，每个工具单独一行", () => {
    expect(contributionRows(FULL).map((row) => row.label)).toEqual([
      "工作区提供者",
      "轮次钩子：轮次开始前、轮次结束前",
      "跨电脑通道",
      "协调角色",
      "向绑定任务发消息",
      "查看用量",
      "总管整理对话时带上内容",
      "任务说明",
      "任务工具 tool_a",
      "任务工具 tool_b",
      "命令 /full:check",
      "面板「队列」",
      "面板「文件」",
      "整页「看板」",
      "任务概览卡片「用量」",
      "用「文件」打开文件、改动",
      "动作「执行」",
    ]);
    expect(contributionRows(FULL).find((row) => row.label === "任务说明")?.detail).toBe("【说明】只做交代的事。");
  });

  it("没有贡献时为空", () => {
    expect(contributionRows({ ...FULL, contributes: {} })).toEqual([]);
  });
});

describe("applyPlugins", () => {
  it("列表整体替换，单项按 ID 原位替换或追加，省略 plugin 表示移除", () => {
    const a = info({ ...FULL, id: "a" });
    const b = info({ ...FULL, id: "b" });
    let plugins = applyPlugins([], { type: "PluginList", plugins: [a, b] });
    const running = info({ ...FULL, id: "a" }, "running");
    plugins = applyPlugins(plugins, { type: "PluginUpdated", pluginId: "a", plugin: running });
    expect(plugins).toEqual([running, b]);
    const c = info({ ...FULL, id: "c" });
    plugins = applyPlugins(plugins, { type: "PluginUpdated", pluginId: "c", plugin: c });
    expect(plugins.map((plugin) => plugin.manifest.id)).toEqual(["a", "b", "c"]);
    expect(applyPlugins(plugins, { type: "PluginUpdated", pluginId: "b" }).map((plugin) => plugin.manifest.id)).toEqual(["a", "c"]);
  });
});

describe("会话绑定", () => {
  const session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {} } as const;
  const idle = { ...emptySlice("s"), session };

  it("只能在轮次之间修改", () => {
    expect(bindingBlocked(idle)).toBeUndefined();
    expect(bindingBlocked({ ...idle, activeTurnId: "t1" })).toBe("这一轮结束后才能修改");
    expect(bindingBlocked({ ...idle, sending: true })).toBe("这一轮结束后才能修改");
    expect(bindingBlocked({ ...idle, session: { ...session, readOnly: true } })).toBe("只读任务不能绑定插件");
    expect(bindingBlocked(emptySlice("s"))).toBeDefined();
  });

  it("绑定只增减对应插件", () => {
    const bound = toggleBinding(toggleBinding([], "a", true), "b", true);
    expect(bound).toEqual([{ pluginId: "a" }, { pluginId: "b" }]);
    expect(toggleBinding(bound, "a", false)).toEqual([{ pluginId: "b" }]);
  });

  it("总管增减负责的项目时保留记忆绑定", () => {
    const bound = [{ pluginId: "super-agent", projectIds: ["p"] as [string] }, { pluginId: "memory" }];
    const added = manageProjects(bound, "super-agent", "p", ["p", "q"]);
    expect(added).toEqual([{ pluginId: "super-agent", projectIds: ["p", "q"] }, { pluginId: "memory" }]);
    expect(manageProjects(added, "super-agent", "p", ["p"])).toEqual(bound);
  });

  it("改本机项目时保留其他电脑上的项目，都取消后不留空列表", () => {
    const remote = { peerId: "b", projectId: "p" };
    const added = manageProjects([{ pluginId: "super-agent" }], "super-agent", "p", ["p"], [remote]);
    expect(manageProjects(added, "super-agent", "p", ["p", "q"])).toEqual([{ pluginId: "super-agent", projectIds: ["p", "q"], remoteProjects: [remote] }]);
    expect(manageProjects(added, "super-agent", "p", ["p"], [])).toEqual([{ pluginId: "super-agent", projectIds: ["p"] }]);
  });
});

describe("bindableIds", () => {
  const plugin = (id: string, workspaceProvider?: boolean): PluginInfo => ({
    type: "PluginInfo", enabled: true, peer: false, status: "running",
    manifest: { ...FULL, id, contributes: workspaceProvider ? { workspaceProvider } : {} },
  });

  it("排除工作区提供者，保留已绑定但本机没有的插件", () => {
    const plugins = [plugin("a"), plugin("provider", true), plugin("b")];
    expect(bindableIds(plugins, [{ pluginId: "b" }, { pluginId: "gone" }])).toEqual(["a", "b", "gone"]);
  });

  it("支持对所有任务生效的插件，只在关着时单独打开", () => {
    const memory: PluginInfo = { ...plugin("memory"), builtin: true };
    expect(bindableIds([{ ...memory, autoBind: true }], [])).toEqual([]);
    expect(bindableIds([{ ...memory, autoBind: false }], [])).toEqual(["memory"]);
    expect(superAgentMemory([{ ...memory, autoBind: true }])).toBeUndefined();
    expect(superAgentMemory([{ ...memory, autoBind: false }])?.manifest.id).toBe("memory");
  });
});

describe("协调角色", () => {
  const plugin = (id: string, coordinator: boolean, enabled: boolean): PluginInfo => ({
    type: "PluginInfo", enabled, peer: false, status: enabled ? "running" : "disabled",
    manifest: { ...FULL, id, contributes: { coordinator: coordinator || undefined } },
  });
  const bindings = [{ pluginId: "boss" }, { pluginId: "second" }, { pluginId: "plain" }];

  it("插件名不是 super-agent 也能识别协调插件，多个时取第一个已启用的，都没启用取第一个", () => {
    const off = plugin("boss", true, false);
    const on = plugin("second", true, true);
    const plain = plugin("plain", false, true);
    expect(coordinatorPlugin([plain, off, on])).toBe(on);
    expect(coordinatorPlugin([plain, off])).toBe(off);
    expect(coordinatorPlugin([plain])).toBeUndefined();
  });

  it("绑定协调插件的任务算总管：已停用仍算，查不到绑定的插件不算也不报错", () => {
    const plugins = [plugin("boss", true, false), plugin("second", true, true), plugin("plain", false, true)];
    expect(superAgent(bindings, plugins)).toEqual({ pluginId: "boss" });
    expect(superAgent(bindings, [])).toBeUndefined();
    expect(superAgent([{ pluginId: "plain" }], plugins)).toBeUndefined();
    expect(superAgent(undefined, plugins)).toBeUndefined();
  });
});

describe("fieldDefault", () => {
  it("文本为空，布尔为否，枚举取第一项，选择器等用户选", () => {
    expect(fieldDefault({ id: "t", title: "t", type: "text" })).toBe("");
    expect(fieldDefault({ id: "b", title: "b", type: "boolean" })).toBe(false);
    expect(fieldDefault({ id: "e", title: "e", type: "enum", options: ["x", "y"] })).toBe("x");
    expect(fieldDefault({ id: "s", title: "s", type: "selector", source: "session" })).toBe("");
  });
});
