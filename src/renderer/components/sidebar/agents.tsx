import { ChevronRight } from "lucide-react";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { toggleFolded, useShell } from "@/state/shell";
import { Fold } from "./fold";
import { TaskItem } from "./task-item";
import { useTopTasks } from "./use-tasks";

/** 显示的电脑上的总管，每个一行。派出的任务在各自的项目下，这里只带话题和原生子助手。没有总管时不显示。 */
export function Agents() {
  const t = useT();
  const { agents, topics } = useTopTasks();
  const open = useShell((state) => !state.folded.agents);
  if (!agents.length) return null;
  return (
    <section aria-label={t("app.superAgent")} className="mb-2">
      <h3 className="font-normal">
        <button
          type="button" aria-expanded={open} onClick={() => toggleFolded("agents")}
          className="group flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
        >
          {t("app.superAgent")}
          <ChevronRight aria-hidden className={cn("size-3.5 transition-[transform,opacity]", open && "rotate-90 opacity-0 group-hover:opacity-100")} />
        </button>
      </h3>
      <Fold open={open}>
        <ul>{agents.map((task) => <TaskItem key={task.id} node={task} topics={topics[task.id]} pinnable={false} computer />)}</ul>
      </Fold>
    </section>
  );
}
