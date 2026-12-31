import { describe, expect, it } from "vitest";
import { accentTokens, contrast, DEFAULT_PREFERENCE, over, themeCss, themePreference, type BuiltinTheme } from "./theme";
import { builtinThemes } from "./theme-tokens.gen";

describe("外观偏好", () => {
  it("缺省、未知主题和无效字段都用默认值，不保留多余字段", () => {
    const defaults = { appearance: "system", themeId: "plain", tone: "soft", size: "standard", stepStyle: "text", toolIcons: "gray-line", accent: null, relief: false, replyCards: true };
    expect(themePreference(undefined)).toEqual(defaults);
    expect(themePreference({ themeId: "retired", tone: "navy", stepStyle: "pill", toolIcons: "unknown", accent: "red", relief: 1, replyCards: "false", extra: true })).toEqual(defaults);
    expect(themePreference({ themeId: "constructor" })).toEqual(defaults);
  });

  it("读取有效字段，局部变更不覆盖其他偏好，旧版灰/彩平滑兼容", () => {
    const saved = { appearance: "dark", themeId: "sky", tone: "strong", size: "small", stepStyle: "icons", toolIcons: "color-halo", accent: "#ABCdef", relief: true, replyCards: false } as const;
    const read = themePreference(saved);
    expect(read).toEqual(saved);
    expect(themePreference({ ...saved, size: "invalid", stepStyle: "bad" })).toMatchObject({ size: "standard", stepStyle: "text" });
    expect(themePreference({ ...saved, themeId: "removed" })).toEqual({ ...saved, themeId: "plain" });
    expect(themePreference({ appearance: "light", replyCards: true, tone: "invalid", accent: null }, read))
      .toEqual({ ...saved, appearance: "light", replyCards: true, accent: null });
    expect(themePreference({ toolIcons: "gray" }).toolIcons).toBe("gray-line");
    expect(themePreference({ toolIcons: "color" }).toolIcons).toBe("color-duotone");
    expect(themePreference({ toolIcons: "gray-solid" }).toolIcons).toBe("gray-solid");
    expect(themePreference({ toolIcons: "color-solid" }).toolIcons).toBe("color-solid");
  });
});

describe("主题样式", () => {
  it("为两种深浅输出所选浓淡的主题和消息链接", () => {
    const css = themeCss({ ...DEFAULT_PREFERENCE, themeId: "rose", tone: "strong" });
    for (const mode of ["light", "dark"] as const) {
      const palette = builtinThemes.rose.strong[mode];
      const block = css.split(`(prefers-color-scheme: ${mode})`)[1]!.split("}")[0]!;
      for (const [name, value] of Object.entries(palette)) expect(block).toContain(`--tn-${name.replaceAll(".", "-")}:${value};`);
      const link = /--mine-link:(#[\da-f]{6});/.exec(block)![1]!;
      expect(contrast(link, over(palette["surface.mine"], palette["wall.base"]))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(link, over(palette["surface.mine-top"], palette["wall.base"]))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("内置主题的强调色和我的消息底可区分，消息链接可读", () => {
    for (const themeId of Object.keys(builtinThemes) as BuiltinTheme[]) {
      for (const tone of ["soft", "strong"] as const) {
        const css = themeCss({ ...DEFAULT_PREFERENCE, themeId, tone });
        for (const mode of ["light", "dark"] as const) {
          const palette = builtinThemes[themeId][tone][mode];
          const block = css.split(`(prefers-color-scheme: ${mode})`)[1]!.split("}")[0]!;
          const link = /--mine-link:(#[\da-f]{6});/.exec(block)![1]!;
          for (const token of ["surface.mine", "surface.mine-top"] as const) {
            const fill = over(palette[token], palette["wall.base"]);
            expect(contrast(palette["accent.default"], fill), `${themeId} ${tone} ${mode} ${token}`).toBeGreaterThanOrEqual(2.6);
            expect(contrast(link, fill)).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it("自选强调色只改强调色，不改消息底", () => {
    const css = themeCss({ ...DEFAULT_PREFERENCE, accent: "#000000" });
    expect(css).toContain("--tn-accent-default:#000000;");
    expect(css).toContain(`--tn-surface-mine:${builtinThemes.plain.soft.light["surface.mine"]};`);
  });
});

describe("自选强调色", () => {
  it("淡底按深浅混入当前主题的浮起底色", () => {
    const { light, dark } = builtinThemes.plain.soft;
    expect(accentTokens("#000000", light, "light")["accent.tint"]).toBe("#d8d8d9");
    expect(accentTokens("#000000", dark, "dark")["accent.tint"]).toBe("#161617");
  });

  it("各套主题的按钮、图标和链接在所有使用面上都看得清", () => {
    for (const theme of Object.values(builtinThemes)) for (const tone of Object.values(theme)) {
      for (const mode of ["light", "dark"] as const) for (const accent of ["#ffffff", "#000000", "#202328", "#88ee22", "#b23767", "#416ada"]) {
        const own = tone[mode];
        const tokens = accentTokens(accent, own, mode);
        expect(contrast(tokens["accent.default"], "#ffffff")).toBeGreaterThanOrEqual(4.6);
        expect(contrast(tokens["accent.vivid"], "#ffffff")).toBeGreaterThanOrEqual(3.1);
        expect(contrast(tokens["accent.link"], own["surface.popover"])).toBeGreaterThanOrEqual(4.5);
        for (const surface of [tokens["accent.tint"], own["surface.raised"], own["surface.app"], own["surface.field"], own["wall.panel"]]) {
          expect(contrast(tokens["accent.link"], surface)).toBeGreaterThanOrEqual(4.6);
        }
      }
    }
  });
});
