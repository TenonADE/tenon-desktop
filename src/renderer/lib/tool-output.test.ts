import type { ToolItem } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { fixture } from "./mock/fixtures";
import { toolOutput } from "./tool-output";

const lastTool = (name: string): ToolItem =>
  fixture(name).flatMap((event) => (event.type === "ItemUpdated" && event.item.type === "tool" ? [event.item] : [])).at(-1)!;

describe("toolOutput", () => {
  it("命令显示命令行、原样输出、退出码和引用", () => {
    expect(toolOutput(lastTool("execute"))).toBe(
      "$ pnpm test\n\nRunning tests\n2 passed\n\n退出码 0\n\n测试报告：file:///projects/demo/report.html",
    );
  });

  it("diff 按段落显示增删行", () => {
    expect(toolOutput(lastTool("edit"))).toBe(
      "README.md（+3 −2）\n@@ -1 +1 @@\n-# Demo\n+# Tenon\n+\n@@ -11 +12 @@\n-npm test\n+pnpm test",
    );
  });
});
