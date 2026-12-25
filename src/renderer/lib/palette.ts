// 命令面板的对话和项目搜索。纯函数，不依赖 React。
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
