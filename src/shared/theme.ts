import { builtinThemes } from "./theme-tokens.gen";

type Mode = "light" | "dark";
export type Appearance = "system" | Mode;
export type Tone = "soft" | "strong";
export type TextSize = "small" | "standard" | "large";
export type StepStyle = "icons" | "text";
export const TOOL_ICON_STYLES = ["gray-line", "gray-solid", "color-duotone", "color-solid", "color-halo"] as const;
export type ToolIcons = typeof TOOL_ICON_STYLES[number];
export type BuiltinTheme = keyof typeof builtinThemes;

export interface ThemePreference {
  appearance: Appearance;
  tone: Tone;
  size: TextSize;
  stepStyle: StepStyle;
  toolIcons: ToolIcons;
  replyCards: boolean;
  /** `#rrggbb`，null 表示用主题自己的强调色。 */
  accent: string | null;
  themeId: BuiltinTheme;
  relief: boolean;
}

export const DEFAULT_PREFERENCE: ThemePreference = {
  appearance: "system", tone: "soft", size: "standard", stepStyle: "text", toolIcons: "gray-line", replyCards: true, accent: null, themeId: "plain", relief: false,
};

function parseToolIcons(input: unknown, fallback: ToolIcons): ToolIcons {
  if (typeof input === "string" && (TOOL_ICON_STYLES as readonly string[]).includes(input)) return input as ToolIcons;
  if (input === "gray") return "gray-line";
  if (input === "color") return "color-duotone";
  return fallback;
}

/** 读取设置和处理 IPC 变更共用校验，只接受已知字段。 */
export function themePreference(input: unknown, base = DEFAULT_PREFERENCE): ThemePreference {
  const { appearance, tone, size, stepStyle, toolIcons, replyCards, accent, themeId, relief } = (input ?? {}) as Partial<Record<keyof ThemePreference, unknown>>;
  return {
    appearance: appearance === "system" || appearance === "light" || appearance === "dark" ? appearance : base.appearance,
    tone: tone === "soft" || tone === "strong" ? tone : base.tone,
    size: size === "small" || size === "standard" || size === "large" ? size : base.size,
    stepStyle: stepStyle === "icons" || stepStyle === "text" ? stepStyle : base.stepStyle,
    toolIcons: parseToolIcons(toolIcons, base.toolIcons),
    replyCards: typeof replyCards === "boolean" ? replyCards : base.replyCards,
    accent: accent === null || (typeof accent === "string" && /^#[\da-f]{6}$/i.test(accent)) ? accent : base.accent,
    themeId: typeof themeId === "string" && Object.hasOwn(builtinThemes, themeId) ? themeId as BuiltinTheme : base.themeId,
    relief: typeof relief === "boolean" ? relief : base.relief,
  };
}

type Rgb = [number, number, number];
const parse = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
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
  return "#" + parse(from).map((c, i) => Math.round(c + (target[i]! - c) * ratio).toString(16).padStart(2, "0")).join("");
};

/** 将半透明色叠在不透明的底色上。 */
export function over(top: string, under: string): string {
  const alpha = top.length > 7 ? parseInt(top.slice(7), 16) / 255 : 1;
  return mix(under, top, alpha);
}

function shift(color: string, to: string, done: (color: string) => boolean): string {
  for (let step = 0; step < 100 && !done(color); step++) color = mix(color, to, 0.06);
  return color;
}

type Palette = typeof builtinThemes[BuiltinTheme][Tone][Mode];

export function accentTokens(accent: string, own: Palette, mode: Mode) {
  const raised = own["surface.raised"];
  const dark = mode === "dark";
  const base = shift(accent, "#000000", (color) => contrast(color, "#ffffff") >= 4.6);
  const tint = mix(base, raised, dark ? 0.62 : 0.87);
  const surfaces = [tint, raised, own["surface.popover"], own["surface.app"], own["surface.field"], own["wall.panel"]];
  const link = shift(base, dark ? "#ffffff" : "#000000", (color) => surfaces.every((surface) => contrast(color, surface) >= 4.6));
  return {
    "accent.default": base,
    "accent.link": link,
    "accent.vivid": shift(mix(base, "#ffffff", 0.15), "#000000", (color) => contrast(color, "#ffffff") >= 3.1),
    "accent.tint": tint,
  };
}

export function themeCss({ themeId, tone, accent }: ThemePreference): string {
  const block = (mode: Mode) => {
    const own = builtinThemes[themeId][tone][mode];
    const values = accent ? { ...own, ...accentTokens(accent, own, mode) } : own;
    const lines = Object.entries(values).map(([token, value]) => `--tn-${token.replaceAll(".", "-")}:${value};`).join("");
    // 我的消息里的链接单独调到看得清，不改变其余页面的链接。
    const mines = [values["surface.mine"], values["surface.mine-top"]].map((fill) => over(fill, values["wall.base"]));
    const mineLink = shift(values["accent.link"], mode === "light" ? "#000000" : "#ffffff",
      (color) => mines.every((mine) => contrast(color, mine) >= 4.5));
    return `@media (prefers-color-scheme: ${mode}){:root{${lines}--mine-link:${mineLink};}}`;
  };
  return block("light") + block("dark");
}

/** 小样显示主题原色，不带自选强调色。 */
export function themeSample({ tone }: ThemePreference, themeId: BuiltinTheme): Record<string, string> {
  const { light, dark } = builtinThemes[themeId][tone];
  const tokens = ["wall.base", "wall.top-left", "wall.top-right", "wall.bottom-right", "surface.mine", "surface.card", "border.mine", "border.card", "accent.default", "accent.vivid"] as const;
  return Object.fromEntries(tokens.map((token) => [`--tn-${token.replaceAll(".", "-")}`, `light-dark(${light[token]}, ${dark[token]})`]));
}
