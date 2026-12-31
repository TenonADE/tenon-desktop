import type { ArtifactKind, ArtifactSummary } from "@tenonade/protocol";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { TopBar } from "@/components/top-bar";
import { artifactIcons } from "../workbench-link";
import { Thumbnail } from "@/components/thread/artifact-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { inputContent, inputRow } from "@/components/ui/field";
import { ListBulletsIcon, MagnifyingGlassIcon, PlusIcon, UploadSimpleIcon, TableIcon, TrashIcon } from "@/components/ui/icons.gen";
import { LocalMark, ProjectIcon } from "@/components/ui/place-icons";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { PREVIEW_LIMIT } from "@/lib/preview-pool";
import { cn } from "@/lib/cn";
import { errorText, loadArchived } from "@/state/actions";
import { useShownHosts } from "@/state/shell";
import { oneComputer, useApp, type HostState } from "@/state/store";
import {
  artifactNote, canAddTodo, deleteArtifact, deliver, discardQueued, lastNotePlace, loadArtifacts, loadTodos, projectKey, queuedId,
  setNewNote, setTodoView, useDeliveries, useWorkbench, useWorkbenchHosts, workbenchOnline, workbenchProjects, type NewNote, type QueuedItem,
} from "@/state/workbench";
import { ImportArtifactDialog } from "./import-artifact";
import { ArtifactPanel } from "./artifact-panel";
import { NoteInput } from "./note-input";
import { TodoInput } from "./todo-input";
import { Quadrants, SaveTodoLink, TodoList, type TodoRow } from "./todo-list";

/** 对话可能归档在没开工作台的电脑上，按对话所在电脑补读项目。 */
function ArchivedChats({ host, owners }: { host: HostState; owners: HostState[] }) {
  const t = useT();
  const missing = useApp(s => host.connection.status === "open" && host.catalog === "current" && host.features.sessionManagement &&
    owners.some(owner => owner.artifacts?.some(item => item.sessions.some(ref => ref.deviceId === host.deviceId && !s.sessions[ref.sessionId]))));
  useEffect(() => {
    if (missing) void loadArchived(host.id).catch(error => toastError(t("error.listSessions"), errorText(error)));
  }, [host.id, missing, t]);
  return null;
}

function HostStatus({ host }: { host: HostState }) {
  const t = useT();
  const single = useApp(oneComputer);
  const status = host.artifactStatus;
  const offline = host.connection.status !== "open";
  if (!offline && !host.features.unifiedWorkbench) return <p className="text-meta text-fg-muted">{t("workbench.upgrade", { name: host.name })}</p>;
  if (!offline && status !== "failed" && host.todoStatus !== "failed") return null;
  return <div role="status" className="flex items-center gap-1 text-meta text-fg-muted">
    {!single && <><span className="truncate">{host.name}</span><LocalMark hostId={host.id} /></>}
    {offline && t("workbench.offline")}
    {status === "failed" && <Button size="sm" onClick={() => void loadArtifacts(host.id)}>{t("artifacts.failed")} · {t("common.retry")}</Button>}
    {host.todoStatus === "failed" && <Button size="sm" onClick={() => void loadTodos(host.id)}>{t("workbench.failed")} · {t("common.retry")}</Button>}
  </div>;
}

interface Target { hostId: string; artifactId: string; title: string }

export function WorkbenchPage() {
  const t = useT();
  const ids = useWorkbenchHosts();
  const hosts = useApp(state => state.hosts);
  const shown = useShownHosts();
  const projectHosts = shown.flatMap(id => hosts[id] ?? []);
  const start = useWorkbench(s => s.newNote);
  const [kind, setKind] = useState<"all" | ArtifactKind>("all");
  const wall = useRef<HTMLDivElement>(null);
  const selected = useApp(state => state.artifactSelection);
  const { view, queue, enabled } = useWorkbench();
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [remove, setRemove] = useState<Target>();
  const [busy, setBusy] = useState(false);
  const computers = ids.flatMap(id => hosts[id] ?? []);
  const targets = computers.filter(host => canAddTodo(host, enabled));
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [over, setOver] = useState(false);
  function drag(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setOver(event.type !== "drop");
    if (event.type !== "drop") return;
    if (!targets.length) return toastError(t("workbench.noHost"));
    if (event.dataTransfer.files.length !== 1) return toastError(t("artifacts.oneFile"));
    setFile(event.dataTransfer.files[0]);
  }
  const projects = workbenchProjects(projectHosts);
  const filter = projects.has(project) ? project : "";
  const needle = query.trim().toLowerCase();
  function matches(host: HostState | undefined, item: { projectId?: string; title: string; description?: string; summary?: string; url?: string }) {
    const p = host?.projects.find(candidate => candidate.id === item.projectId);
    return (!filter || (host && p && filter === projectKey(host.id, p))) &&
      (!needle || [item.title, item.description, item.summary, item.url, p?.name].some(value => value?.toLowerCase().includes(needle)));
  }
  const rows: TodoRow[] = computers.flatMap(host => (host.todos ?? []).map(todo => ({ host, todo })));
  const artifacts: { hostId: string; artifact: ArtifactSummary; queued?: QueuedItem }[] = computers.flatMap(host =>
    (host.artifacts ?? []).map(artifact => ({ hostId: host.id, artifact })));
  for (const queued of queue) {
    if (!ids.includes(queued.hostId)) continue;
    const { command, createdAt } = queued;
    const host = hosts[queued.hostId];
    if (command.type === "SaveNote") {
      const existing = artifacts.find(r => r.hostId === queued.hostId && r.artifact.id === command.artifactId);
      if (existing) existing.queued = queued;
      else artifacts.push({ hostId: queued.hostId, queued, artifact: {
        id: command.artifactId, kind: "note", title: command.title ?? command.markdown.trim().split("\n")[0]!,
        summary: command.markdown, url: command.url, projectId: command.projectId, entry: "note.md",
        latestVersion: 1, fileCount: 1, totalBytes: 0, sessions: [], createdAt, updatedAt: createdAt,
      } });
      continue;
    }
    if (host?.todos?.some(todo => todo.id === command.todoId)) continue;
    rows.push({ host, queued, todo: { ...command, id: command.todoId, status: "pending", sessions: [], createdAt, updatedAt: createdAt } });
  }
  const todos = rows.filter(row => matches(row.host, row.todo)).sort((a, b) => b.todo.createdAt - a.todo.createdAt);
  const active = todos.filter(row => row.todo.status !== "completed");
  const [locating, setLocating] = useState(() => !!useApp.getState().todoSelection);
  const grid = !locating && view === "quadrants";
  const cards = artifacts.filter(({ hostId, artifact }) => (kind === "all" || kind === artifact.kind) && matches(hosts[hostId], artifact))
    .sort((a, b) => b.artifact.updatedAt - a.artifact.updatedAt);
  const previews = new Set(cards.filter(row => row.artifact.kind === "html").slice(0, PREVIEW_LIMIT));
  const filtered = projects.get(filter);
  const target = filtered?.find(p => p.hostId === selected?.hostId) ?? filtered?.[0];
  function begin(input: Pick<NewNote, "place" | "link">) {
    if (start?.text.trim() || start?.pasted) {
      wall.current?.scrollTo(0, 0);
      return toastError(t("notes.unfinished"));
    }
    setNewNote({ ...input, text: input.link?.text ?? "" });
    setKind("all");
    wall.current?.scrollTo(0, 0);
  }
  const current = artifacts.find(row => row.hostId === selected?.hostId && row.artifact.id === selected.artifactId);
  const loading = computers.some(host => workbenchOnline(host) && (!host.artifactStatus || host.artifactStatus === "loading"));
  const confirm = async () => {
    if (!remove) return;
    setBusy(true);
    try {
      await deleteArtifact(remove.hostId, remove.artifactId);
      setRemove(undefined);
    } catch (error) {
      toastError(t("artifacts.deleteFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return <SaveTodoLink value={(host, todo, text) => {
    begin({ place: { hostId: host.id, projectId: todo.projectId }, link: { todoId: todo.id, text } });
  }}>
    <TopBar>
      <h1 className="shrink-0 text-title font-semibold text-fg">{t("workbench.title")}</h1>
      <div className="no-drag flex min-w-0 flex-1 items-center gap-3">
        <Select label={t("workbench.allProjects")} className="max-w-48 rounded-full" value={filter} align="start"
          options={[{ value: "", label: t("workbench.allProjects") }, ...Array.from(projects, ([value, group]) => {
            const { project: p } = group[0]!;
            return { value, label: p.name, render: <><ProjectIcon project={p} /><span className="truncate">{p.name}</span></> };
          })]} onChange={setProject} />
        <div className={cn(inputRow, "ml-auto h-button w-56 gap-2 px-3 text-ui text-fg-muted")}>
          <MagnifyingGlassIcon className="size-icon shrink-0" />
          <input type="search" className={inputContent} aria-label={t("workbench.search")} placeholder={t("workbench.search")}
            value={query} onChange={e => setQuery(e.target.value)} />
        </div>
      </div>
    </TopBar>
    <div className="flex flex-wrap gap-3 px-5 empty:hidden">
      {projectHosts.map(host => <ArchivedChats key={"chats:" + host.id} host={host} owners={computers} />)}
      {computers.map(host => <HostStatus key={host.id} host={host} />)}
    </div>
    <div className="flex min-h-0 flex-1 gap-4 px-4 pb-4 text-fg min-[1401px]:gap-5">
      <div className="flex w-[340px] max-w-[46%] shrink-0 flex-col gap-3.5 min-[1401px]:w-[372px]">
        {!!targets.length && <div className="flex flex-col px-1"><TodoInput hosts={targets} /></div>}
        <div className="flex h-8 items-center gap-2 px-1">
          <h2 className="text-title font-semibold">{t("workbench.todos")}</h2>
          <span className="mr-auto text-meta text-fg-muted">{active.length}</span>
          <Segmented label={t("workbench.view")} value={grid ? "quadrants" : "list"} onChange={next => { setLocating(false); setTodoView(next); }}
            options={[{ value: "list", label: t("workbench.list"), icon: ListBulletsIcon },
              { value: "quadrants", label: t("workbench.quadrants"), icon: TableIcon }]} />
        </div>
        <TodoList rows={todos} targets={targets} grid={grid} />
      </div>
      <div ref={wall} className={cn("quiet-scroll min-w-0 flex-1 overflow-y-auto px-1", over && "rounded-lg bg-tint ring-2 ring-focus")}
        onDragEnter={drag} onDragOver={drag} onDrop={drag}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}>
        {grid && <>
          <div className="mb-3.5 flex h-8 items-center gap-2">
            <h2 className="text-title font-semibold">{t("workbench.quadrants")}</h2>
            <span className="text-meta text-fg-muted">{active.filter(row => row.todo.quadrant).length}</span>
            <span className="ml-auto text-meta text-fg-muted">{t("workbench.drag")}</span>
          </div>
          <Quadrants rows={active} targets={targets} />
        </>}
        <div className="mb-3.5 flex min-h-8 flex-wrap items-center gap-2">
          <h2 className="text-title font-semibold">{t("artifacts.title")}</h2>
          <span className="mr-auto text-meta text-fg-muted">{cards.length}</span>
          <input ref={picker} type="file" hidden accept=".tenon" onChange={event => {
            setFile(event.target.files?.[0]);
            event.target.value = "";
          }} />
          {!!targets.length && <Button variant="ghost" onClick={() => picker.current?.click()}>
            <UploadSimpleIcon />{t("artifacts.import")}
          </Button>}
          {!!targets.length && !start && <Button className="bg-card px-3 shadow-card" onClick={() => begin({ place: lastNotePlace(targets) })}>
            <PlusIcon className="text-link" />{t("notes.add")}
          </Button>}
          <Segmented<typeof kind> label={t("artifacts.title")} value={kind} onChange={setKind} options={[
            { value: "all", label: t("notes.all") }, { value: "note", label: t("artifacts.note") },
            { value: "html", label: t("artifacts.html") }, { value: "canvas", label: t("artifacts.canvas") },
          ]} />
        </div>
        {start && <NoteInput key={start.link?.todoId} draft={start} targets={targets} />}
        {!cards.length && <p className="text-meta text-fg-muted">{t(!ids.length ? "workbench.noHost" : loading ? "panels.starting" : "artifacts.empty")}</p>}
        <div className="columns-1 gap-4 min-[960px]:columns-2 min-[1401px]:columns-3 min-[1701px]:columns-4">
          {cards.map(row => {
            const { hostId, artifact, queued } = row;
            const { id: artifactId, title, latestVersion, updatedAt, entry } = artifact;
            const host = hosts[hostId];
            const Icon = artifactIcons[artifact.kind];
            const p = host?.projects.find(candidate => candidate.id === artifact.projectId);
            const note = queued ? undefined : artifactNote(host, artifactId);
            return <article key={JSON.stringify([hostId, artifactId])} className="group relative mb-4 break-inside-avoid overflow-hidden rounded-lg bg-card shadow-card">
              {!note && previews.has(row) && <Thumbnail compact key={latestVersion} hostId={hostId} item={{ artifactId, title, entry, version: latestVersion }} />}
              <div className="space-y-1.5 p-3">
                <h3 className="flex items-center gap-2 pr-6 text-ui font-semibold"><Icon className="size-icon shrink-0 text-fg-muted" />
                  <span className="truncate">{title}</span></h3>
                {artifact.summary && <p className="line-clamp-5 text-ui leading-relaxed wrap-anywhere whitespace-pre-line text-fg-muted">{artifact.summary}</p>}
                <div className="flex items-center gap-1 text-meta text-fg-muted">
                  <span className="truncate">{t(`artifacts.${artifact.kind}`)} · {queued ? t(host?.artifacts?.includes(artifact) && queued.link ? "notes.pending" : "workbench.unsent") : "v" + latestVersion} · {ago(updatedAt)}{projectHosts.length > 1 && " · " + (host?.name ?? queued?.name)}</span>
                  {projectHosts.length > 1 && <LocalMark hostId={hostId} />}
                  {p && <span className="ml-auto" title={p.name}><ProjectIcon project={p} /></span>}
                </div>
                {note && <p className="text-meta text-fg-muted">{note}</p>}
              </div>
              <button type="button" aria-label={title} disabled={!!note} className="absolute inset-0 rounded-lg hover:bg-hover focus-visible:inset-ring-2 focus-visible:inset-ring-focus"
                onClick={() => useApp.setState({ artifactSelection: { hostId, artifactId } })} />
              {queued ? <Delivery item={queued} /> : workbenchOnline(host) && <Button variant="ghost" size="icon-sm" aria-label={t("artifacts.confirm", { title })} title={t("artifacts.delete")}
                className="absolute right-2 top-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                onClick={() => setRemove({ hostId, artifactId, title })}><TrashIcon /></Button>}
            </article>;
          })}
        </div>
      </div>
    </div>
    {file && <ImportArtifactDialog file={file} targets={targets} close={() => setFile(undefined)} />}
    <Dialog open={!!selected} onOpenChange={open => { if (!open) useApp.setState({ artifactSelection: undefined }); }}>
      <DialogPopup title={current?.artifact.title ?? t("artifacts.title")} className="flex h-[90vh] w-[92vw] flex-col">
        {selected && <div className="min-h-0 flex-1 overflow-hidden rounded-lg bg-card">
          <ArtifactPanel key={JSON.stringify([selected.hostId, selected.artifactId])} globalPage hostId={selected.hostId} artifactId={selected.artifactId}
            filter={target && { hostId: target.hostId, projectId: target.project.id }}
            queued={current?.queued?.command.type === "SaveNote" ? current.queued.command.markdown : undefined}
            title={current?.artifact.title ?? t("artifacts.title")} version={selected.version} />
        </div>}
      </DialogPopup>
    </Dialog>
    <Dialog open={!!remove} onOpenChange={open => { if (!open && !busy) setRemove(undefined); }}>
      <DialogPopup title={t("artifacts.confirm", { title: remove?.title ?? "" })} description={t("artifacts.warning")}>
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button disabled={busy} />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" disabled={busy} onClick={() => void confirm()}>{t("artifacts.delete")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  </SaveTodoLink>;
}

function Delivery({ item }: { item: QueuedItem }) {
  const t = useT();
  const host = useApp(s => s.hosts[item.hostId]);
  const id = queuedId(item);
  const status = useDeliveries(s => s[id]);
  const [confirm, setConfirm] = useState(false);
  return <div className="relative flex flex-wrap items-center gap-2 px-3 pb-3 text-meta">
    {status && <p className="w-full wrap-anywhere text-status-error">{status}</p>}
    {workbenchOnline(host) && <Button size="sm" disabled={status === null} onClick={() => void deliver(id)}>{t("common.retry")}</Button>}
    <Button size="sm" disabled={status === null} onClick={() => setConfirm(true)}>{t("notes.discard")}</Button>
    <Dialog open={confirm} onOpenChange={setConfirm}>
      <DialogPopup title={t("notes.discard")} description={t("notes.discardWarning")}>
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" disabled={status === null} onClick={() => discardQueued(id)}>{t("notes.discard")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  </div>;
}
