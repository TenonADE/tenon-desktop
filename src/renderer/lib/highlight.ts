// 代码高亮：shiki 的细粒度包 + JavaScript 正则引擎（不需要 wasm）。只预载常用语言，其余按纯文本显示。
import type { GrammarState, HighlighterCore, ThemedToken } from "shiki/core";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

let highlighter: Promise<HighlighterCore> | undefined;

function load(): Promise<HighlighterCore> {
  highlighter ??= createHighlighterCore({
    themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
    langs: [
      import("shiki/langs/typescript.mjs"),
      import("shiki/langs/tsx.mjs"),
      import("shiki/langs/javascript.mjs"),
      import("shiki/langs/json.mjs"),
      import("shiki/langs/bash.mjs"),
      import("shiki/langs/diff.mjs"),
      import("shiki/langs/yaml.mjs"),
      import("shiki/langs/css.mjs"),
      import("shiki/langs/html.mjs"),
      import("shiki/langs/markdown.mjs"),
      import("shiki/langs/python.mjs"),
      import("shiki/langs/rust.mjs"),
      import("shiki/langs/go.mjs"),
    ],
    engine: createJavaScriptRegexEngine(),
  });
  return highlighter;
}

/** 加载好的高亮器。加载前为 undefined，代码先按纯文本显示。 */
let ready: HighlighterCore | undefined;
const listeners = new Set<() => void>();

export function subscribeHighlighter(listener: () => void): () => void {
  listeners.add(listener);
  if (!ready) {
    void load().then((core) => {
      ready = core;
      listeners.forEach((notify) => notify());
    });
  }
  return () => void listeners.delete(listener);
}
export const currentHighlighter = () => ready;

/**
 * 逐行高亮，记住每行结束时的语法状态。流式输出只重算变了的最后一行，前面的行保持同一个对象，不重新渲染。
 * 语言不认识时返回空数组，由调用方按纯文本显示。
 */
export class LineHighlighter {
  private lines: string[] = [];
  private tokens: ThemedToken[][] = [];
  private states: (GrammarState | undefined)[] = [];

  constructor(private readonly core: HighlighterCore, private readonly lang: string) {}

  highlight(lines: readonly string[]): readonly ThemedToken[][] {
    if (!this.core.getLoadedLanguages().includes(this.lang)) return [];
    let at = 0;
    while (at < lines.length && at < this.lines.length && lines[at] === this.lines[at]) at++;
    this.tokens = this.tokens.slice(0, at);
    for (; at < lines.length; at++) {
      const grammarState = at > 0 ? this.states[at - 1] : undefined;
      const result = this.core.codeToTokens(lines[at]!, {
        lang: this.lang,
        themes: { light: "github-light", dark: "github-dark" },
        defaultColor: false,
        tokenizeMaxLineLength: 2000,
        ...(grammarState ? { grammarState } : {}),
      });
      this.tokens.push(result.tokens[0] ?? []);
      this.states[at] = result.grammarState;
    }
    this.lines = [...lines];
    return this.tokens;
  }
}
