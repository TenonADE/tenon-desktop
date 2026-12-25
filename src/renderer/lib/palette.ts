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

/** 按标题和项目名找任务。等你处理的在最前，其次是进行中的；没有输入时只列前几条。 */
export function searchTasks(tasks: PaletteTask[], query: string): PaletteTask[] {
  return tasks.filter((task) => matches(query, `${task.title} ${task.project}`))
    .toSorted((a, b) => rank(a.status) - rank(b.status))
    .slice(0, query.trim() ? 20 : 6);
}

/** 按名称和路径找项目，名称相符的在前。没有输入时不列，免得挤掉要接着做的。 */
export function searchProjects(projects: PaletteProject[], query: string): PaletteProject[] {
  if (!query.trim()) return [];
  return projects.filter((project) => matches(query, `${project.title} ${project.path}`))
    .toSorted((a, b) => Number(matches(query, b.title)) - Number(matches(query, a.title)))
    .slice(0, 6);
}
