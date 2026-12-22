import { describe, expect, it } from "vitest";
import { translate, type Translate } from "./i18n";
import { accentTokens, contrast, effectiveAppearance, DEFAULT_THEME, parseTheme, themeCss, themeTemplate } from "./theme";
import { themeTokens } from "./theme-tokens.gen";

const t: Translate = (key, params) => translate("zh", key, params);
const file = (content: object) => JSON.stringify({ tenonTheme: 1, name: "森林", ...content });

describe("主题文件", () => {
  it("导出的模板能原样导入", () => {
    const { theme, ignored } = parseTheme(themeTemplate("模板"), t);
    expect(ignored).toEqual([]);
    expect(theme.name).toBe("模板");
    expect(Object.keys(theme.dark!)).toEqual(Object.keys(themeTokens));
  });

  it("不认识的 token 跳过并列出，认识的照常生效", () => {
    const { theme, ignored } = parseTheme(file({ dark: { "accent.default": "#74c7a4", "surface.future": "#000" } }), t);
    expect(theme.dark).toEqual({ "accent.default": "#74c7a4" });
    expect(ignored).toEqual(["surface.future"]);
  });

  it.each([
    ["{oops", "theme.notJson"],
    [JSON.stringify({ name: "x", dark: {} }), "theme.wrongVersion"],
    [file({ name: "" }), "theme.badName"],
    [file({}), "theme.empty"],
  ] as const)("无效文件 %s 给出原因", (text, key) => {
    expect(() => parseTheme(text, t)).toThrow(t(key, { version: 1 }));
  });

  it.each([
    ["surface.app", "red;} body{display:none"],
    ["surface.app", "url(https://example.com/a.png)"],
    ["radius.md", "calc(1px)"],
    ["font.sans", "Inter; color: red"],
  ])("取值里不能夹带 CSS：%s = %s", (token, value) => {
    expect(() => parseTheme(file({ light: { [token]: value } }), t)).toThrow(token);
  });

  it("只写了一套时固定深浅", () => {
    const { theme } = parseTheme(file({ dark: {} }), t);
    expect(effectiveAppearance({ ...DEFAULT_THEME, appearance: "light", theme })).toBe("dark");
    expect(effectiveAppearance({ ...DEFAULT_THEME, appearance: "light" })).toBe("light");
  });
});

describe("强调色", () => {
  it.each(["#2c63c9", "#ffff00", "#000000", "#ffffff", "#c8447a"])("%s 在深浅底色上都看得清", (accent) => {
    for (const surface of ["#ffffff", "#151517"]) {
      const tokens = accentTokens(accent, surface);
      expect(contrast(tokens["accent.default"]!, surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens["accent.default"]!, tokens["accent.text"]!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("用户选的强调色盖过主题自己的；都没有时不输出样式", () => {
    const theme = { name: "森林", dark: { "accent.default": "#74c7a4", "surface.app": "#101410" } } as const;
    expect(themeCss({ theme, accent: null })).toBe(
      "@media (prefers-color-scheme: dark){:root{--tn-accent-default:#74c7a4;--tn-surface-app:#101410;}}",
    );
    expect(themeCss({ theme, accent: "#ff8800" })).toContain("--tn-accent-default:#ff8800;--tn-surface-app:#101410;");
    expect(themeCss({ theme: null, accent: null })).toBe("");
  });
});
