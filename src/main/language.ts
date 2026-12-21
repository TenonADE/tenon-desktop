// 界面语言：偏好存在 userData 的 settings.json，主进程按它决定菜单和错误提示的语言。
import { readFileSync, writeFileSync } from "node:fs";
import {
  isLanguagePreference, resolveLocale, translate, type LanguagePreference, type LanguageState, type MessageKey, type Params,
} from "../shared/i18n";

let file: string | undefined;
let systemLanguages: readonly string[] = [];
// initLanguage 之前（含单测）按中文。
let preference: LanguagePreference = "zh";

export function initLanguage(settingsFile: string, languages: readonly string[]): void {
  file = settingsFile;
  systemLanguages = languages;
  try {
    const saved: unknown = JSON.parse(readFileSync(settingsFile, "utf8")).language;
    preference = isLanguagePreference(saved) ? saved : "system";
  } catch {
    preference = "system";
  }
}

export const languageState = (): LanguageState => ({ preference, locale: resolveLocale(preference, systemLanguages) });

export function setLanguage(next: LanguagePreference): LanguageState {
  if (file) writeFileSync(file, JSON.stringify({ language: next }));
  preference = next;
  return languageState();
}

export const t = (key: MessageKey, params?: Params): string => translate(languageState().locale, key, params);
