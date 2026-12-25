// 外观偏好存在 settings.json 的 theme 字段；导入的主题各存一个文件，放在 userData 的 themes 目录。
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_PREFERENCE, isAccent, isAppearance, isBuiltin, isTextSize, isTone, parseTheme, THEME_VERSION, type Theme, type ThemePreference, type ThemeState,
} from "../shared/theme";
import { t } from "./language";
import { readSettings, saveSettings } from "./settings";

const MAX_BYTES = 256 * 1024;

export class ThemeStore {
  private readonly settingsFile: string;
  private readonly directory: string;
  private readonly themes = new Map<string, Theme>();
  private preference = DEFAULT_PREFERENCE;

  constructor(userData: string) {
    this.settingsFile = join(userData, "settings.json");
    this.directory = join(userData, "themes");
    mkdirSync(this.directory, { recursive: true });
    for (const file of readdirSync(this.directory).filter((name) => name.endsWith(".json"))) {
      try {
        this.themes.set(file.slice(0, -".json".length), parseTheme(readFileSync(join(this.directory, file), "utf8"), t).theme);
      } catch (error) {
        console.warn("主题文件无效，已跳过", file, error);
      }
    }
    this.preference = this.merge(readSettings(this.settingsFile).theme);
  }

  /** 只取有效的字段，其余保持原值。 */
  private merge(change: unknown): ThemePreference {
    const { appearance, tone, size, accent, themeId } = (change ?? {}) as Partial<Record<keyof ThemePreference, unknown>>;
    return {
      appearance: isAppearance(appearance) ? appearance : this.preference.appearance,
      tone: isTone(tone) ? tone : this.preference.tone,
      size: isTextSize(size) ? size : this.preference.size,
      accent: accent === null || isAccent(accent) ? accent : this.preference.accent,
      themeId: isBuiltin(themeId) || (typeof themeId === "string" && this.themes.has(themeId)) ? themeId : this.preference.themeId,
    };
  }

  state(): ThemeState {
    return {
      ...this.preference,
      themes: [...this.themes].map(([id, { name }]) => ({ id, name })),
      theme: this.themes.get(this.preference.themeId) ?? null,
    };
  }

  set(change: unknown): ThemeState {
    this.preference = this.merge(change);
    saveSettings(this.settingsFile, { theme: this.preference });
    return this.state();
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
