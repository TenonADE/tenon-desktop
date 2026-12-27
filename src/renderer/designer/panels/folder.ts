// 演示项目的文件夹。文件、Git、终端三个面板看的是同一份内容。
import type { Entry } from "../../../../../plugins/files/src/messages";
import type { Repo } from "./repo";

/** 文字直接存，其余只存种类和大小。图片的 data 是 Base64。 */
export type Content = string | { kind: "image" | "binary" | "large" | "denied"; size: number; data?: string; reason?: "special" | "failed" };
export type Tree = ReadonlyMap<string, Content>;

export const HOME = "/Users/demo";
export const absolute = (path: string) => path.replace(/^~(?=\/|$)/, HOME);
/** 把相对或绝对路径换成相对 cwd 的写法，在外面时返回 undefined。 */
export function relativeTo(cwd: string, path: string): string | undefined {
  const parts: string[] = [];
  for (const part of (/^[~/]/.test(path) ? absolute(path) : `${cwd}/${path}`).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  const full = "/" + parts.join("/");
  return full === cwd ? "" : full.startsWith(cwd + "/") ? full.slice(cwd.length + 1) : undefined;
}

export class Folder {
  readonly work = new Map<string, Content>();
  /** 不是普通文件的条目：空文件夹、指向外面的链接。键是所在的目录。 */
  extra: Record<string, Entry[]> = {};
  /** 没有权限读取的目录。 */
  denied: string[] = [];
  ignored = [".git"];
  repos: Repo[] = [];
  private readonly watchers = new Set<() => void>();

  constructor(readonly path: string) {}

  get name() { return this.path.slice(this.path.lastIndexOf("/") + 1); }

  watch(run: () => void): () => void {
    this.watchers.add(run);
    return () => this.watchers.delete(run);
  }

  changed(): void {
    for (const run of this.watchers) run();
  }

  isIgnored(path: string): boolean {
    return this.ignored.some((item) => path === item || path.startsWith(item + "/") || item.startsWith("*") && path.endsWith(item.slice(1)));
  }

  /** 目录里的条目，目录在前。没有这个目录时返回 undefined。 */
  list(directory: string): Entry[] | undefined {
    const prefix = directory && directory + "/";
    const entries = new Map<string, Entry>();
    const add = (entry: Entry) => entries.set(entry.name, { ...entry, ...(this.isIgnored(prefix + entry.name) && { ignored: true }) });
    for (const path of this.work.keys()) {
      if (!path.startsWith(prefix)) continue;
      const [name, ...rest] = path.slice(prefix.length).split("/") as [string, ...string[]];
      add({ name, kind: rest.length ? "dir" : "file" });
    }
    for (const [at, items] of Object.entries(this.extra)) {
      if (at === directory) items.forEach(add);
      else if (at.startsWith(prefix)) add({ name: at.slice(prefix.length).split("/")[0]!, kind: "dir" });
    }
    for (const at of this.denied) {
      if (at.startsWith(prefix) && at !== directory) add({ name: at.slice(prefix.length).split("/")[0]!, kind: "dir" });
    }
    if (directory && !entries.size && !this.isEmptyFolder(directory)) return;
    const order = new Intl.Collator("en", { numeric: true });
    return [...entries.values()].toSorted((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || order.compare(a.name, b.name));
  }

  private isEmptyFolder(directory: string): boolean {
    const at = directory.lastIndexOf("/");
    return !!this.extra[directory.slice(0, Math.max(0, at))]?.some(({ name, kind }) => kind === "dir" && name === directory.slice(at + 1));
  }
}

/** 读一份样例文本：每个文件以“=== 路径”开头。 */
export function parseFiles(text: string): Record<string, string> {
  return Object.fromEntries(text.split(/^=== /m).slice(1).map((part) => {
    const end = part.indexOf("\n");
    return [part.slice(0, end), part.slice(end + 1).trimEnd() + "\n"];
  }));
}
