import { describe, expect, it } from "vitest";
import { translate, type Translate } from "./i18n";
import { accentTokens, contrast, effectiveAppearance, effectiveTone, DEFAULT_THEME, exportTheme, parseTheme, themeCss, themeSample, type BuiltinTheme, type Tone } from "./theme";
import { builtinThemes, themeTokens } from "./theme-tokens.gen";

const t: Translate = (key, params) => translate("zh", key, params);
const file = (content: object) => JSON.stringify({ tenonTheme: 1, name: "森林", ...content });

describe("主题文件", () => {
  it("导出的是当前外观，淡浓都在，能原样导入", () => {
    const state = { ...DEFAULT_THEME, themeId: "mint", tone: "strong", accent: "#b23767" } as const;
    const { theme, ignored } = parseTheme(exportTheme(state, "我的"), t);
    expect(ignored).toEqual([]);
    expect(theme.name).toBe("我的");
    const { soft, strong } = builtinThemes.mint;
    expect(theme.dark).toMatchObject({ "surface.app": soft.dark["surface.app"], "text.disabled": themeTokens["text.disabled"].dark });
    expect(theme.strong!.dark).toMatchObject({ "surface.app": strong.dark["surface.app"] });
    // 浓只写和淡不同的值。
    expect(theme.strong!.dark).not.toHaveProperty(["text.disabled"]);
    for (const tone of ["soft", "strong"] as const) {
      expect(themeCss({ ...DEFAULT_THEME, tone, theme })).toContain(`--tn-wall-top-right:${builtinThemes.mint[tone].dark["wall.top-right"]};`);
    }
    expect(themeCss({ ...DEFAULT_THEME, theme })).toContain(`--tn-accent-link:${theme.light!["accent.link"]};`);
    expect(theme.light!["accent.link"]).not.toBe(soft.light["accent.link"]);
    // 跟着别的 token 走的，没改过就不写死。
    expect(theme.dark).not.toHaveProperty(["border.default"]);
  });

  it("不认识的 token 跳过并列出，认识的照常生效", () => {
    const { theme, ignored } = parseTheme(file({ dark: { "accent.default": "#74c7a4", "surface.future": "#000" } }), t);
    expect(theme.dark).toEqual({ "accent.default": "#74c7a4" });
    expect(ignored).toEqual(["surface.future"]);
  });

  it("旧版导出的文件没有浓的一档，照常导入并固定成淡", () => {
    const { theme, ignored } = parseTheme(file({
      light: { "surface.mine": "#c1ddf6", "wall.base": "#e7eef5" }, dark: { "surface.raised": "#202326", "surface.selected": "#213c57" },
    }), t);
    expect(ignored).toEqual([]);
    expect(effectiveTone({ tone: "strong", theme })).toBe("soft");
    const css = themeCss({ ...DEFAULT_THEME, tone: "strong", theme });
    expect(css).toBe(themeCss({ ...DEFAULT_THEME, theme }));
    // 旧文件没有的渐变上端、首页光晕和弹出层跟着它自己的颜色。
    expect(css).toContain("--tn-surface-mine-top:#c1ddf6;");
    expect(css).toContain("--tn-wall-glow:#e7eef5;");
    expect(css).toContain("--tn-surface-popover:#202326;");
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
    expect(() => parseTheme(file({ light: {}, strong: { light: { [token]: value } } }), t)).toThrow(token);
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

  it("浓在深色和浅色下都生效", () => {
    const [light, strong] = css({ tone: "strong", themeId: "rose" }).split("prefers-color-scheme: dark") as [string, string];
    expect(light).toContain(`--tn-wall-base:${builtinThemes.rose.strong.light["wall.base"]};`);
    expect(strong).toContain(`--tn-surface-raised:${builtinThemes.rose.strong.dark["surface.raised"]};`);
    expect(css({ themeId: "rose" })).toContain(`--tn-wall-base:${builtinThemes.rose.soft.light["wall.base"]};`);
  });

  it("导入的主题盖过内置主题，自选强调色盖过主题", () => {
    const theme = { name: "森林", dark: { "accent.default": "#74c7a4", "accent.link": "#99ddbb", "surface.app": "#101410" } };
    expect(dark({ tone: "strong", theme })).toContain("--tn-surface-app:#101410;");
    expect(dark({ theme })).toContain("--tn-accent-default:#74c7a4;--tn-accent-link:#99ddbb;");
    expect(dark({ theme, accent: "#b23767" })).toContain("--tn-accent-default:#b23767;");
    expect(dark({ theme, accent: "#b23767" })).not.toContain("#99ddbb");
  });

  it("纯色背景盖过主题的渐变，小样仍显示主题自己的", () => {
    const state = { ...DEFAULT_THEME, themeId: "rose", background: "plain" as const };
    expect(JSON.parse(exportTheme(state, "纯色")).light["wall.top-left"]).toBe(builtinThemes.rose.soft.light["surface.app"]);
    expect(themeSample(state, "rose")["--tn-wall-base"]).toBe(`light-dark(${builtinThemes.rose.soft.light["wall.base"]}, ${builtinThemes.rose.soft.dark["wall.base"]})`);
  });

  it("导入带按钮底和渐变的主题后，纯色背景仍盖过渐变", () => {
    const { theme } = parseTheme(exportTheme({ ...DEFAULT_THEME, themeId: "rose" }, "蔷薇"), t);
    const app = builtinThemes.rose.soft.dark["surface.app"];
    expect(dark({ theme, background: "plain" })).toContain(`--tn-wall-top-left:${app};`);
  });

  it("主题文件只写了按钮底时，文字和选中底跟着它算", () => {
    const only = (accent: string) => dark({ theme: { name: "森林", dark: { "accent.default": accent } } });
    expect(only("#137a56")).not.toContain(builtinThemes.sky.soft.dark["accent.link"]);
    expect(only("#137a56")).toContain("--tn-accent-default:#137a56;");
    expect(only("#137a56")).not.toContain(`--tn-surface-mine:${builtinThemes.sky.soft.dark["surface.mine"]};`);
  });
});

describe("强调色", () => {
  const looks = (Object.keys(builtinThemes) as BuiltinTheme[]).flatMap((id) => (["soft", "strong"] as const satisfies readonly Tone[]).flatMap((tone) =>
    (["light", "dark"] as const).map((mode) => ({ id, tone, mode }))));
  const surfaces = ({ id, tone, mode }: (typeof looks)[number]) =>
    ({ ...Object.fromEntries(Object.entries(themeTokens).map(([token, entry]) => [token, entry[mode]])), ...builtinThemes[id][tone][mode] }) as Parameters<typeof accentTokens>[1];

  it.each(["#2c63c9", "#ffff00", "#000000", "#ffffff", "#c8447a", "#229aef"])("%s 在各套主题的淡浓、深浅上都看得清", (accent) => {
    for (const look of looks) {
      const own = surfaces(look);
      const tokens = accentTokens(accent, own);
      expect(contrast(tokens["accent.default"]!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens["accent.vivid"]!, "#ffffff")).toBeGreaterThanOrEqual(3);
      for (const surface of [tokens["accent.tint"]!, own["surface.raised"], own["surface.sidebar"], own["surface.app"]]) {
        expect(contrast(tokens["accent.link"]!, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("自选强调色不改我的消息的底，只改里面的链接", () => {
    const css = (accent: string | null) => themeCss({ ...DEFAULT_THEME, themeId: "amber", accent }).split("prefers-color-scheme: dark")[0]!;
    const value = (text: string, name: string) => text.match(new RegExp(`--${name}:(#[a-f0-9]+);`, "i"))![1]!;
    const [own, picked] = [css(null), css("#6a55c4")];
    const theme = builtinThemes.amber.soft.light;
    expect(value(picked, "tn-surface-mine")).toBe(theme["surface.mine"]);
    expect(value(picked, "tn-surface-mine-top")).toBe(theme["surface.mine-top"]);
    expect(value(picked, "mine-link")).not.toBe(value(own, "mine-link"));
    expect(contrast(theme["surface.mine"], value(picked, "mine-link"))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(looks)("$id $tone $mode 的弹框底色层次与文字对比度达标", ({ id, tone, mode }) => {
    const own = surfaces({ id, tone, mode });
    expect(contrast(own["text.primary"], own["surface.popover"])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(own["text.body"], own["surface.popover"])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(own["text.secondary"], own["surface.popover"])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(own["text.tertiary"], own["surface.popover"])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(own["accent.link"], own["surface.popover"])).toBeGreaterThanOrEqual(4.5);
    // 浅色下弹框与卡片同为纯白，深色下弹框底色必须比底层卡片亮一阶。
    expect(own["surface.popover"] === own["surface.raised"]).toBe(mode === "light");
  });

  it.each(looks)("$id $tone $mode 的本人气泡里，链接保持可读", ({ id, tone, mode }) => {
    const theme = builtinThemes[id][tone][mode];
    const css = themeCss({ ...DEFAULT_THEME, themeId: id, tone }).split("prefers-color-scheme: dark")[mode === "light" ? 0 : 1]!;
    expect(css).toContain("--tn-accent-link:" + theme["accent.link"] + ";");
    const link = css.match(/--mine-link:(#[a-f0-9]+);/i)![1]!;
    expect(contrast(theme["surface.mine"], link)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme["surface.mine-top"], link)).toBeGreaterThanOrEqual(4.5);
  });
});
