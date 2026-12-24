import type { ReactNode } from "react";
import { useT } from "@/i18n";
import type { SidebarTasks, TaskNode } from "@/lib/sidebar-groups";
import { Agents } from "./agents";
import { NeedsYou } from "./needs-you";
import { HALF, X0 } from "./row";
import { TaskItem, TaskPlace } from "./task-item";

const heading = "flex h-6.5 items-center gap-1.5 px-2 text-xs font-medium text-fg-subtle";

function Section({ name, children }: { name: string; children: ReactNode }) {
  return <section aria-label={name} className="mt-3.5"><h3 className={heading}>{name}</h3>{children}</section>;
}

const list = (tasks: TaskNode[]) =>
  <ul>{tasks.map((node) => <TaskItem key={node.id} node={node} x={X0 + HALF} detail={<TaskPlace id={node.id} />} time={false} />)}</ul>;

/** 显示的电脑上的对话，按最近活动排列，不含话题和稍后提醒。 */
export function AllTasks({ agents, topics, pinned, tasks }: SidebarTasks) {
  const t = useT();
  return (
    <>
      <NeedsYou foldable={false} />
      {agents.length > 0 && <div className="mt-3.5"><h3 className={heading}>{t("app.superAgent")}</h3><Agents agents={agents} topics={topics} x={X0 + HALF} /></div>}
      {pinned.length > 0 && <Section name={t("sidebar.pinned")}>{list(pinned)}</Section>}
      {tasks.length > 0 && <Section name={t("view.all")}>{list(tasks)}</Section>}
      {!pinned.length && !tasks.length && <p className="px-2 pt-1 text-[12.5px] text-fg-subtle">{t("sidebar.empty")}</p>}
    </>
  );
}
