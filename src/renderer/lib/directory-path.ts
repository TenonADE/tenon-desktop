// 分隔符由目录所在的电脑决定，UNC 共享名和盘符都是根，不能再向上。
export function pathCrumbs(path: string) {
  const root = path.match(/^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\?|\/)/)?.[0] ?? "";
  const result = [{ name: root, path: root }];
  const windows = root !== "/";
  let prefix = root;
  for (const name of path.slice(root.length).split(windows ? /[\\/]/ : "/").filter(Boolean)) {
    prefix += (prefix.endsWith(windows ? "\\" : "/") || prefix.endsWith("/") ? "" : windows ? "\\" : "/") + name;
    result.push({ name, path: prefix });
  }
  return result;
}

export function expandHome(path: string, home?: string) {
  const trimmed = path.trim();
  if (!home || !/^~([\\/]|$)/.test(trimmed)) return trimmed;
  return home.replace(/[\\/]$/, "") + trimmed.slice(1) || "/";
}

// 回车和按钮共用。协议按 Unicode 码点限制文件夹名，非法参数会导致连接中断。
export function directoryInputError(mode: "path" | "folder", value: string) {
  const text = value.trim();
  if (mode === "path") return text ? undefined : "directory.emptyPath";
  if (!text || text === "." || text === ".." || /[\\/\0]/.test(text) || [...text].length > 255) return "directory.badName";
}
