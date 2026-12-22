import { ChevronRight, Folder, FolderOpen, Plus, Waypoints } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import { foldTasks, groupTasks, type TaskGroup } from "@/lib/sidebar-groups";
import { newDraft, setDraft } from "@/state/actions";
import { groupKey, toggleExpanded, toggleFolded, useShell } from "@/state/shell";
import { selectRowStatus, useApp } from "@/state/store";
import { Fold } from "./fold";
import { ProjectIcon } from "./project-icon";
import { TaskItem } from "./task-item";
import { TaskPreview } from "./task-preview";
import { useGlide } from "./use-glide";

/** 等你处理和正在做的任务，不会被“再显示 N 个”藏起来。 */
const BUSY: RowStatus[] = ["waiting", "running", "background", "starting"];

function Group({ group, keep }: { group: TaskGroup; keep: Set<string> }) {
  const t = useT();
  const key = groupKey(useApp((state) => state.host?.id), group.key);
  const open = useShell((state) => !state.folded[key]);
  const all = useShell((state) => state.expanded[key]);
  const { visible, hidden } = foldTasks(group.tasks, keep);
  const name = group.name ?? t(group.kind === "agents" ? "app.superAgent" : group.kind === "scratch" ? "sessions.noProject" : "sessions.other");
  const project = group.kind === "project";
  const Icon = group.kind === "agents" ? Waypoints : open ? FolderOpen : Folder;
  return (
    <section>
      <div data-row className="group relative mb-0.5 flex h-7.5 items-center rounded-md pr-1 pl-0.5">
        {project ? <ProjectIcon storeKey={key} name={name} open={open} /> : (
          <span className="flex size-6 shrink-0 items-center justify-center text-fg-subtle"><Icon aria-hidden className="size-4" /></span>
        )}
        <h3 className="h-full min-w-0 flex-1 font-normal">
          <button
            type="button"
            aria-label={project ? t("sidebar.project", { name }) : name}
            aria-expanded={open}
            onClick={() => toggleFolded(key)}
            className="flex size-full items-center gap-1.5 rounded-md px-1 text-left text-fg-body outline-none group-hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            <span className="truncate">{name}</span>
            <ChevronRight className={cn("size-3.5 shrink-0 text-fg-subtle transition-[transform,opacity]", open && "rotate-90 opacity-0 group-hover:opacity-100")} />
          </button>
        </h3>
        {project && (
          <Tooltip content={t("sidebar.newTaskIn")} side="right">
            <button
              type="button"
              aria-label={t("sidebar.newTaskIn")}
              onClick={() => { newDraft(); setDraft({ projectId: group.key }); }}
              className="flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted opacity-0 outline-none group-hover:opacity-100 hover:bg-selected hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus"
            >
              <Plus className="size-3.5" />
            </button>
          </Tooltip>
        )}
      </div>
      <Fold open={open}>
        <ul>{(all ? group.tasks : visible).map((task) => <TaskItem key={task.id} node={task} />)}</ul>
        {group.tasks.length === 0 && <p className="flex h-7 items-center pl-7.5 text-[12.5px] text-fg-subtle">{t("sidebar.empty")}</p>}
        {hidden > 0 && (
          <button
            type="button" data-row onClick={() => toggleExpanded(key)}
            className="mb-0.5 flex h-7 w-full items-center rounded-md pl-7.5 text-[12.5px] text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            {all ? t("sidebar.showLess") : t("sidebar.showMore", { count: hidden })}
          </button>
        )}
      </Fold>
    </section>
  );
}

/** 按总管、项目、无项目分组的任务列表。 */
export function SessionList() {
  const projects = useApp((state) => state.projects);
  const order = useApp((state) => state.sessionOrder);
  const sessions = useApp(useShallow((state) => order.map((id) => state.sessions[id]?.session)));
  const kept = useApp(useShallow((state) => order.filter((id) => id === state.selectedId || BUSY.includes(selectRowStatus(state, id)))));
  const groups = useMemo(
    () => groupTasks(projects, order, Object.fromEntries(order.map((id, index) => [id, sessions[index]]))),
    [projects, order, sessions],
  );
  const keep = useMemo(() => new Set(kept), [kept]);
  const { glide, handlers } = useGlide();
  return (
    <nav className="relative mx-2 pb-3" {...handlers}>
      <div ref={glide} aria-hidden className="glide pointer-events-none absolute inset-x-0 top-0 rounded-md bg-hover" />
      {groups.map((group) => <Group key={group.key} group={group} keep={keep} />)}
      <TaskPreview />
    </nav>
  );
}
