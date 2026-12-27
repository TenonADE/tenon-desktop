// 文件面板的插件进程那一侧。消息和分段方式同 plugins/files/src。
import { extension, IMAGE_TYPES, type Failure, type ToPage, type ToProcess } from "../../../../../plugins/files/src/messages";
import { CHUNK, decodeBytes, encodeBytes } from "../../lib/attachments";
import { relativeTo, type Content, type Folder } from "./folder";
import type { OpenProcess } from "./host";

const ENTRIES = 2000;
const RESULTS = 100;

/** 关掉标签后记住的样子，再打开时还原。 */
const remembered = new WeakMap<Folder, unknown>();

function find(folder: Folder, query: string, all: boolean) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [...folder.work.keys()].filter((path) => all || !folder.isIgnored(path)).flatMap((path) => {
    const text = path.toLowerCase();
    const name = text.slice(text.lastIndexOf("/") + 1);
    if (!words.every((word) => text.includes(word))) return [];
    return [{ path, rank: words.reduce((sum, word) => sum + (name.startsWith(word) ? 1 : name.includes(word) ? 2 : 4), 0) }];
  }).toSorted((a, b) => a.rank - b.rank || a.path.length - b.path.length);
  return { paths: matches.slice(0, RESULTS).map(({ path }) => path), more: matches.length > RESULTS };
}

const bytesOf = (content: Content) => typeof content === "string" ? new TextEncoder().encode(content) : decodeBytes(content.data ?? "");

export const openFiles: OpenProcess = ({ folder: opened }, post) => {
  const folder = opened!;
  const push = (message: ToPage) => post({ ...message });
  /** 已展开的目录和上次发出的内容。 */
  const listed = new Map<string, string>();
  let preview: { path: string; content?: Content } | undefined;
  let state: unknown;

  const list = (path: string, always: boolean) => {
    const entries = folder.denied.includes(path) ? undefined : folder.list(path);
    if (!entries) {
      listed.delete(path);
      return push({ type: "dirFailed", path, reason: folder.denied.includes(path) ? "denied" : "missing" });
    }
    const content = JSON.stringify(entries);
    if (!always && listed.get(path) === content) return;
    listed.set(path, content);
    for (let at = 0; at === 0 || at < entries.length; at += ENTRIES) {
      push({ type: "dir", path, entries: entries.slice(at, at + ENTRIES), first: at === 0, last: at + ENTRIES >= entries.length });
    }
  };

  const read = ({ type, id, path: wanted }: Extract<ToProcess, { type: "open" | "image" }>) => {
    const failed = (reason: Failure, path = wanted) => push({ type: "fileFailed", id, path, reason });
    const path = relativeTo(folder.path, wanted);
    if (path === undefined) return failed("outside");
    const content = folder.work.get(path);
    if (type === "open") preview = { path, content };
    if (content === undefined) return failed(folder.list(path) ? "directory" : "missing", path);
    if (typeof content !== "string" && content.kind === "denied") return failed(content.reason ?? "denied", path);
    const bytes = bytesOf(content);
    const kind = typeof content === "string" ? extension(path) in IMAGE_TYPES ? "image" : "text" : content.kind as "image" | "binary" | "large";
    push({ type: "file", id, path, kind, size: typeof content === "string" ? bytes.length : content.size });
    if (kind === "binary" || kind === "large") return;
    for (let at = 0; at === 0 || at < bytes.length; at += CHUNK) {
      push({ type: "chunk", id, data: encodeBytes(bytes.subarray(at, at + CHUNK)), last: at + CHUNK >= bytes.length });
    }
  };

  const unwatch = folder.watch(() => {
    for (const path of listed.keys()) list(path, false);
    if (preview && folder.work.get(preview.path) !== preview.content) {
      preview.content = folder.work.get(preview.path);
      push({ type: "changed", path: preview.path });
    }
  });

  return {
    receive(payload) {
      const message = payload as unknown as ToProcess;
      switch (message.type) {
        case "list": return list(message.path, true);
        case "collapse":
          for (const path of listed.keys()) if (path === message.path || path.startsWith(message.path + "/")) listed.delete(path);
          return;
        case "open": case "image": return read(message);
        case "find": return push({ type: "found", id: message.id, ...find(folder, message.query, message.all) });
        case "remember":
          state = message.state;
          return;
        case "recall": return push({ type: "recalled", state: remembered.get(folder) ?? null });
      }
    },
    close(reason) {
      if (reason === "closed" && state) remembered.set(folder, state);
      unwatch();
    },
  };
};
