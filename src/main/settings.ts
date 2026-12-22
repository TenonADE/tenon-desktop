// 桌面端自己的偏好（语言、外观），存在 userData 的 settings.json。
import { readFileSync, writeFileSync } from "node:fs";

export type Settings = Record<string, unknown>;

/** 没有文件或内容损坏时按空设置处理。 */
export function readSettings(file: string): Settings {
  try {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof saved === "object" && saved !== null ? (saved as Settings) : {};
  } catch {
    return {};
  }
}

export function saveSettings(file: string, change: Settings): void {
  writeFileSync(file, JSON.stringify({ ...readSettings(file), ...change }));
}
