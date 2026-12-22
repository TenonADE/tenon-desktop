// 界面语言：偏好存在 userData 的 settings.json，主进程按它决定菜单和错误提示的语言。
import {
  isLanguagePreference, resolveLocale, translate, type LanguagePreference, type LanguageState, type MessageKey, type Params,
} from "../shared/i18n";
import { readSettings, saveSettings } from "./settings";

let file: string | undefined;
let systemLanguages: readonly string[] = [];
// initLanguage 之前（含单测）按中文。
let preference: LanguagePreference = "zh";

export function initLanguage(settingsFile: string, languages: readonly string[]): void {
  file = settingsFile;
  systemLanguages = languages;
  const { language } = readSettings(settingsFile);
  preference = isLanguagePreference(language) ? language : "system";
}

export const languageState = (): LanguageState => ({ preference, locale: resolveLocale(preference, systemLanguages) });

export function setLanguage(next: LanguagePreference): LanguageState {
  if (file) saveSettings(file, { language: next });
  preference = next;
  return languageState();
}

export const t = (key: MessageKey, params?: Params): string => translate(languageState().locale, key, params);
