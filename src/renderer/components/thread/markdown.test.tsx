import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Markdown } from "./markdown";

const html = (text: string, className?: string) => renderToStaticMarkup(<Markdown id="m" text={text} className={className} />);

it("图表只在围栏闭合后替换，代码示例中的围栏保留原文", () => {
  const body = "名称 | 数值\n:--- | ---:\n一 | 1";
  const source = "```ui stats\n" + body;
  expect(html(source)).not.toContain("复制原文");
  expect(html("````\n" + source + "\n```\n````")).not.toContain("复制原文");
  expect(html("~~~ui stats\n" + body + "\n~~~~")).toContain("复制原文");
  expect(html(source + "\n```")).toContain("复制原文");
});

it("中文之间的单个换行直接连上，换行挨着加粗或引号时也一样", () => {
  expect(html("观察一天。\n安装包先放 5%")).toContain("<p>观察一天。安装包先放 5%</p>");
  expect(html("**先上线**\n再观察")).toContain("<strong>先上线</strong>再观察");
  expect(html("他说\n“可以”\n就行")).toContain("他说“可以”就行");
  expect(html("- 第一行\n  接着写\n- 第二条")).toMatch(/<li>第一行接着写<\/li>\s*<li>第二条<\/li>/);
});

it("中英文之间、英文、代码和分段不受影响", () => {
  expect(html("装好\nTenon 再试")).toContain("装好\nTenon 再试");
  expect(html("“one”\n“two”")).toContain("“one”\n“two”");
  expect(html("运行 `中文`\n中文")).toContain("</code>\n中文");
  expect(html("```\n中文\n中文\n```")).toMatch(/中文<\/span><\/div>.*中文/);
  expect(html("第一段\n\n第二段")).toMatch(/<p>第一段<\/p>.*<p>第二段<\/p>/s);
  expect(html("第一行\n第二行", "whitespace-pre-line")).toContain("第一行\n第二行");
});

it("外部笔记只允许网页链接，图片交给预览组件，不执行原始 HTML 或文件链接", () => {
  const text = [
    '<img src="https://bad.example/raw" onerror="bad()">',
    '![外图](https://bad.example/image) ![相对](//bad.example/pic) ![内嵌](data:image/png;base64,AA)',
    '[网页](https://example.com) [文件](file:///tmp/readme) [脚本](javascript:alert) [对话](tenon://session/s)',
  ].join("\n\n");
  const result = renderToStaticMarkup(<Markdown id="n" text={text} note="local" />);
  expect(result).toContain('href="https://example.com"');
  expect(result).toContain('href="https://bad.example/image"');
  expect(result.match(/href=/g)).toHaveLength(2);
  expect(result).toContain("tn-reply-image");
  expect(result).not.toMatch(/<img|src=|onerror=|bad\.example\/raw/);
});
