import { beforeAll, describe, expect, it } from "vitest";
import { currentHighlighter, LineHighlighter, subscribeHighlighter } from "./highlight";

beforeAll(() => new Promise<void>((resolve) => void subscribeHighlighter(resolve)));

describe("LineHighlighter", () => {
  it("逐行结果与整段一致，跨行的语法状态会延续", () => {
    const core = currentHighlighter()!;
    const lines = ["/* 注释", "还是注释 */", "const a = `x", "${1}`;"];
    const whole = core.codeToTokens(lines.join("\n"), { lang: "ts", themes: { light: "github-light", dark: "github-dark" }, defaultColor: false }).tokens;
    const styles = (tokens: readonly { content: string; htmlStyle?: unknown }[][]) => tokens.map((line) => line.map((token) => [token.content, token.htmlStyle]));
    expect(styles([...new LineHighlighter(core, "ts").highlight(lines)])).toEqual(styles(whole));
  });

  it("追加内容时前面的行保持同一个对象", () => {
    const highlighter = new LineHighlighter(currentHighlighter()!, "ts");
    const before = highlighter.highlight(["const a = 1;", "const b"]);
    const after = highlighter.highlight(["const a = 1;", "const b = 2;", ""]);
    expect(after[0]).toBe(before[0]);
    expect(after).toHaveLength(3);
    expect(after[1]!.map((token) => token.content).join("")).toBe("const b = 2;");
  });

  it("不认识的语言返回空", () => {
    expect(new LineHighlighter(currentHighlighter()!, "nope").highlight(["a"])).toEqual([]);
  });
});
