import type { ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { fixture } from "./mock/fixtures";
import { diffText, toolSections } from "./tool-output";

const lastTool = (name: string): ToolItem =>
  fixture(name).flatMap((event) => (event.type === "ItemUpdated" && event.item.type === "tool" ? [event.item] : [])).at(-1)!;

describe("toolSections", () => {
  it("命令、输出、退出码和引用分段", () => {
    expect(toolSections(lastTool("execute"))).toMatchObject([
      { type: "command", text: "pnpm test", cwd: "/projects/demo" },
      { type: "output", text: "Running tests\n2 passed", exitCode: 0 },
      { type: "link", link: { title: "测试报告", uri: "file:///projects/demo/report.html" } },
    ]);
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
