// 界面文案：中英文两份字典，键由 zh 决定，en 缺键或多键都无法通过类型检查。主进程和渲染层共用。
import { en } from "./en";
import { zh } from "./zh";

export type Locale = "zh" | "en";
export type LanguagePreference = "system" | Locale;
export type MessageKey = keyof typeof zh;
export type Message = string | { one: string; other: string };
export type Params = Record<string, string | number>;
export type Translate = (key: MessageKey, params?: Params) => string;

export interface LanguageState {
  preference: LanguagePreference;
  locale: Locale;
}

export const dictionaries: Record<Locale, Record<MessageKey, Message>> = { zh, en };

export const isLanguagePreference = (value: unknown): value is LanguagePreference =>
  value === "system" || value === "zh" || value === "en";

/** 跟随系统时，首选语言是中文就用中文，其余用英文。 */
export function resolveLocale(preference: LanguagePreference, systemLanguages: readonly string[]): Locale {
  if (preference !== "system") return preference;
  return systemLanguages[0]?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

/** 取文案并替换 `{name}`。字典值是 `{ one, other }` 时按 `count` 选单复数形式。 */
export function translate(locale: Locale, key: MessageKey, params: Params = {}): string {
  const message = dictionaries[locale][key];
  const text = typeof message === "string"
    ? message
    : message[new Intl.PluralRules(locale).select(Number(params.count)) === "one" ? "one" : "other"];
  return text.replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match));
}
