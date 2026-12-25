// 命令面板的对话和项目搜索。纯函数，不依赖 React。
import type { MessageMatch, MessageMatches } from "@tenonade/protocol";
import type { RowStatus } from "./row-status";

export interface PaletteTask {
  id: string;
  title: string;
  project: string;
  status: RowStatus;
}

export interface PaletteProject {
  id: string;
  title: string;
  path: string;
  projectId: string;
  hostId: string;
}

const rank = (status: RowStatus) => (status === "waiting" ? 0 : status === "running" || status === "background" || status === "starting" ? 1 : 2);

/** 每个词都要出现。没有输入时全部符合。 */
export const matches = (query: string, text: string) =>
  query.toLowerCase().split(/\s+/).every((word) => text.toLowerCase().includes(word));

/** 按标题和项目名找任务。等你处理的在最前，其次是进行中的；没有输入时只列前 6 条。 */
export function searchTasks(tasks: PaletteTask[], query: string): PaletteTask[] {
  const found = tasks.filter((task) => matches(query, `${task.title} ${task.project}`))
    .toSorted((a, b) => rank(a.status) - rank(b.status));
  return query.trim() ? found : found.slice(0, 6);
}

/** 按名称和路径找项目，名称相符的在前。没有输入时不列，免得挤掉要接着做的。 */
export function searchProjects(projects: PaletteProject[], query: string): PaletteProject[] {
  if (!query.trim()) return [];
  return projects.filter((project) => matches(query, `${project.title} ${project.path}`))
    .toSorted((a, b) => Number(matches(query, b.title)) - Number(matches(query, a.title)));
}

/** 一组搜索结果，先列前 limit 条。 */
export interface ResultGroup<T> {
  id: string;
  label: string;
  items: T[];
  limit: number;
}

/** 一组末尾的“再显示 N 个”，more 是组的 ID。 */
export interface MoreRow {
  id: string;
  title: string;
  more: string;
  count: number;
}

const STEP = 20;

/** 去掉空的组，放不下的收成一行。pages 是各组点过几次“再显示”。 */
export const pageGroups = <T>(groups: ResultGroup<T>[], pages: Record<string, number>) => groups.filter(({ items }) => items.length).map(({ id, label, items, limit }) => {
  const shown = limit + (pages[id] ?? 0) * STEP;
  const rest = items.length - shown;
  const more: MoreRow[] = rest > 0 ? [{ id: `more/${id}`, title: "", more: id, count: Math.min(rest, STEP) }] : [];
  return { id, label, items: [...items.slice(0, shown), ...more] };
});

/** 搜到的一条消息。 */
export interface MessageRow extends MessageMatch {
  id: string;
  hostId: string;
}

/** 对话最后一条命中后面的“在这个对话里继续找”，inside 是那一条。 */
export interface InsideRow {
  id: string;
  title: string;
  inside: MessageRow;
}

/** 用一个词搜消息内容的进度。 */
export interface MessageSearch {
  rows: MessageRow[];
  /** 还有更多命中的对话。 */
  inside: string[];
  /** 每台电脑要多少条。 */
  limit: number;
  /** 搜完的电脑：当时要了多少条，再多要还有没有。 */
  hosts: Record<string, { limit: number; more: boolean }>;
  failed: string[];
}

export const MESSAGE_STEP = 20;
/** 协议允许的最多条数。 */
export const MESSAGE_MAX = 100;
/** 协议允许的搜索词长度，按码点算。更长的发出去会断开连接。 */
export const QUERY_MAX = 256;

export const newSearch: MessageSearch = { rows: [], inside: [], limit: MESSAGE_STEP, hosts: {}, failed: [] };

/** 记下一台电脑的结果，没有 result 是出错了。后到的接在后面，已有的不换位置。 */
export function addMatches(search: MessageSearch, hostId: string, limit: number, result?: MessageMatches): MessageSearch {
  const failed = search.failed.filter((id) => id !== hostId);
  if (!result) return { ...search, failed: [...failed, hostId] };
  const known = new Set(search.rows.map(({ id }) => id));
  const rows = result.matches.map((match): MessageRow => ({ ...match, id: `${match.sessionId}/${match.itemId}`, hostId }));
  return {
    ...search, failed,
    rows: [...search.rows, ...rows.filter(({ id }) => !known.has(id))],
    inside: [...new Set([...search.inside, ...(result.moreSessionIds ?? [])])],
    // 没到条数却还有更多，是每个对话的条数限制，多要也没有用。
    hosts: { ...search.hosts, [hostId]: { limit, more: result.hasMore && result.matches.length >= limit } },
  };
}

/** 还要去搜的电脑。 */
export const hostsLeft = ({ hosts, limit }: MessageSearch, hostIds: string[]) =>
  hostIds.filter((id) => !hosts[id] || (hosts[id].more && hosts[id].limit < limit));

/** 还有更多命中的对话，在它最后一条后面加一行。 */
export const messageRows = ({ rows, inside }: MessageSearch): (MessageRow | InsideRow)[] => rows.flatMap((row, at) =>
  inside.includes(row.sessionId) && rows.findLastIndex(({ sessionId }) => sessionId === row.sessionId) === at
    ? [row, { id: `inside/${row.sessionId}`, title: "", inside: row }] : [row]);

/** 命中的词前面留这么多字，免得被截到看不见的地方。 */
const LEAD = 20;

/** 命中的那句话，分成前、中、后三段。 */
export function hitParts({ snippet, matchStart, matchEnd }: Pick<MessageMatch, "snippet" | "matchStart" | "matchEnd">): [string, string, string] {
  const before = [...snippet.slice(0, matchStart)];
  return [(before.length > LEAD ? "…" : "") + before.slice(-LEAD).join(""), snippet.slice(matchStart, matchEnd), snippet.slice(matchEnd)];
}
