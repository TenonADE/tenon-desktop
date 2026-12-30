// 从对话文字里认出项目内的文件，供点击后在面板里打开。认不准的都当普通文字，宁可少认。
import type { SessionItem } from "@tenonade/protocol";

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

/** 第一个是实际工作目录，其余是这台电脑上已知的同仓库目录。 */
export type FileRoots = string | readonly string[] | undefined;

const slash = (path: string) => path.replaceAll("\\", "/");
const windows = /^[A-Za-z]:\//;
const starts = (path: string, prefix: string) => windows.test(path)
  ? path.toLowerCase().startsWith(prefix.toLowerCase()) : path.startsWith(prefix);

/** Git 和正文链接只认当前目录，不能拿工作树的显示路径在当前目录里定位。 */
export function projectPath(path: string, root: string | undefined): string | undefined {
  if (!root) return;
  const prefix = slash(root).replace(/\/$/, "") + "/";
  const file = slash(path);
  const relative = (starts(file, prefix) ? file.slice(prefix.length) : file).replace(/^(\.\/)+/, "");
  if (!relative || relative === "." || /^(?:\/|~|[a-z]:)/i.test(relative) || relative.split("/").includes("..")) return;
  return relative;
}

/** 桌面端按已知目录和并排工作树的布局识别候选文件，打开时由文件插件核实 Git 登记。 */
export function workspacePath(path: string, roots: FileRoots): string | undefined {
  const file = slash(path);
  if (file.split("/").includes("..")) return;
  const task = /^(.*-tasks\/[^/]+)\/(.+)$/.exec(file);
  for (const root of typeof roots === "string" ? [roots] : roots ?? []) {
    const relative = projectPath(file, root);
    if (relative) return relative;
    const dir = slash(root).replace(/\/$/, "");
    if (task && (starts(dir, task[1] + "/") || starts(file, dir + "-tasks/"))) return projectPath(file, task[1]);
  }
}

/** 只用于显示。会话可能在别的电脑上，按路径本身认主目录。 */
export function displayPath(path: string, roots: FileRoots): string {
  return workspacePath(path, roots) ?? slash(path).replace(/^(?:\/(?:Users|home)|[a-z]:\/Users)\/[^/]+(?=\/|$)/i, "~");
}

function isFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return NAMES.has(name) || EXTENSIONS.has(/.\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? "");
}

function decodeFilePath(href: string) {
  try {
    return decodeURIComponent(href.replace(/^file:\/\/(localhost)?(?=\/)/, ""));
  } catch {
    return;
  }
}

/** 仅作回复中读图记录的查找键，不把它当成能打开的项目文件。 */
export function absoluteImagePath(href: string) {
  const path = decodeFilePath(href);
  if (!path || !/^(?:\/(?!\/)|[a-z]:[\\/])/i.test(path) || /[\0?#]/.test(path) || slash(path).split("/").includes("..")) return;
  return path;
}

/** Markdown 链接指向的文件。网址、锚点、目录和项目外的路径返回 undefined。 */
export function linkedFile(href: string, root: string | undefined): FileRef | undefined {
  const text = decodeFilePath(href);
  if (!text) return;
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
