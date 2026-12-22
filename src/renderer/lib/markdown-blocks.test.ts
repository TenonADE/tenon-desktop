import { describe, expect, it } from "vitest";
import { codeInfo, splitMarkdownBlocks } from "./markdown-blocks";

describe("splitMarkdownBlocks", () => {
  it("在空行处分块，拼回去与原文一致", () => {
    const text = "# 标题\n\n第一段\n\n第二段";
    const blocks = splitMarkdownBlocks(text);
    expect(blocks).toHaveLength(3);
    expect(blocks.join("\n")).toBe(text);
  });

  it("代码围栏内的空行不分块", () => {
    const blocks = splitMarkdownBlocks("```ts\na\n\nb\n```\n\n后文");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain("a\n\nb");
  });

  it("空行后接列表项视为同一块", () => {
    expect(splitMarkdownBlocks("- a\n\n- b")).toHaveLength(1);
  });
});

describe("codeInfo", () => {
  it("信息串里有文件名就用文件名，否则用语言名", () => {
    expect(codeInfo("ts")).toEqual({ lang: "ts", name: "ts" });
    expect(codeInfo("ts", 'title="src/a.ts"')).toEqual({ lang: "ts", name: "src/a.ts" });
    expect(codeInfo("ts", "src/a.ts {1,3}")).toEqual({ lang: "ts", name: "src/a.ts" });
    expect(codeInfo("ts:src/a.ts")).toEqual({ lang: "ts", name: "src/a.ts" });
    expect(codeInfo("TSX", "showLineNumbers")).toEqual({ lang: "tsx", name: "TSX" });
    expect(codeInfo("")).toEqual({ lang: "", name: "" });
  });
});
