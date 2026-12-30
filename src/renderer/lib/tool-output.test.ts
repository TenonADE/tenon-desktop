import type { ToolItem } from "@tenonade/protocol";
import { describe, expect, it, vi } from "vitest";
import { applyLanguage } from "../i18n";
import { stepText, summarizeSteps } from "./steps";
import { fixture } from "./mock/fixtures";
import { diffText, toolSections } from "./tool-output";

const lastTool = (name: string): ToolItem =>
  fixture(name).flatMap((event) => (event.type === "ItemUpdated" && event.item.type === "tool" ? [event.item] : [])).at(-1)!;

describe("toolSections", () => {
  it("仅在支持取图的电脑上为成功读图提供详情，内嵌图片保留实际下标", () => {
    const path = "/tmp/shot.png";
    const read: ToolItem = { type: "tool", kind: "read", id: "i", title: "image_view", turnId: "t",
      rawInput: path, status: "completed", locations: [{ path }], content: [] };
    expect(toolSections(read)).toEqual([]);
    expect(toolSections({ ...read, status: "failed" }, true)).toEqual([]);
    expect(toolSections(read, true)).toEqual([{ type: "image", itemId: "i", name: "shot.png" }]);
    expect(toolSections({ ...read, content: [{ type: "markdown", text: "说明" },
      { type: "ref", uri: "tenon-image:1", mimeType: "image/png", title: "插图" }] }, true))
      .toEqual([{ type: "run", output: "说明" }, { type: "image", itemId: "i", name: "插图", contentIndex: 1 }]);
  });

  const rawInput = { op: "update", id: "sidebar", projectId: "/projects/demo", content: "左侧栏默认宽度 308 px。\n保留已有宽度。" };
  const receipt = { type: "markdown" as const, text: JSON.stringify({ type: "PluginToolResult", text: '{"id":"sidebar","op":"update"}' }) };
  const memory: ToolItem = {
    type: "tool", id: "m", turnId: "t", status: "completed", kind: "other", title: "tenon / memory_item",
    rawInput, locations: [], content: [receipt],
  };

  it("Tenon 写入和更新记忆时显示这次的正文与条目，不展示成功回执", () => {
    expect(toolSections(memory)).toEqual([{ type: "memory", id: "sidebar", text: rawInput.content, projectId: rawInput.projectId }]);
    for (const title of ["mcp__tenon__memory_item", "tenon__memory_item"]) {
      expect(toolSections({ ...memory, title, rawInput: { op: "create", id: "note", content: "一条记忆" } }))
        .toEqual([{ type: "memory", id: "note", text: "一条记忆" }]);
    }
  });

  it("读取结果形状不对、非 Tenon 工具、缺少失败原因或参数时保留原文", () => {
    for (const item of [{ ...memory, rawInput: { ...rawInput, op: "read" } }, { ...memory, title: "other / memory_item" },
      { ...memory, status: "failed" as const }, { ...memory, rawInput: null }]) {
      expect(toolSections(item)).toEqual([{ type: "run", output: receipt.text }]);
    }
  });

  it("中转预览在首尾两段之间单独标明省略，完整的 1024 个字符不插入标记", () => {
    const start = "🦊".repeat(512), end = "尾".repeat(512);
    const tool = { ...lastTool("execute"), output: start + end, content: [] };
    expect(toolSections(tool)[0]).toMatchObject({ output: start + end });
    expect(toolSections({ ...tool, outputTruncated: true })[0]).toMatchObject({ output: start + "\n…\n" + end });
  });

  it("命令和输出合成一段，去掉外壳，退出码为 0 时不给，引用另成一段", () => {
    expect(toolSections(lastTool("execute"))).toMatchObject([
      { type: "run", command: "pnpm test", cwd: "/projects/demo", output: "Running tests\n2 passed" },
      { type: "link", link: { title: "测试报告", uri: "file:///projects/demo/report.html" } },
    ]);
    const failed: ToolItem = { ...lastTool("execute"), command: "zsh -lc 'set -e\nls'", output: "", exitCode: 2, content: [{ type: "markdown", text: "用户拒绝执行" }] };
    expect(toolSections(failed)).toEqual([{ type: "run", command: "set -e\nls", cwd: "/projects/demo", output: "用户拒绝执行", exitCode: 2 }]);
    expect(toolSections(lastTool("execute"))[0]).not.toHaveProperty("exitCode");
  });

  it("diff 按段落显示增删行，带新旧文件的行号", () => {
    const [section] = toolSections(lastTool("edit"));
    if (section?.type !== "diff") throw new Error("应为改动");
    expect(section.diff).toMatchObject({ path: "README.md", additions: 3, deletions: 2 });
    expect(diffText(section.diff)).toBe("-# Demo\n+# Tenon\n+\n@@ -11 +12 @@\n-npm test\n+pnpm test");
  });

  it("没有 hunk 时把新旧全文各当成一段", () => {
    expect(diffText({ type: "diff", path: "a", oldText: "x\n", newText: "y\n", hunks: [], additions: 1, deletions: 1, truncated: false })).toBe("-x\n+y");
  });
});

describe("Tenon 工具的标题与展开内容", () => {
  const call = (name: string, rawInput: ToolItem["rawInput"], result: unknown = { type: "Ok" }): ToolItem => ({
    type: "tool", id: "m", turnId: "t", kind: "other", status: "completed", title: "tenon / " + name, rawInput, locations: [],
    content: [{ type: "markdown", text: typeof result === "string" ? result : JSON.stringify(result) }],
  });
  const plugin = (result: unknown) => ({ type: "PluginToolResult", text: JSON.stringify(result) });

  it("读取记忆和搜索匹配行，标题补充不带入摘要", () => {
    const read = call("memory_item", { id: "logs", op: "read" }, plugin({ id: "logs", content: "记录日志" }));
    expect(stepText(read)).toBe("查看记忆 logs");
    expect(toolSections(read)).toEqual([{ type: "memory", id: "logs", text: "记录日志" }]);
    const search = call("memory_search", { keyword: "日志" }, plugin([{ id: "debug", lines: ["记录日志", "查看日志"] }]));
    expect(stepText(search)).toBe("搜索记忆 “日志” · 1 条");
    expect(toolSections(search)).toEqual([{ type: "list", rows: [{ title: "debug", text: "记录日志\n查看日志" }] }]);
    expect(summarizeSteps([read, search]).groups).toEqual([{ action: "other", count: 2, text: "查看记忆 · 搜索记忆" }]);
    expect(stepText({ ...search, status: "running", content: [] })).toBe("搜索记忆 “日志”");
  });

  it("空列表只有标题，搜索保留关键词", () => {
    const search = call("memory_search", { keyword: "日志" }, []);
    expect(stepText(search)).toBe("搜索记忆 “日志” · 没有找到");
    const empty = call("list_sessions", {}, { sessions: [] });
    expect(stepText(empty)).toBe("查看对话列表 没有内容");
    for (const item of [search, empty, call("task", { op: "list" }, plugin({ versions: [] }))]) expect(toolSections(item)).toEqual([]);
  });

  it("Agent 统计可用数，列出额度、电脑名、不可用原因和搭档", () => {
    const codex = { harness: "codex", quota: { windows: [{ label: "5h", usedRatio: 0.42 }] } };
    const result = { peers: [{ peerId: "a", name: "Mini" }], targets: [
      { runtime: codex, peerId: "a" }, { runtime: { harness: "pi", discoveryStatus: "not-installed" }, peerId: "a" },
    ], partners: [{ name: "代码审查", instructions: "不要展示" }] };
    const item = call("list_runtimes", {}, result);
    expect(stepText(item)).toBe("查看可用的 Agent 1 个可用");
    expect(toolSections(item)).toEqual([{ type: "list", rows: [
      { harness: "codex", text: "Mini · 5h 已用 42%" }, { harness: "pi", text: "Mini · 未安装" }, { title: "代码审查", text: "搭档" },
    ] }]);
  });

  it("额度按时长翻译，同一时长保留模型名，只有组间用间隔号", () => {
    const item = call("list_runtimes", {}, { runtimes: [
      { harness: "codex", quota: { windows: [
        { label: "codex · 5 hours", durationMinutes: 300, usedRatio: 0.28 },
        { label: "codex · Weekly", durationMinutes: 10080, usedRatio: 0.47 },
        { label: "每日", durationMinutes: 1440, usedRatio: 0.12 },
      ] } },
      { harness: "agy", quota: { windows: [
        { label: "Gemini · 5 hours", durationMinutes: 300, usedRatio: 0.13 },
        { label: "Claude · 5 hours", durationMinutes: 300, usedRatio: 0.36 },
        { label: "Gemini · Weekly", durationMinutes: 10080, usedRatio: 0.44 },
        { label: "Claude · Weekly", durationMinutes: 10080, usedRatio: 0.57 },
      ] } },
    ] });
    expect(toolSections(item)).toMatchObject([{ rows: [
      { text: "5 小时额度 已用 28% · 每周额度 已用 47% · 每日 已用 12%" },
      { text: "Gemini 5 小时额度 已用 13% · Claude 5 小时额度 已用 36% · Gemini 每周额度 已用 44% · Claude 每周额度 已用 57%" },
    ] }]);
  });

  it("收起的摘要不解析大返回，展开后标题与正文共享解析结果", () => {
    const item = call("list_runtimes", {}, { runtimes: [{ harness: "codex", models: ["a".repeat(32000)] }] });
    const parse = vi.spyOn(JSON, "parse");
    try {
      summarizeSteps([item]);
      expect(parse).not.toHaveBeenCalled();
      expect(stepText(item)).toContain("1 个可用");
      toolSections(item);
      stepText(item);
      expect(parse).toHaveBeenCalledTimes(1);
    } finally {
      parse.mockRestore();
    }
  });

  it("项目显示电脑与不可用状态，切换语言时更新缓存中的标题和状态", () => {
    const item = call("list_projects", {}, [{ id: "p", name: "Tenon", computer: "Mini", unavailable: "offline" }]);
    expect(stepText(item)).toBe("查看项目 1 条");
    expect(toolSections(item)).toEqual([{ type: "list", rows: [{ title: "Tenon", text: "Mini · 离线" }] }]);
    try {
      applyLanguage({ preference: "en", locale: "en" });
      expect(stepText(item)).toBe("List projects 1 item");
      expect(toolSections(item)).toMatchObject([{ rows: [{ text: "Mini · Offline" }] }]);
    } finally {
      applyLanguage({ preference: "system", locale: "zh" });
    }
  });

  it("提交只显示有值的段落，关闭任务从插件回执取已有标题和要求", () => {
    const submission = call("submit_result", { outcome: "partial", summary: "通过", openIssues: ["待复核"], decision: "发布吗" });
    expect(stepText(submission)).toBe("提交结果 只做完一部分");
    expect(toolSections(submission)).toMatchObject([{ text: "通过" }, { label: "遗留问题", text: "待复核" }, { label: "需要你决定", text: "发布吗" }]);
    const topic = call("submit_topic", { conclusion: "选甲", evidence: ["更快"], openIssues: [], files: ["a.md", "b.ts"] });
    expect(toolSections(topic)).toMatchObject([{ text: "选甲" }, { label: "依据", text: "更快" }, { label: "文件", text: "a.md\nb.ts" }]);
    const task = call("task", { op: "close" }, plugin({ title: "审查", request: "核对发布范围", decision: "确认版本", closed: true }));
    expect(stepText(task)).toBe("结束任务 审查");
    expect(toolSections(task)).toMatchObject([{ text: "核对发布范围" }, { text: "确认版本" }]);
  });

  it("一次记下几件任务时逐件列出，取消和旧版本的写入照样认得", () => {
    const tasks: Record<string, string>[] = [{ title: "相册花屏", request: "先查原因" }, { title: "发布", request: "等修完再发", decision: "发测试版还是正式版" }];
    const add = call("task", { op: "add", tasks }, plugin({ tasks: [] }));
    expect(stepText(add)).toBe("记下任务 相册花屏，发布");
    const text = "- 相册花屏 · 先查原因\n- 发布 · 等修完再发 · 需要你决定: 发测试版还是正式版";
    expect(toolSections(add)).toMatchObject([{ text }]);
    const topic = call("submit_topic", { conclusion: "选甲", noEvidenceReason: "只是讨论", tasks });
    expect(toolSections(topic)).toMatchObject([{ text: "选甲" }, { label: "依据", text: "只是讨论" }, { label: "后续任务", text }]);
    expect(stepText(call("task", { op: "cancel", taskId: "t1" }, plugin({ title: "审查" })))).toBe("取消任务 审查");
    expect(stepText(call("task", { op: "upsert", title: "审查" }, plugin({ title: "审查" })))).toBe("记录任务 审查");
  });

  it("删除、批准和专用卡片只显示一句话", () => {
    const remove = call("memory_item", { op: "delete", id: "debug" }, plugin({ op: "delete", id: "debug" }));
    const approve = call("approve", { approvalId: "internal", reason: "只读操作" });
    expect(stepText(remove)).toBe("删除记忆 debug");
    expect(stepText(approve)).toBe("批准任务的请求 只读操作");
    for (const item of [remove, approve, call("propose_topics", {}), call("ask_questions", {}), call("cancel", { sessionId: "s" })]) {
      expect(toolSections(item)).toEqual([]);
    }
  });

  it("失败时只显示错误消息", () => {
    for (const error of [{ type: "CommandError", code: "Denied" }, { code: "ToolError" }]) {
      const item = { ...call("send_message", { text: "不能当成功消息展示" }, { ...error, message: "Permission denied" }), status: "failed" as const };
      expect(stepText(item)).toBe("给对话发消息 没有发出");
      expect(toolSections(item)).toEqual([{ type: "body", text: "Permission denied" }]);
    }
  });

  it("无法解析、返回形状不对、未登记的工具和其他 MCP 保留原文", () => {
    const list = call("memory_list", {}, plugin([{ id: "test", content: "a" }]));
    for (const item of [call("list_sessions", {}, "bad JSON"), call("task", { op: "list" }, plugin({ tasks: [42] })),
      call("list_projects", {}, [{ id: "1" }]), call("memory_list", {}, { type: "PluginToolResult", text: "[" }),
      call("send_message", { text: "内容" }, "未知回执"), { ...list, title: "tenon / future_tool" }, { ...list, title: "mcp__other__memory_list" }]) {
      expect(toolSections(item)).toEqual([{ type: "run", output: item.content[0]?.type === "markdown" && item.content[0].text }]);
    }
  });

  it("截断时只用输入，用户自己的 MCP 保留原先的预览", () => {
    const raw = '{"type":';
    const item = { ...call("send_message", { text: "先测" }, raw), outputTruncated: true };
    expect(toolSections(item)).toEqual([{ type: "body", text: "先测" }]);
    for (const title of ["tenon / list_runtimes", "tenon / future_tool"]) expect(toolSections({ ...item, title })).toEqual([]);
    expect(toolSections({ ...item, title: "other / send_message" })).toEqual([{ type: "run", output: raw }]);
  });
});
