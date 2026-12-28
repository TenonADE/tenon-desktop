// 外观偏好存在 settings.json 的 theme 字段；导入的主题各存一个文件，放在 userData 的 themes 目录；背景图片只存一张，是 userData 的 background.webp，换图时才替换。
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_PREFERENCE, isAccent, isAppearance, isBackground, isBuiltin, isTextSize, isTone, isToolIcons, isVeil, parseTheme, THEME_VERSION, type Theme, type ThemePreference, type ThemeState,
} from "../shared/theme";
import { t } from "./language";
import { readSettings, saveSettings } from "./settings";

/** 旧版存的是深色底调：石墨转成淡，深蓝转成浓。 */
const OLD_TONES: Record<string, unknown> = { graphite: "soft", navy: "strong" };

const MAX_BYTES = 256 * 1024;
const MAX_IMAGE = 16 * 1024 * 1024;

export class ThemeStore {
  private readonly settingsFile: string;
  private readonly directory: string;
  private readonly imageFile: string;
  private readonly themes = new Map<string, Theme>();
  private preference = DEFAULT_PREFERENCE;

  constructor(userData: string) {
    this.settingsFile = join(userData, "settings.json");
    this.directory = join(userData, "themes");
    this.imageFile = join(userData, "background.webp");
    mkdirSync(this.directory, { recursive: true });
    for (const file of readdirSync(this.directory).filter((name) => name.endsWith(".json"))) {
      try {
        this.themes.set(file.slice(0, -".json".length), parseTheme(readFileSync(join(this.directory, file), "utf8"), t).theme);
      } catch (error) {
        console.warn("主题文件无效，已跳过", file, error);
      }
    }
    const saved = readSettings(this.settingsFile).theme as { tone?: string } | undefined;
    this.preference = this.merge({ ...saved, tone: OLD_TONES[saved?.tone ?? ""] ?? saved?.tone });
  }

  /** 只取有效的字段，其余保持原值。 */
  private merge(change: unknown): ThemePreference {
    const { appearance, tone, size, toolIcons, accent, themeId, background, relief, veil } = (change ?? {}) as Partial<Record<keyof ThemePreference, unknown>>;
    return {
      appearance: isAppearance(appearance) ? appearance : this.preference.appearance,
      tone: isTone(tone) ? tone : this.preference.tone,
      size: isTextSize(size) ? size : this.preference.size,
      toolIcons: isToolIcons(toolIcons) ? toolIcons : this.preference.toolIcons,
      accent: accent === null || isAccent(accent) ? accent : this.preference.accent,
      themeId: isBuiltin(themeId) || (typeof themeId === "string" && this.themes.has(themeId)) ? themeId : this.preference.themeId,
      background: isBackground(background) && (background !== "image" || existsSync(this.imageFile)) ? background : this.preference.background,
      relief: typeof relief === "boolean" ? relief : this.preference.relief,
      veil: isVeil(veil) ? veil : this.preference.veil,
    };
  }

  state(): ThemeState {
    return {
      ...this.preference,
      themes: [...this.themes].map(([id, theme]) => ({ id, ...theme })),
      theme: this.themes.get(this.preference.themeId) ?? null,
      hasImage: existsSync(this.imageFile),
    };
  }

  set(change: unknown): ThemeState {
    this.preference = this.merge(change);
    saveSettings(this.settingsFile, { theme: this.preference });
    return this.state();
  }

  image(): Uint8Array | null {
    return this.preference.background === "image" ? readFileSync(this.imageFile) : null;
  }

  /** 渲染层已压成 WebP。 */
  setImage(data: unknown): ThemeState {
    const valid = data instanceof Uint8Array && data.length <= MAX_IMAGE && Buffer.from(data.subarray(0, 12)).toString("latin1").match(/^RIFF.{4}WEBP$/s);
    if (!valid) throw new Error("Invalid background image");
    writeFileSync(this.imageFile, data);
    return this.set({ background: "image" });
  }

  /** 校验后保存并启用，返回跳过的 token。同名主题被替换。 */
  import(path: string): string[] {
    if (statSync(path).size > MAX_BYTES) throw new Error(t("theme.tooLarge"));
    const { theme, ignored } = parseTheme(readFileSync(path, "utf8"), t);
    const id = [...this.themes].find(([, { name }]) => name === theme.name)?.[0] ?? randomUUID();
    writeFileSync(join(this.directory, id + ".json"), JSON.stringify({ tenonTheme: THEME_VERSION, ...theme }));
    this.themes.set(id, theme);
    this.set({ themeId: id });
    return ignored;
  }

  remove(id: unknown): ThemeState {
    if (typeof id !== "string" || !this.themes.has(id)) return this.state();
    rmSync(join(this.directory, id + ".json"));
    this.themes.delete(id);
    return this.preference.themeId === id ? this.set({ themeId: DEFAULT_PREFERENCE.themeId }) : this.state();
  }
}
