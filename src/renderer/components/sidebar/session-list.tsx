import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/cn";
import { selectSession } from "@/state/actions";
import { selectRowStatus, useApp } from "@/state/store";
import { StatusSlot } from "./status-slot";

export function SessionRow({ id }: { id: string }) {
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
      <span className="min-w-0 flex-1 truncate">{title || "未命名会话"}</span>
      <StatusSlot status={status} />
    </button>
  );
}

/** 按项目分组的会话列表。 */
export function SessionList() {
  const projects = useApp((state) => state.projects);
  const order = useApp((state) => state.sessionOrder);
  const projectOf = useApp(
    useShallow((state) => state.sessionOrder.map((id) => state.sessions[id]?.session?.projectId ?? "")),
  );
  const byProject = new Map<string, string[]>(projects.map((project) => [project.id, []]));
  order.forEach((id, index) => {
    const projectId = projectOf[index] ?? "";
    byProject.set(projectId, [...(byProject.get(projectId) ?? []), id]);
  });

  return (
    <nav className="flex flex-col gap-3 px-2 pb-3">
      {[...byProject].map(([projectId, ids]) => (
        <section key={projectId}>
          <h3 className="px-2.5 pb-1 text-[11px] font-medium text-fg-subtle">
            {projects.find((project) => project.id === projectId)?.name ?? "其他"}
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
