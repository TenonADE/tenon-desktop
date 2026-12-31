import { GlobeIcon, ListChecksIcon, NotePencilIcon, StackIcon } from "@/components/ui/icons.gen";
import { useT } from "@/i18n";
import { openSnapshot } from "@/state/panels";
import { LocalMark } from "./ui/place-icons";
import { LOCAL_HOST, oneComputer, useApp } from "@/state/store";
import { deviceHost, deviceName, openTodo, workbenchOnline } from "@/state/workbench";

export function WorkbenchComputer({ chat, hostId, deviceId, name, separate }: {
  separate?: boolean; chat?: string; hostId?: string; deviceId?: string; name?: string;
}) {
  const t = useT();
  const single = useApp(oneComputer);
  const label = useApp(s => (hostId && s.hosts[hostId]?.name) || name || (deviceId && deviceName(s.hosts, deviceId)));
  if (single || hostId === LOCAL_HOST && chat === hostId) return null;
  return <span className="inline-flex max-w-36 items-center gap-1 text-meta text-fg-muted">
    {separate && " · "}<span className="truncate">{label || t("panels.otherComputer")}</span><LocalMark hostId={hostId} /></span>;
}

export const artifactIcons = { html: GlobeIcon, note: NotePencilIcon, canvas: StackIcon };
export const resourceIcons = { todo: ListChecksIcon, artifact: StackIcon };

export function WorkbenchLink({ hostId: chat, deviceId, name, kind, id, title, card, draft }: {
  hostId: string; deviceId?: string; name?: string; kind: keyof typeof resourceIcons; id: string; title: string; card?: boolean; draft?: boolean;
}) {
  const t = useT();
  const host = useApp(s => deviceId ? deviceHost(s.hosts, deviceId) : s.hosts[chat]);
  const enabled = workbenchOnline(host);
  const todo = enabled && kind === "todo" ? host?.todos?.find(item => item.id === id) : undefined;
  const artifact = enabled && kind === "artifact" ? host?.artifacts?.find(item => item.id === id) : undefined;
  const project = todo?.projectId && host?.projects.find(p => p.id === todo.projectId);
  const Icon = artifact ? artifactIcons[artifact.kind] : resourceIcons[kind];
  const deleted = enabled && (kind === "todo" ? !todo && host?.todoStatus === "ready"
    : host?.removedArtifacts?.has(id) || !artifact && host?.artifactStatus === "ready");
  const label = todo?.title ?? artifact?.title ?? title;
  const description = kind === "artifact" ? artifact ? t(`artifacts.${artifact.kind}`) : t("artifacts.title")
    : !draft ? t("workbench.todos")
    : todo?.artifact ? t("workbench.fromArtifact", { title: todo.artifact.title })
    : project ? t("workbench.projectTodo", { name: project.name })
    : todo && !todo.projectId ? t("workbench.globalTodo") : t("workbench.todos");
  return <button type="button" disabled={!enabled || !!deleted} title={host?.connection.status === "open" && !host.features.unifiedWorkbench ? t("workbench.upgrade", { name: host.name }) : label}
    onClick={() => kind === "artifact" ? openSnapshot(host!.id, id, label) : openTodo(host!.id, id)}
    className={card ? "flex min-w-0 flex-1 items-center gap-2 text-left text-ui text-fg enabled:hover:text-link" :
      "flex min-w-0 items-center gap-1 text-meta enabled:hover:underline"}>
    <Icon className={card ? "size-icon-toolbar shrink-0 text-fg-muted" : "size-icon-sm shrink-0"} />
    {card ? <span className="min-w-0"><span className="block truncate font-medium">{label}</span>
      <span className="block truncate text-meta text-fg-muted">{description}</span></span> : <span className="truncate">@{label}</span>}
    <WorkbenchComputer chat={chat} hostId={host?.id} deviceId={deviceId} name={name} />
    {deleted ? t("workbench.deleted") : todo && !draft && <span className="shrink-0 text-meta text-fg-muted">{t(`workbench.${todo.status}`)}</span>}
  </button>;
}
