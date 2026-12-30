import { ListChecksIcon, NotePencilIcon, StackIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { artifactsEnabled } from "@/state/artifacts";
import { openNotePanel, openSnapshot } from "@/state/panels";
import { useApp } from "@/state/store";
import { noteSource, openTodo, todosOnline } from "@/state/workbench";

export const resourceIcons = { todo: ListChecksIcon, note: NotePencilIcon, artifact: StackIcon };

export function WorkbenchLink({ hostId, kind, id, title, card, draft }: {
  hostId: string; kind: keyof typeof resourceIcons; id: string; title: string; card?: boolean; draft?: boolean;
}) {
  const t = useT();
  const enabled = useApp(s => kind === "artifact" ? artifactsEnabled(s.hosts[hostId]) : todosOnline(s.hosts[hostId]));
  const todo = useApp(s => kind === "todo" ? s.hosts[hostId]?.todos?.find(item => item.id === id) : undefined);
  const project = useApp(s => todo?.projectId && s.hosts[hostId]?.projects.find(p => p.id === todo.projectId));
  const note = useApp(s => kind === "note" ? s.hosts[hostId]?.notes?.find(item => item.id === id) : undefined);
  const Icon = resourceIcons[kind];
  const deleted = useApp(s => kind === "todo" ? !todo && s.hosts[hostId]?.todoStatus === "ready"
    : kind === "note" && !note && s.hosts[hostId]?.noteStatus === "ready");
  const description = !draft ? t(kind === "note" ? "notes.title" : "workbench.todos") : note ? t("notes.ref", { source: noteSource(note) || t("notes.self"), count: note.imageCount })
    : todo?.note ? t("workbench.fromNote", { title: todo.note.title })
    : project ? t("workbench.projectTodo", { name: project.name })
    : todo && !todo.projectId ? t("workbench.globalTodo") : t(kind === "note" ? "notes.title" : "workbench.todos");
  if (!draft && kind !== "artifact" && (!enabled || deleted)) return <span className="truncate text-meta text-fg-muted">
    {description} · {title}{deleted && " · " + t("workbench.deleted")}
  </span>;
  return <button type="button" disabled={!enabled} title={title}
    onClick={() => kind === "artifact" ? openSnapshot(hostId, id, title) : kind === "note" ? openNotePanel(hostId, id, title) : openTodo(hostId, id)}
    className={card ? "flex min-w-0 flex-1 items-center gap-2 text-left text-ui text-fg enabled:hover:text-link" :
      "flex min-w-0 items-center gap-1 text-meta enabled:hover:underline"}>
    <Icon className={card ? "size-icon-toolbar shrink-0 text-fg-muted" : "size-icon-sm shrink-0"} />
    {card ? <span className="min-w-0"><span className="block truncate font-medium">{title}</span>
      <span className="block truncate text-meta text-fg-muted">{description}</span></span> : <span className="truncate">@{title}</span>}
  </button>;
}
