import { ListChecksIcon, NotePencilIcon, StackIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { artifactsEnabled } from "@/state/artifacts";
import { openNotePanel, openSnapshot } from "@/state/panels";
import { LocalMark } from "./ui/place-icons";
import { MentionLink } from "./mention-link";
import { LOCAL_HOST, oneComputer, useApp } from "@/state/store";
import { deviceHost, deviceName, noteSource, openTodo, todosOnline } from "@/state/workbench";

export function WorkbenchComputer({ chat, hostId, deviceId, name }: {
  chat?: string; hostId?: string; deviceId?: string; name?: string;
}) {
  const t = useT();
  const single = useApp(oneComputer);
  const label = useApp(s => (hostId && s.hosts[hostId]?.name) || name || (deviceId && deviceName(s.hosts, deviceId)));
  if (single || hostId === LOCAL_HOST && chat === hostId) return null;
  return <span className="inline-flex max-w-36 items-center gap-1 text-meta text-fg-muted">
    <span className="truncate">{label || t("panels.otherComputer")}</span><LocalMark hostId={hostId} /></span>;
}

export const resourceIcons = { todo: ListChecksIcon, note: NotePencilIcon, artifact: StackIcon };

export function WorkbenchLink({ hostId: chat, deviceId, name, kind, id, title, card, draft, mention }: {
  hostId: string; deviceId?: string; name?: string; kind: keyof typeof resourceIcons; id: string; title: string; card?: boolean; draft?: boolean;
  mention?: { start?: number; hidden?: boolean };
}) {
  const t = useT();
  const host = useApp(s => deviceId ? deviceHost(s.hosts, deviceId) : s.hosts[chat]);
  const enabled = kind === "artifact" ? artifactsEnabled(host) : todosOnline(host);
  const todo = enabled && kind === "todo" ? host?.todos?.find(item => item.id === id) : undefined;
  const note = enabled && kind === "note" ? host?.notes?.find(item => item.id === id) : undefined;
  const artifact = enabled && kind === "artifact" ? host?.artifacts?.find(item => item.id === id) : undefined;
  const project = todo?.projectId && host?.projects.find(p => p.id === todo.projectId);
  const Icon = resourceIcons[kind];
  const deleted = enabled && (kind === "todo" ? !todo && host?.todoStatus === "ready"
    : kind === "note" ? !note && host?.noteStatus === "ready" : host?.removedArtifacts?.has(id) || !artifact && host?.artifactStatus === "ready");
  const label = todo?.title ?? note?.title ?? artifact?.title ?? title;
  const open = !host || !enabled || deleted ? undefined : () =>
    kind === "artifact" ? openSnapshot(host.id, id, label) : kind === "note" ? openNotePanel(host.id, id, label) : openTodo(host.id, id);
  if (mention) {
    const computer = host?.name ?? name;
    const type = t(kind === "artifact" ? "artifacts.title" : kind === "note" ? "notes.title" : "workbench.todos");
    const target = [type, "@" + title, deviceId && computer].filter(Boolean).join(" · ");
    return <MentionLink {...mention} label={"@" + title} name={target}
      hint={deleted ? t("workbench.deleted") : computer} open={open} />;
  }
  const description = !draft ? t(kind === "note" ? "notes.title" : "workbench.todos") : note ? t("notes.ref", { source: noteSource(note) || t("notes.self"), count: note.imageCount })
    : todo?.note ? t("workbench.fromNote", { title: todo.note.title })
    : project ? t("workbench.projectTodo", { name: project.name })
    : todo && !todo.projectId ? t("workbench.globalTodo") : t(kind === "note" ? "notes.title" : "workbench.todos");
  return <button type="button" disabled={!open} title={label} onClick={open}
    className={card ? "flex min-w-0 flex-1 items-center gap-2 text-left text-ui text-fg enabled:hover:text-link" :
      "flex min-w-0 items-center gap-1 text-meta enabled:hover:underline"}>
    <Icon className={card ? "size-icon-toolbar shrink-0 text-fg-muted" : "size-icon-sm shrink-0"} />
    {card ? <span className="min-w-0"><span className="block truncate font-medium">{label}</span>
      <span className="block truncate text-meta text-fg-muted">{description}</span></span> : <span className="truncate">@{label}</span>}
    <WorkbenchComputer chat={chat} hostId={host?.id} deviceId={deviceId} name={name} />
    {deleted ? t("workbench.deleted") : todo && !draft && <span className="shrink-0 text-meta text-fg-muted">{t(`workbench.${todo.status}`)}</span>}
  </button>;
}
