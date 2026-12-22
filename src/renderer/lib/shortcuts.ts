export const isMac = globalThis.window?.tenon?.platform === "darwin";

/** 按系统习惯显示快捷键：macOS 为 ⌘K，其他为 Ctrl+K。 */
export const shortcut = (key: string) => (isMac ? "⌘" : "Ctrl+") + key;
