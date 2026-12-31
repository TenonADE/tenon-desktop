import { describe, expect, it } from "vitest";
import { commandAt, describeCommand, rankCommand } from "./lookup";

describe("输入框的 / 命令", () => {
  it.each([
    ["/", 1, ""], ["/com", 4, "com"], ["/compact 保留结论", 4, "com"], ["/probe:echo", 11, "probe:echo"],
  ])("开头的 %s 在命令名里时查找", (text, caret, query) => {
    expect(commandAt(text, caret)?.query).toBe(query);
  });

  it.each([
    ["/usr/bin", 4], ["/usr/", 5], ["看看 /com", 7], ["/compact 保留", 10], ["\n/com", 5], ["/com", 0],
  ])("%j 光标在 %i 时不查找", (text, caret) => {
    expect(commandAt(text, caret)).toBeUndefined();
  });

  it("名字开头优先，其次名字里有，最后看说明；插件命令只打后半段也算开头", () => {
    const rank = (name: string, query: string) => rankCommand({ source: "skill", name, description: "Write notes" }, query);
    expect(rank("release", "REL")).toBe(0);
    expect(rank("probe:release", "rel")).toBe(0);
    expect(rank("pre-release", "rel")).toBe(1);
    expect(rank("release", "notes")).toBe(2);
    expect(rank("release", "deploy")).toBeUndefined();
  });

  it("只换 Agent 自带的常用命令的说明，不认得的和同名技能保留原文", () => {
    const text = (source: "runtime" | "skill", name: string) => describeCommand({ source, name, description: "Original" }).description;
    expect(text("runtime", "compact")).toBe("压缩前面的对话，腾出上下文");
    expect(text("runtime", "review")).toBe("Original");
    expect(describeCommand({ source: "runtime", name: "review" }).description).toBe("审查未提交的改动，或按要求审查");
    expect(text("skill", "compact")).toBe("Original");
  });
});
