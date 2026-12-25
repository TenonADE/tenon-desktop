// 渲染层的外观状态。深浅由主进程的 nativeTheme 控制，这里把主题写成 CSS 变量，把字号写在 <html data-size>。
import { create } from "zustand";
import { DEFAULT_THEME, themeCss, type ImportThemeResult, type ThemePreference, type ThemeState } from "../shared/theme";

export const useTheme = create<ThemeState>(() => DEFAULT_THEME);

const style = document.createElement("style");

function applyTheme(state: ThemeState): void {
  style.textContent = themeCss(state);
  // 放在 body 末尾，保证排在默认 token 的样式表之后。
  document.body.append(style);
  if (state.size === "standard") delete document.documentElement.dataset.size;
  else document.documentElement.dataset.size = state.size;
  useTheme.setState(state);
}

export async function loadTheme(): Promise<void> {
  applyTheme((await window.tenon?.getTheme().catch(() => undefined)) ?? DEFAULT_THEME);
}

export async function changeTheme(change: Partial<ThemePreference>): Promise<void> {
  applyTheme(await window.tenon!.setTheme(change));
}

export async function importTheme(): Promise<ImportThemeResult | null> {
  const result = await window.tenon!.importTheme();
  if (result?.ok) applyTheme(result.state);
  return result;
}

export async function removeTheme(id: string): Promise<void> {
  applyTheme(await window.tenon!.removeTheme(id));
}
