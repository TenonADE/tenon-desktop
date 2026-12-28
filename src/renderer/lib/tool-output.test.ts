import type { ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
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

  it("读取、非 Tenon 工具、失败和已省略的参数保留原始输出", () => {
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
