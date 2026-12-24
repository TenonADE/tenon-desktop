import { useT } from "@/i18n";
import type { TaskNode } from "@/lib/sidebar-groups";
import { AgentItem } from "./task-item";

/** 显示的电脑上的总管，每个一行，x 是图标左缘。dispatched 是各总管派出的、没有在别处列出的任务。没有总管时不显示。 */
export function Agents({ agents, topics, dispatched, x }: { agents: TaskNode[]; topics: Record<string, TaskNode[]>; dispatched?: Record<string, TaskNode[]>; x: number }) {
  const t = useT();
  if (!agents.length) return null;
  return (
    <section aria-label={t("app.superAgent")}>
      <ul>{agents.map((node) => <AgentItem key={node.id} node={node} x={x} topics={topics[node.id]} hidden={dispatched?.[node.id]} />)}</ul>
    </section>
  );
}
