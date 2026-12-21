import { useShallow } from "zustand/react/shallow";
import { superAgent } from "@/lib/plugins";
import { cn } from "@/lib/cn";
import { selectSession } from "@/state/actions";
import { isScratch, selectRowStatus, useApp } from "@/state/store";
import { StatusSlot } from "./status-slot";
import { useT } from "@/i18n";

export function SessionRow({ id }: { id: string }) {
  const t = useT();
  const title = useApp((state) => state.sessions[id]?.session?.title);
  const selected = useApp((state) => state.selectedId === id);
  const status = useApp((state) => selectRowStatus(state, id));
  return (
    <button
      type="button"
      onClick={() => selectSession(id)}
      className={cn(
        "flex h-7 w-full min-w-0 items-center gap-2 rounded-md pr-1.5 pl-2.5 text-left",
        selected ? "bg-selected text-fg" : "text-fg-muted hover:bg-hover hover:text-fg",
        status === "unread" && !selected && "font-medium text-fg",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{title || t("common.unnamedSession")}</span>
      <StatusSlot status={status} />
    </button>
  );
}

/** “无项目”分组的键，不会和项目 ID 冲突。 */
const SCRATCH = "\u0000scratch";
const AGENTS = "\u0000agents";

/** 按项目分组的会话列表。 */
export function SessionList() {
  const t = useT();
  const projects = useApp((state) => state.projects);
  const order = useApp((state) => state.sessionOrder);
  const projectOf = useApp(
    useShallow((state) => state.sessionOrder.map((id) => {
      const session = state.sessions[id]?.session;
      return superAgent(session?.plugins) ? AGENTS : session?.projectId ?? "";
    })),
  );
  // 临时工作区的会话合并到“无项目”分组，放在最后。
  const scratch = new Set(projects.filter(isScratch).map((project) => project.id));
  const byProject = new Map<string, string[]>();
  if (projectOf.includes(AGENTS)) byProject.set(AGENTS, []);
  for (const project of projects) if (!isScratch(project)) byProject.set(project.id, []);
  order.forEach((id, index) => {
    const projectId = scratch.has(projectOf[index] ?? "") ? SCRATCH : (projectOf[index] ?? "");
    byProject.set(projectId, [...(byProject.get(projectId) ?? []), id]);
  });
  const scratchIds = byProject.get(SCRATCH);
  byProject.delete(SCRATCH);
  if (scratchIds) byProject.set(SCRATCH, scratchIds);

  return (
    <nav className="flex flex-col gap-3 px-2 pb-3">
      {[...byProject].map(([projectId, ids]) => (
        <section key={projectId}>
          <h3 className="px-2.5 pb-1 text-[11px] font-medium text-fg-subtle">
            {projectId === AGENTS ? t("app.superAgent") : projectId === SCRATCH ? t("sessions.noProject") : (projects.find((project) => project.id === projectId)?.name ?? t("sessions.other"))}
          </h3>
          <div className="flex flex-col gap-px">
            {ids.map((id) => (
              <SessionRow key={id} id={id} />
            ))}
          </div>
        </section>
      ))}
    </nav>
  );
}
