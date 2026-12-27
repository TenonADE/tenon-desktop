import { describe, expect, it } from "vitest";
import { translate, type Translate } from "./i18n";
import { accentTokens, contrast, effectiveAppearance, DEFAULT_THEME, exportTheme, parseTheme, themeCss, themeSample, type BuiltinTheme } from "./theme";
import { builtinThemes, navyTokens, themeTokens } from "./theme-tokens.gen";

const t: Translate = (key, params) => translate("zh", key, params);
const file = (content: object) => JSON.stringify({ tenonTheme: 1, name: "森林", ...content });

describe("主题文件", () => {
  it("导出的是当前外观，能原样导入", () => {
    const state = { ...DEFAULT_THEME, themeId: "mint", tone: "navy", accent: "#b23767" } as const;
    const { theme, ignored } = parseTheme(exportTheme(state, "我的"), t);
    expect(ignored).toEqual([]);
    expect(theme.name).toBe("我的");
    expect(theme.dark).toMatchObject({
      "surface.app": navyTokens["surface.app"], "wall.base": builtinThemes.mint.navy["wall.base"], "text.disabled": navyTokens["text.disabled"],
    });
    expect(theme.light!["surface.app"]).toBe(themeTokens["surface.app"].light);
    expect(themeCss({ ...DEFAULT_THEME, theme })).toContain(`--tn-accent-link:${theme.light!["accent.link"]};`);
    expect(theme.light!["accent.link"]).not.toBe(builtinThemes.mint.light["accent.link"]);
    // 跟着别的 token 走的，没改过就不写死。
    expect(theme.dark).not.toHaveProperty(["surface.popover"]);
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

describe("叠加顺序", () => {
  const css = (state: object) => themeCss({ ...DEFAULT_THEME, ...state });
  const dark = (state: object) => css(state).split("prefers-color-scheme: dark")[1]!;

  it("深蓝底调只改深色，内置主题在深蓝下用自己的背景", () => {
    const [light, navy] = css({ tone: "navy", themeId: "rose" }).split("prefers-color-scheme: dark") as [string, string];
    expect(light).toContain(`--tn-wall-base:${builtinThemes.rose.light["wall.base"]};`);
    expect(light).not.toContain(navyTokens["surface.app"]);
    expect(navy).toContain(`--tn-surface-app:${navyTokens["surface.app"]};`);
    expect(navy).toContain(`--tn-status-waiting:${navyTokens["status.waiting"]};`);
    expect(navy).toContain(`--tn-wall-base:${builtinThemes.rose.navy["wall.base"]};`);
    expect(navy).toContain(`--tn-accent-default:${builtinThemes.rose.dark["accent.default"]};`);
  });

  it("导入的主题盖过底调，自选强调色盖过主题", () => {
    const theme = { name: "森林", dark: { "accent.default": "#74c7a4", "accent.link": "#99ddbb", "surface.app": "#101410" } };
    expect(dark({ tone: "navy", theme })).toContain("--tn-surface-app:#101410;");
    expect(dark({ theme })).toContain("--tn-accent-default:#74c7a4;--tn-accent-link:#99ddbb;");
    expect(dark({ theme, accent: "#b23767" })).toContain("--tn-accent-default:#b23767;");
    expect(dark({ theme, accent: "#b23767" })).not.toContain("#99ddbb");
  });

  it("纯色背景盖过主题的渐变，小样仍显示主题自己的", () => {
    const state = { ...DEFAULT_THEME, themeId: "rose", background: "plain" as const };
    expect(JSON.parse(exportTheme(state, "纯色")).light["wall.top-left"]).toBe(themeTokens["surface.app"].light);
    expect(themeSample(state, "rose")["--tn-wall-base"]).toBe(`light-dark(${builtinThemes.rose.light["wall.base"]}, ${builtinThemes.rose.dark["wall.base"]})`);
  });

  it("主题文件只写了按钮底时，文字和选中底跟着它算", () => {
    const only = (accent: string) => dark({ theme: { name: "森林", dark: { "accent.default": accent } } });
    expect(only("#137a56")).not.toContain(builtinThemes.sky.dark["accent.link"]);
    expect(only("#137a56")).toContain("--tn-accent-default:#137a56;");
  });
});

describe("强调色", () => {
  const surfaces = (mode: "light" | "dark", navy = false) =>
    ({ ...Object.fromEntries(Object.entries(themeTokens).map(([token, entry]) => [token, entry[mode]])), ...(navy && navyTokens) }) as Parameters<typeof accentTokens>[1];

  it.each(["#2c63c9", "#ffff00", "#000000", "#ffffff", "#c8447a", "#229aef"])("%s 在浅色、石墨和深蓝上都看得清", (accent) => {
    for (const own of [surfaces("light"), surfaces("dark"), surfaces("dark", true)]) {
      const tokens = accentTokens(accent, own);
      expect(contrast(tokens["accent.default"]!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens["accent.vivid"]!, "#ffffff")).toBeGreaterThanOrEqual(3);
      for (const surface of [tokens["surface.selected"]!, own["surface.raised"], own["surface.sidebar"], own["surface.app"]]) {
        expect(contrast(tokens["accent.link"]!, surface)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(tokens["surface.mine"]!, own["text.primary"])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(Object.keys(builtinThemes) as BuiltinTheme[])("浅色 %s 的本人气泡与背景分开，引用链接保持可读", (themeId) => {
    const theme = builtinThemes[themeId].light;
    const mine = theme["surface.mine"];
    expect(contrast(mine, theme["wall.base"])).toBeGreaterThanOrEqual(1.15);
    expect(contrast(mine, themeTokens["text.primary"].light)).toBeGreaterThanOrEqual(4.5);
    const css = themeCss({ ...DEFAULT_THEME, themeId }).split("prefers-color-scheme: dark")[0]!;
    expect(css).toContain("--tn-accent-link:" + theme["accent.link"] + ";");
    const link = css.match(/--mine-link:(#[a-f0-9]+);/i)?.[1] ?? theme["accent.link"];
    expect(contrast(mine, link)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.keys(builtinThemes) as BuiltinTheme[])("内置主题 %s 的强调色文字看得清", (id) => {
    for (const mode of ["light", "dark"] as const) {
      const theme = builtinThemes[id][mode];
      expect(contrast(theme["accent.default"], "#ffffff")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme["accent.link"], theme["surface.selected"])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
