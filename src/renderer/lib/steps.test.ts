import type { ToolItem, ToolKind } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import type { StepItem } from "./group-timeline";
import { displayPath, projectPath, workspacePath } from "./file-refs";
import { currentActivity, elapsedText, fileChanges, stepText, summarizeSteps, thoughtParts } from "./steps";

let next = 0;
const tool = (kind: ToolKind, extra: Partial<ToolItem> = {}): ToolItem => ({
  type: "tool", id: `i${++next}`, turnId: "t", status: "completed", kind, title: kind, rawInput: null, locations: [], content: [], ...extra,
});
const edit = (path: string, additions: number, deletions: number, extra: Partial<ToolItem> = {}) => tool("edit", {
  content: [{ type: "diff", path, hunks: [], additions, deletions, truncated: false }], ...extra,
});
const run = (command: string, extra: Partial<ToolItem> = {}) => tool("execute", { command, ...extra });
const think = (text: string, status: StepItem["status"] = "completed"): StepItem => ({ type: "reasoning", id: `i${++next}`, turnId: "t", status, text });
const texts = (steps: StepItem[]) => summarizeSteps(steps).parts.map((part) => part.text);

describe("步骤摘要", () => {
  it("命令、改动、失败分开说，同一文件只算一次，超过两个文件时合并", () => {
    const summary = summarizeSteps([
      think("想一下"), run("pnpm build"), run("pnpm test", { status: "failed" }),
      edit("src/a.ts", 10, 2), edit("src/b.ts", 5, 1), edit("src/a.ts", 1, 1), edit("src/c.ts", 2, 0), edit("d.ts", 1, 0),
    ]);
    expect(summary.parts).toEqual([
      { text: "运行了 2 条命令" },
      { text: "编辑了 a.ts、b.ts 及另外 2 个文件", additions: 19, deletions: 4 },
      { text: "1 项失败" },
    ]);
    expect(summary.icons).toEqual(["execute", "edit"]);
  });

  it("图标每种一个，按首次出现的顺序最多三个，思考不算，除非只有思考", () => {
    const icons = (...steps: StepItem[]) => summarizeSteps(steps).icons;
    expect(icons(think("想"), run("ls"), run("pwd"))).toEqual(["execute"]);
    expect(icons(tool("search"), run("ls"), tool("search"), tool("read"), tool("edit"))).toEqual(["search", "execute", "read"]);
    expect(icons(think("想"), run("pwd", { status: "running" }))).toEqual(["execute"]);
    expect(icons(think("想"), think("再想"))).toEqual(["think"]);
  });

  it("只有一步思考时直接写内容，多步或没有内容时不写", () => {
    expect(texts([think("**核对测试改动**\n\n先看用例。")])).toEqual(["思考", "核对测试改动"]);
    expect(texts([think("a"), think("b")])).toEqual(["思考了一下"]);
    expect(texts([think("")])).toEqual(["思考了一下"]);
    expect(texts([think("想", "running")])).toEqual([]);
  });

  it("失败的编辑只计入失败，不算改过文件", () => {
    const summary = summarizeSteps([edit("a.ts", 1, 1, { status: "failed" })]);
    expect(summary.parts).toEqual([{ text: "1 项失败" }]);
  });

  it("读取按文件去重，搜索和网页按次数", () => {
    const read = (path: string) => tool("read", { locations: [{ path }] });
    expect(texts([read("a"), read("a"), read("b"), tool("read"), tool("search"), tool("search"), tool("fetch")]))
      .toEqual(["读取了 3 个文件", "搜索了 2 次", "打开了 1 个网页"]);
  });

  it("看不出内容的工具用标题，多个时只说次数；没有改动内容时不写增减", () => {
    expect(texts([tool("other", { title: "TodoWrite" })])).toEqual(["调用了 TodoWrite"]);
    expect(texts([tool("other"), tool("switch_mode")])).toEqual(["调用了 2 次其他工具"]);
    expect(summarizeSteps([tool("edit")]).parts).toEqual([{ text: "编辑了 1 个文件" }]);
  });

  it("还没结束的步骤单独给出，不计入已完成", () => {
    const current = run("pnpm test", { status: "running" });
    const summary = summarizeSteps([tool("read", { locations: [{ path: "a" }] }), current]);
    expect(summary.parts.map((part) => part.text)).toEqual(["读取了 1 个文件"]);
    expect(summary.current).toBe(current);
  });
});

describe("Tenon 自己的工具", () => {
  const tenon = (name: string, extra: Partial<ToolItem> = {}) => tool("other", { title: `mcp__tenon__${name}`, ...extra });

  it("各 Agent 的写法都认得，按 op 区分；用户装的 MCP 工具照原名", () => {
    for (const title of ["mcp__tenon__delegate", "tenon__delegate", "tenon / delegate"]) expect(stepText(tool("other", { title }))).toBe("委派任务");
    expect(stepText(tenon("task", { rawInput: { op: "list" } }))).toBe("查看任务");
    expect(stepText(tenon("task", { rawInput: { op: "close" } }))).toBe("结束任务");
    expect(stepText(tenon("send_message", { status: "running" }))).toBe("给对话发消息");
    expect(stepText(tool("other", { title: "mcp__github__create_issue" }))).toBe("调用了 mcp__github__create_issue");
    expect(stepText(tenon("no_such_tool"))).toBe("调用了 mcp__tenon__no_such_tool");
  });

  it("摘要写出前两种，其余只计数", () => {
    expect(texts([tenon("delegate"), tenon("delegate"), tenon("task"), tenon("cancel"), tool("other", { title: "TodoWrite" })]))
      .toEqual(["委派任务 2 次", "查看任务", "调用了 2 次其他工具"]);
  });

  it("等待批准时不说成正在做", () => {
    expect(stepText(run("pnpm test", { status: "running" }), undefined, true)).toBe("等待批准 pnpm test");
    expect(stepText(tenon("delegate", { status: "running" }), undefined, true)).toBe("等待批准 委派任务");
  });
});

describe("单个步骤的说法", () => {
  it("命令去掉外壳和准备语句，解析不了时原样显示", () => {
    expect(stepText(run("/opt/homebrew/bin/zsh -lc 'set -e\nexport A=1\npnpm test'"))).toBe("运行了 pnpm test");
    expect(stepText(run("zsh -lc 'cd /very/long/path && pnpm test'"))).toBe("运行了 pnpm test");
    expect(stepText(run("zsh -lc 'set -e"))).toBe("运行了 zsh -lc 'set -e");
  });

  it("思考的标题不带 Markdown 记号，正文不重复标题，只有一句时没有正文", () => {
    expect(thoughtParts("**Fitting the `time` label**")).toEqual({ title: "Fitting the time label", body: "" });
    expect(thoughtParts("## 看用例\n\n先看 **失败** 的。")).toEqual({ title: "看用例", body: "先看 **失败** 的。" });
    expect(thoughtParts("先看用例")).toEqual({ title: "先看用例", body: "" });
    expect(thoughtParts("先看用例\n再改").body).toBe("先看用例\n再改");
    // 一行放不下的长段落要能点开看全。
    expect(thoughtParts("长".repeat(60)).body).toBe("长".repeat(60));
  });

  it("命令、文件、查询词各取对应内容，项目内用相对路径", () => {
    expect(stepText(run("pnpm test\nsecond", { status: "running" }))).toBe("正在运行 pnpm test");
    expect(stepText(tool("read", { locations: [{ path: "/repo/src/a.ts" }] }), "/repo")).toBe("读取了 src/a.ts");
    expect(stepText(tool("search", { title: "Grep", rawInput: { pattern: "login" } }))).toBe("搜索了 login");
    expect(stepText(tool("search", { title: "Grep" }))).toBe("搜索了 Grep");
    expect(stepText(run("rm -rf dist", { status: "pending" }))).toBe("等待执行 rm -rf dist");
    expect(stepText(tool("read", { status: "pending", locations: [{ path: "a.json" }] }))).toBe("等待读取 a.json");
    expect(displayPath("/repository/a.ts", "/repo")).toBe("/repository/a.ts");
  });

  it("当前活动取这一轮最后一个进行中的条目", () => {
    const done = run("a");
    const running = run("pnpm test", { status: "running" });
    expect(currentActivity([done, running], "t")).toBe(running);
    expect(currentActivity([think("", "running")], "t")).toBe("正在思考");
    expect(currentActivity([done], "t")).toBe("正在处理");
    expect(currentActivity([run("x", { status: "running", turnId: "old" })], "t")).toBe("正在处理");
  });
});

describe("改动文件", () => {
  it("改动列表隐藏工作树上级目录，同时保留多仓前缀和文件名", () => {
    const root = "/Users/me/Developer/app";
    expect(displayPath(root + "/src/a.ts", root)).toBe("src/a.ts");
    expect(displayPath(root + "-tasks/feature/desktop/src/main/a.ts", root)).toBe("desktop/src/main/a.ts");
    expect(displayPath(root + "-tasks/feature/desktop/e2e/a.ts", root)).toBe("desktop/e2e/a.ts");
    const task = root + "-tasks/feature";
    for (const repo of ["files", "requests"]) {
      const file = "plugins/" + repo + "/src/ui/panel.ts";
      expect(displayPath(task + "/" + file, task + "/root")).toBe(file);
    }
    expect(displayPath("/wt/daemon/src/a.ts", "/wt")).toBe("daemon/src/a.ts");
    expect(displayPath("src/a.ts", undefined)).toBe("src/a.ts");
    expect(displayPath("/Users/me/other/lib/a.ts", root)).toBe("~/other/lib/a.ts");
    expect(displayPath("/Users/me/a.ts", undefined)).toBe("~/a.ts");
  });

  it("过程行与改动列表共用短路径，打开工作树文件不能借用项目内的同名路径", () => {
    const path = "/Users/remote/dev/app-tasks/task/desktop/src/main.ts";
    const root = "/Users/remote/dev/app";
    expect(stepText(tool("read", { locations: [{ path }] }), root)).toBe("读取了 desktop/src/main.ts");
    expect(projectPath(path, root)).toBeUndefined();
    expect(workspacePath(path, root)).toBe("desktop/src/main.ts");
    expect(workspacePath(root + "-tasks/task/../secret", root)).toBeUndefined();
    expect(workspacePath("/etc/hosts", root)).toBeUndefined();
    expect(displayPath("/wt/feature/src/a.ts", [root, "/wt/feature"])).toBe("src/a.ts");
    expect(displayPath("/Users/other/Developer/repo/lib/a.ts", root)).toBe("~/Developer/repo/lib/a.ts");
    expect(displayPath("/home/alice/a.ts", root)).toBe("~/a.ts");
    expect(displayPath("/var/tmp/a/b/c/d.ts", root)).toBe("/var/tmp/a/b/c/d.ts");
    expect(displayPath("C:\\Users\\Bob\\dev\\a.ts", root)).toBe("~/dev/a.ts");
    expect(displayPath("C:\\Users\\Bob\\dev\\src\\a.ts", "c:/Users/Bob/dev/")).toBe("src/a.ts");
    expect(displayPath("D:\\repo-tasks\\t\\desktop\\a.ts", "D:\\repo")).toBe("desktop/a.ts");
  });

  it("同一文件合并，按改动行数从多到少", () => {
    const files = fileChanges([edit("a", 1, 1), edit("b", 9, 0), edit("a", 20, 3)]);
    expect(files.map(({ path, additions, deletions, diffs }) => [path, additions, deletions, diffs.length]))
      .toEqual([["a", 21, 4, 2], ["b", 9, 0, 1]]);
  });
});

it("计时文字", () => {
  expect([900, 42_000, 68_000, 3_720_000].map(elapsedText)).toEqual(["0 秒", "42 秒", "1 分 08 秒", "1 小时 2 分"]);
});

it("Codex 等待子 Agent 的工具显示动作", () => {
  expect(stepText(tool("other", { title: "wait_agent", status: "running" }))).toBe("等待子 Agent");
});
