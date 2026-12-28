// 外观：深浅、浓淡、强调色、背景和自定义主题文件。主题文件只是一份 token 取值，不含 CSS。主进程校验，渲染层套用。
import type { Translate } from "./i18n";
import { builtinThemes, themeTokens } from "./theme-tokens.gen";

export type Mode = "light" | "dark";
export type Appearance = "system" | Mode;
/** 浓淡：淡、浓。 */
export type Tone = "soft" | "strong";
/** 字号，行高和图标一起换档。 */
export type TextSize = "small" | "standard" | "large";
/** 步骤图标的圆底：按工具种类着色，或统一用灰色。 */
export type ToolIcons = "color" | "gray";
/** 整窗背景。 */
export type Background = "theme" | "plain" | "image";
export type BuiltinTheme = keyof typeof builtinThemes;
export type TokenName = keyof typeof themeTokens;
export type TokenValues = Partial<Record<TokenName, string>>;

/** 主题文件的格式版本，写在文件的 `tenonTheme` 字段。 */
export const THEME_VERSION = 1;

/** 深浅可以只写一套，此时启用主题会固定成那一种；没写的 token 用默认值。 */
export interface Theme extends Partial<Record<Mode, TokenValues>> {
  name: string;
  /** 浓的一档，只写和淡不同的值。没有时浓淡固定成淡。 */
  strong?: Partial<Record<Mode, TokenValues>>;
}

export interface ThemePreference {
  appearance: Appearance;
  tone: Tone;
  size: TextSize;
  toolIcons: ToolIcons;
  /** `#rrggbb`，null 表示用主题自己的强调色。 */
  accent: string | null;
  /** 内置主题的名字，或导入的主题的 ID。 */
  themeId: string;
  background: Background;
  relief: boolean;
  /** 背景图片淡化多少，0–80。 */
  veil: number;
}

export interface ThemeState extends ThemePreference {
  /** 导入的主题。 */
  themes: (Theme & { id: string })[];
  /** 选中的是导入的主题时，它的内容。 */
  theme: Theme | null;
  /** 存有上传过的背景图片，不论现在是否在用。 */
  hasImage: boolean;
}

export type ImportThemeResult = { ok: true; state: ThemeState; ignored: string[] } | { ok: false; error: string };

export const DEFAULT_PREFERENCE: ThemePreference = { appearance: "system", tone: "soft", size: "standard", toolIcons: "color", accent: null, themeId: "sky", background: "theme", relief: true, veil: 25 };
export const DEFAULT_THEME: ThemeState = { ...DEFAULT_PREFERENCE, themes: [], theme: null, hasImage: false };

export const isAppearance = (value: unknown): value is Appearance => value === "system" || value === "light" || value === "dark";
export const isTone = (value: unknown): value is Tone => value === "soft" || value === "strong";
export const isTextSize = (value: unknown): value is TextSize => value === "small" || value === "standard" || value === "large";
export const isToolIcons = (value: unknown): value is ToolIcons => value === "color" || value === "gray";
export const isBackground = (value: unknown): value is Background => value === "theme" || value === "plain" || value === "image";
export const isVeil = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 80;
export const isBuiltin = (value: unknown): value is BuiltinTheme => typeof value === "string" && Object.hasOwn(builtinThemes, value);
export const isAccent = (value: unknown): value is string => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);

/** 主题只写了一套时固定成那一种，否则按用户的选择。 */
export const effectiveAppearance = ({ appearance, theme }: ThemeState): Appearance =>
  !theme || (theme.light && theme.dark) ? appearance : theme.light ? "light" : "dark";

/** 主题没有浓的一档时固定成淡，否则按用户的选择。 */
export const effectiveTone = ({ tone, theme }: Pick<ThemeState, "tone" | "theme">): Tone => !theme || theme.strong ? tone : "soft";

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
  const ignored = new Set<string>();
  const readModes = (section: Record<string, unknown>, path: string) => {
    const modes: Partial<Record<Mode, TokenValues>> = {};
    for (const mode of ["light", "dark"] as const) {
      const source = section[mode];
      if (source === undefined) continue;
      if (!isRecord(source)) throw new Error(t("theme.badValue", { token: path + mode }));
      const values: TokenValues = {};
      for (const [token, value] of Object.entries(source)) {
        if (!Object.hasOwn(themeTokens, token)) {
          ignored.add(token);
          continue;
        }
        const known = token as TokenName;
        if (typeof value !== "string" || !valid[themeTokens[known].type].test(value)) {
          throw new Error(t("theme.badValue", { token: `${path}${mode} · ${token}` }));
        }
        values[known] = value;
      }
      modes[mode] = values;
    }
    return modes;
  };
  const theme: Theme = { name, ...readModes(data, "") };
  if (data.strong !== undefined) {
    if (!isRecord(data.strong)) throw new Error(t("theme.badValue", { token: "strong" }));
    theme.strong = readModes(data.strong, "strong · ");
  }
  if (!theme.light && !theme.dark) throw new Error(t("theme.empty"));
  return { theme, ignored: [...ignored] };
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

const mix = (from: string, to: string, ratio: number) => {
  const target = parse(to);
  return format(parse(from).map((c, i) => c + (target[i]! - c) * ratio) as Rgb);
};

/** 一点点朝 to 调，直到满足条件；最多调到 to 本身。 */
function shift(color: string, to: string, done: (color: string) => boolean): string {
  for (let step = 0; step < 100 && !done(color); step++) color = mix(color, to, 0.06);
  return color;
}

const isDark = (own: Record<TokenName, string>) => contrast(own["surface.raised"], "#ffffff") > contrast(own["surface.raised"], "#000000");

/** 用户只选一个颜色，按钮底、文字、悬浮按钮和淡底都由它算出。own 是当前主题的其他取值。 */
export function accentTokens(accent: string, own: Record<TokenName, string>): TokenValues {
  const [raised, sidebar] = [own["surface.raised"], own["surface.sidebar"]];
  const dark = isDark(own);
  const base = shift(accent, "#000000", (color) => contrast(color, "#ffffff") >= 4.6);
  const tint = mix(base, sidebar, dark ? 0.62 : 0.87);
  const surfaces = [tint, raised, sidebar, own["surface.app"], own["surface.field"]];
  const link = shift(base, dark ? "#ffffff" : "#000000", (color) => surfaces.every((surface) => contrast(color, surface) >= 4.6));
  return {
    "accent.default": base,
    "accent.link": link,
    "accent.focus": link,
    "accent.vivid": shift(mix(base, "#ffffff", 0.15), "#000000", (color) => contrast(color, "#ffffff") >= 3.1),
    "accent.text": "#ffffff",
    "accent.tint": tint,
  };
}

/** 主题文件没写我的消息时，由它的按钮底算出。用户自选的强调色不改我的消息。 */
function mineTokens(accent: string, own: Record<TokenName, string>): TokenValues {
  const mine = mix(accent, own["surface.sidebar"], isDark(own) ? 0.45 : 0.74);
  return { "surface.mine-top": mix(mine, "#ffffff", 0.1), "surface.mine": mine };
}

type ThemeLayers = Pick<ThemeState, "tone" | "themeId" | "theme" | "accent" | "background">;

const WALL = ["wall.base", "wall.top-left", "wall.top-right", "wall.bottom-right"] as const satisfies readonly TokenName[];

/** 主题文件只写了后一个时，前一个跟着它，不留着晴空的颜色。 */
const FOLLOW = [
  ["surface.mine-top", "surface.mine"], ["surface.popover", "surface.raised"], ["surface.tray", "surface.sidebar"], ["wall.glow", "wall.base"],
] as const satisfies readonly (readonly [TokenName, TokenName])[];

/** 主题文件在一种浓淡、一种深浅下的取值。 */
function fileValues(theme: Theme, tone: Tone, mode: Mode): TokenValues {
  const values = { ...theme[mode], ...(tone === "strong" && theme.strong?.[mode]) };
  for (const [token, source] of FOLLOW) values[token] ??= values[source];
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value));
}

/** 盖在默认 token 上的取值，后面的盖住前面的：内置主题、导入的主题、纯色背景、自选强调色。 */
function overlay({ tone: picked, themeId, theme, accent, background }: ThemeLayers, mode: Mode): Record<string, string> {
  const tone = effectiveTone({ tone: picked, theme });
  const file = theme ? fileValues(theme, tone, mode) : {};
  const values: Record<string, string> = { ...builtinThemes[isBuiltin(themeId) ? themeId : "sky"][tone][mode], ...file };
  // 主题文件只写了按钮底时，其余几种照自选强调色的办法算。
  const own = file["accent.default"];
  const all = { ...defaults(mode), ...values };
  const derived = own && accentTokens(own, all);
  const plain = background === "plain" ? Object.fromEntries(WALL.map((token) => [token, values["surface.app"]!])) : {};
  return { ...values, ...(derived && { ...derived, ...mineTokens(derived["accent.default"]!, all), ...file }), ...plain, ...(accent && accentTokens(accent, all)) };
}

const defaults = (mode: Mode) => Object.fromEntries(Object.entries(themeTokens).map(([token, entry]) => [token, entry[mode]])) as Record<TokenName, string>;

/** 默认跟着别的 token 走的几个，没单独改过就不写进主题文件。 */
const LINKED = ["accent.focus", "border.default"];

/** 把当前的外观写成主题文件，只有一套深浅或只有淡的主题照样只写那些。 */
export function exportTheme(state: ThemeLayers, name: string): string {
  const { theme } = state;
  const values = (tone: Tone, mode: Mode): Record<string, string> | undefined => {
    if (theme && !theme[mode]) return undefined;
    const own = overlay({ ...state, tone }, mode);
    const all = { ...defaults(mode), ...own };
    const tokens = (Object.keys(themeTokens) as TokenName[]).filter((token) => own[token] || !LINKED.includes(token));
    return Object.fromEntries(tokens.map((token) => [token, all[token]!]));
  };
  const [light, dark] = [values("soft", "light"), values("soft", "dark")];
  const changed = (mode: Mode, soft: typeof light) => soft && Object.fromEntries(Object.entries(values("strong", mode)!).filter(([token, value]) => soft[token] !== value));
  const strong = theme && !theme.strong ? undefined : { light: changed("light", light), dark: changed("dark", dark) };
  return JSON.stringify({ tenonTheme: THEME_VERSION, name, light, dark, strong }, null, 2) + "\n";
}

/** 覆盖默认 token 的样式表。 */
export function themeCss(state: ThemeLayers): string {
  const block = (mode: Mode) => {
    const values = overlay(state, mode);
    const lines = Object.entries(values).map(([token, value]) => `--tn-${token.replaceAll(".", "-")}:${value};`).join("");
    // 我的消息里的链接单独调到看得清，不改变其余页面的链接。
    const mineLink = shift(values["accent.link"]!, mode === "light" ? "#000000" : "#ffffff",
      (color) => contrast(color, values["surface.mine"]!) >= 4.5 && contrast(color, values["surface.mine-top"]!) >= 4.5);
    return `@media (prefers-color-scheme: ${mode}){:root{${lines}--mine-link:${mineLink};}}`;
  };
  return block("light") + block("dark");
}

/** 选主题的小样要用的取值，写成 CSS 变量盖在小样上，不带自选的强调色和背景。 */
export function themeSample({ tone, themes }: ThemeState, themeId: string): Record<string, string> {
  const theme = themes.find(({ id }) => id === themeId) ?? null;
  const values = (mode: Mode) => ({ ...defaults(mode), ...overlay({ tone, themeId, theme, accent: null, background: "theme" }, mode) });
  // 只写了一套的主题，深浅都显示那一套。
  const light = values(theme && !theme.light ? "dark" : "light");
  const dark = values(theme && !theme.dark ? "light" : "dark");
  const tokens = [...WALL, "surface.mine", "surface.raised", "accent.default", "accent.vivid"] as const;
  return Object.fromEntries(tokens.map((token) => [`--tn-${token.replaceAll(".", "-")}`, `light-dark(${light[token]}, ${dark[token]})`]));
}
