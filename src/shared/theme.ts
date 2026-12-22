// 外观：深浅、强调色和自定义主题文件。主题文件只是一份 token 取值，不含 CSS。主进程校验，渲染层套用。
import type { Translate } from "./i18n";
import { themeTokens } from "./theme-tokens.gen";

export type Mode = "light" | "dark";
export type Appearance = "system" | Mode;
export type TokenName = keyof typeof themeTokens;
export type TokenValues = Partial<Record<TokenName, string>>;

/** 主题文件的格式版本，写在文件的 `tenonTheme` 字段。 */
export const THEME_VERSION = 1;

/** 深浅可以只写一套，此时启用主题会固定成那一种；没写的 token 用默认值。 */
export interface Theme {
  name: string;
  light?: TokenValues;
  dark?: TokenValues;
}

export interface ThemePreference {
  appearance: Appearance;
  /** `#rrggbb`，null 表示用主题自己的强调色。 */
  accent: string | null;
  /** 选中的自定义主题，null 表示默认主题。 */
  themeId: string | null;
}

export interface ThemeState extends ThemePreference {
  themes: { id: string; name: string }[];
  /** 选中的自定义主题内容。 */
  theme: Theme | null;
}

export type ImportThemeResult = { ok: true; state: ThemeState; ignored: string[] } | { ok: false; error: string };

export const DEFAULT_THEME: ThemeState = { appearance: "system", accent: null, themeId: null, themes: [], theme: null };

export const isAppearance = (value: unknown): value is Appearance => value === "system" || value === "light" || value === "dark";
export const isAccent = (value: unknown): value is string => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);

/** 主题只写了一套时固定成那一种，否则按用户的选择。 */
export const effectiveAppearance = ({ appearance, theme }: ThemeState): Appearance =>
  !theme || (theme.light && theme.dark) ? appearance : theme.light ? "light" : "dark";

const valid = {
  color: /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i,
  dimension: /^\d{1,2}px$/,
  fontFamily: /^[\p{L}\d ,'"_-]{1,300}$/u,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 解析并校验主题文件。不认识的 token 跳过并列在 ignored 里，取值不合规时抛错。 */
export function parseTheme(text: string, t: Translate): { theme: Theme; ignored: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(t("theme.notJson"));
  }
  if (!isRecord(data) || data.tenonTheme !== THEME_VERSION) throw new Error(t("theme.wrongVersion", { version: THEME_VERSION }));
  const name = typeof data.name === "string" ? data.name.trim() : "";
  if (!name || name.length > 40) throw new Error(t("theme.badName"));
  const theme: Theme = { name };
  const ignored = new Set<string>();
  for (const mode of ["light", "dark"] as const) {
    const source = data[mode];
    if (source === undefined) continue;
    if (!isRecord(source)) throw new Error(t("theme.badValue", { token: mode }));
    const values: TokenValues = {};
    for (const [token, value] of Object.entries(source)) {
      if (!Object.hasOwn(themeTokens, token)) {
        ignored.add(token);
        continue;
      }
      const known = token as TokenName;
      if (typeof value !== "string" || !valid[themeTokens[known].type].test(value)) {
        throw new Error(t("theme.badValue", { token: `${mode} · ${token}` }));
      }
      values[known] = value;
    }
    theme[mode] = values;
  }
  if (!theme.light && !theme.dark) throw new Error(t("theme.empty"));
  return { theme, ignored: [...ignored] };
}

/** 当前默认主题的完整取值，导出后改一改就能导入。 */
export function themeTemplate(name: string): string {
  const values = (mode: Mode) => Object.fromEntries(Object.entries(themeTokens).map(([token, entry]) => [token, entry[mode]]));
  return JSON.stringify({ tenonTheme: THEME_VERSION, name, light: values("light"), dark: values("dark") }, null, 2) + "\n";
}

type Rgb = [number, number, number];
const parse = (hex: string): Rgb => {
  const digits = hex.length < 6 ? [...hex.slice(1)].map((c) => c + c).join("") : hex.slice(1);
  return [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16)) as Rgb;
};
const format = (rgb: Rgb) => "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** 用户只选一个颜色：在当前底色上看不清时朝亮或朝暗调，直到对比度达到 4.5。 */
export function accentTokens(accent: string, surface: string): TokenValues {
  const target = contrast(surface, "#ffffff") > contrast(surface, "#000000") ? 255 : 0;
  let color = format(parse(accent));
  for (let step = 1; step <= 20 && contrast(color, surface) < 4.5; step++) {
    color = format(parse(accent).map((c) => c + ((target - c) * step) / 20) as Rgb);
  }
  const text = contrast(color, "#ffffff") >= contrast(color, "#0f0f11") ? "#ffffff" : "#0f0f11";
  return { "accent.default": color, "accent.text": text, "accent.focus": color };
}

/** 覆盖默认 token 的样式表。没有自定义时为空串。 */
export function themeCss({ theme, accent }: Pick<ThemeState, "theme" | "accent">): string {
  const block = (mode: Mode) => {
    const own = theme?.[mode] ?? {};
    const values = { ...own, ...(accent && accentTokens(accent, own["surface.app"] ?? themeTokens["surface.app"][mode])) };
    const lines = Object.entries(values).map(([token, value]) => `--tn-${token.replaceAll(".", "-")}:${value};`).join("");
    return lines && `@media (prefers-color-scheme: ${mode}){:root{${lines}}}`;
  };
  return block("light") + block("dark");
}
