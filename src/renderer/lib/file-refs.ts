// 从对话文字里认出项目内的文件，供点击后在面板里打开。认不准的都当普通文字，宁可少认。
import type { SessionItem } from "@tenonade/protocol";
import { relativePath } from "./steps";

export interface FileRef {
  /** 相对任务目录。 */
  path: string;
  line?: number;
}

const EXTENSIONS = new Set((
  "ts tsx mts cts js jsx mjs cjs vue svelte astro json jsonc json5 ndjson md mdx txt css scss sass less html htm xml svg yml yaml toml ini conf " +
  "lock sh bash zsh fish ps1 py ipynb rb go rs java kt kts swift m mm c h cc cpp hpp cs php lua dart ex exs erl hs ml scala clj sql graphql gql proto " +
  "prisma tf gradle plist csv tsv log diff patch png jpg jpeg gif webp avif ico pdf"
).split(" "));
const NAMES = new Set(["Makefile", "Dockerfile", "Gemfile", "Rakefile", "Podfile", "Procfile", "LICENSE", "NOTICE", "CODEOWNERS"]);
const HOST = /^(localhost|([\w-]+\.)+(com|org|net|io|dev|ai|app|cn|co))$/i;

/** 末尾的 :12、:12:5、:12-20、#L12 和 #L12-L20。 */
function split(text: string): FileRef {
  const [, path, colon, hash] = /^(.*?)(?::(\d+)(?:[:-]\d+)?|#L(\d+)(?:-L?\d+)?)?$/s.exec(text)!;
  const line = Number(colon ?? hash);
  return { path: path!, ...(line > 0 && { line }) };
}

/** 项目内的路径改成相对写法，项目外的返回 undefined。 */
export function projectPath(path: string, root: string | undefined): string | undefined {
  const relative = relativePath(path, root).replace(/^(\.\/)+/, "");
  if (!root || !relative || relative === root || relative.startsWith("/") || relative.startsWith("~") || relative.split("/").includes("..")) return;
  return relative;
}

function isFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return NAMES.has(name) || EXTENSIONS.has(/.\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? "");
}

/** Markdown 链接指向的文件。网址、锚点、目录和项目外的路径返回 undefined。 */
export function linkedFile(href: string, root: string | undefined): FileRef | undefined {
  let text: string;
  try {
    text = decodeURIComponent(href.replace(/^file:\/\/(localhost)?(?=\/)/, ""));
  } catch {
    return;
  }
  const { path, line } = split(text);
  if (/[:?#]/.test(path) || HOST.test(path.split("/")[0]!)) return;
  const relative = projectPath(path, root);
  if (relative && isFile(relative)) return { path: relative, ...(line && { line }) };
}

/** 行内代码可能提到的文件。sure 为假时只是一个文件名，还要在这个任务用过的文件里找到才算。 */
export function mentionedFile(text: string, root: string | undefined): FileRef & { sure: boolean } | undefined {
  if (!/^[\w./][\p{L}\p{N}\w./+@[\]:#-]*$/u.test(text)) return;
  const file = linkedFile(text, root);
  return file && { ...file, sure: split(text).path.includes("/") };
}

const cache = new WeakMap<readonly SessionItem[], string[]>();

/** 这个任务的工具读过、改过的项目内文件。条目没变时沿用上次的结果。 */
export function usedFiles(items: readonly SessionItem[], root: string): string[] {
  let files = cache.get(items);
  if (!files) {
    files = [...new Set(items.flatMap((item) => item.type !== "tool" ? [] :
      [...item.locations, ...item.content.filter((content) => content.type === "diff")].flatMap(({ path }) => projectPath(path, root) ?? [])))];
    cache.set(items, files);
  }
  return files;
}

/** 带目录的按原样打开，以免打开另一个目录里结尾相同的文件。只有文件名时，用过的文件里唯一对得上才算。 */
export function resolveMention({ path, sure }: { path: string; sure: boolean }, used: readonly string[]): string | undefined {
  if (sure || used.includes(path)) return path;
  const matches = used.filter((file) => file.endsWith("/" + path));
  return matches.length === 1 ? matches[0] : undefined;
}
