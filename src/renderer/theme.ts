import { create } from "zustand";
import { DEFAULT_PREFERENCE, themeCss, type ThemePreference } from "../shared/theme";

export const useTheme = create<ThemePreference>(() => DEFAULT_PREFERENCE);
let style: HTMLStyleElement | undefined;

function applyTheme(state: ThemePreference): void {
  style ??= document.createElement("style");
  style.textContent = themeCss(state);
  // 放在 body 末尾，保证排在默认 token 的样式表之后。
  document.body.append(style);
  const { dataset } = document.documentElement;
  dataset.relief = String(state.relief);
  dataset.replyCards = String(state.replyCards);
  dataset.tone = state.tone;
  if (state.size === "standard") delete dataset.size;
  else dataset.size = state.size;
  dataset.stepStyle = state.stepStyle;
  dataset.toolIcons = state.toolIcons;
  useTheme.setState(state);
}

export async function loadTheme(): Promise<void> {
  applyTheme((await window.tenon?.getTheme().catch(() => undefined)) ?? DEFAULT_PREFERENCE);
}

export async function changeTheme(change: Partial<ThemePreference>): Promise<void> {
  applyTheme(await window.tenon!.setTheme(change));
}
