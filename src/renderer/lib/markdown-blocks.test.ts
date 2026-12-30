import { describe, expect, it } from "vitest";
import type { Element } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { codeInfo, placeImageLinks, splitMarkdownBlocks } from "./markdown-blocks";

describe("句中的图片链接", () => {
  function parts(source: string) {
    const parser = unified().use(remarkParse).use(remarkRehype);
    const tree = parser.runSync(parser.parse(source));
    placeImageLinks(tree);
    const p = tree.children[0] as Element;
    return p.children.map(child => child.type === "element"
      ? [child.tagName, child.properties.href ?? child.properties.src, child.properties.imagePart]
      : child.type === "text" ? child.value : child.type);
  }

  it("保留完整句子，预览按出现顺序放在标点之后", () => {
    expect(parts("点[横图](a.png)或[竖图](b.jpg)。")).toEqual([
      "点", ["a", "a.png", "label"], "或", ["a", "b.jpg", "label"], "。",
      ["a", "a.png", "preview"], ["a", "b.jpg", "preview"],
    ]);
  });

  it("加粗和软换行不中断句子，硬换行另起一行", () => {
    expect(parts("请看 **[截图](a.png)** 再核对。")).toEqual([
      "请看 ", ["strong", undefined, undefined], " 再核对。", ["a", "a.png", "preview"],
    ]);
    expect(parts("可在[截图](a.png)\n里看到。")).toEqual([
      "可在", ["a", "a.png", "label"], "\n里看到。", ["a", "a.png", "preview"],
    ]);
    expect(parts("图[截图](a.png)  \n下一段")).toEqual([
      "图", ["a", "a.png", undefined], ["br", undefined, undefined], "\n", "下一段",
    ]);
  });

  it("句尾链接、独立插图和其他文件不重复显示", () => {
    expect(parts("[图](a.png) [![嵌套](b.jpg)](c.png)")).toEqual([
      ["a", "a.png", undefined], " ", ["a", "c.png", undefined],
    ]);
    expect(parts("[文档](doc.md) [截图](a.png)\n![插图](b.jpg)")).toEqual([
      ["a", "doc.md", undefined], " ", ["a", "a.png", undefined], "\n", ["img", "b.jpg", undefined],
    ]);
  });
});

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
