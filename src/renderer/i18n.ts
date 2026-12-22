// 渲染层的语言状态。`t` 读当前语言；组件用 `useT()` 订阅，切换语言后随之重新渲染。
import type { LocalizedText } from "@tenonade/protocol";
import { useSyncExternalStore } from "react";
import {
  dictionaries, resolveLocale, translate, type LanguagePreference, type LanguageState, type MessageKey, type Params,
} from "../shared/i18n";

let state: LanguageState = { preference: "system", locale: "zh" };
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => state;

export function applyLanguage(next: LanguageState): void {
  if (next.preference === state.preference && next.locale === state.locale) return;
  state = next;
  if (typeof document !== "undefined") document.documentElement.lang = next.locale === "zh" ? "zh-CN" : "en";
  listeners.forEach((listener) => listener());
}

/** 协议里的分类可能比本端认识的多，动态拼出的键先用它确认存在。 */
export const hasMessage = (key: string): key is MessageKey => Object.hasOwn(dictionaries.zh, key);

export const t = (key: MessageKey, params?: Params): string => translate(state.locale, key, params);

/** 插件清单和视图里的文字，按当前语言取。 */
export const localized = (text: LocalizedText): string => typeof text === "string" ? text : text[state.locale];

/** 订阅语言变化并返回 `t`。显示文案的组件都调用它，切换语言后才会重新渲染。 */
export function useT() {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return t;
}

export const useLanguage = () => useSyncExternalStore(subscribe, snapshot, snapshot);

/** 日期、数字格式化用的 BCP 47 标签。 */
export const intlLocale = () => (state.locale === "zh" ? "zh-CN" : "en-US");

/** 按当前语言的列表分隔符连接。 */
export const joinList = (items: string[]) => items.join(t("common.listSep"));

const fallback = (preference: LanguagePreference): LanguageState => ({
  preference, locale: resolveLocale(preference, navigator.languages),
});

/** 启动时向主进程读取偏好；不在桌面端内（浏览器调试）时跟随浏览器语言。 */
export async function loadLanguage(): Promise<void> {
  applyLanguage(await window.tenon?.getLanguage().catch(() => undefined) ?? fallback("system"));
}

export async function chooseLanguage(preference: LanguagePreference): Promise<void> {
  applyLanguage(window.tenon ? await window.tenon.setLanguage(preference) : fallback(preference));
}
