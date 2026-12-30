import { Activity, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TopBar } from "@/components/top-bar";
import { Thumbnail } from "@/components/thread/artifact-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { inputContent, inputRow } from "@/components/ui/field";
import { CaretLeftIcon, ListBulletsIcon, MagnifyingGlassIcon, PlusIcon, StackIcon, TableIcon, TrashIcon } from "@/components/ui/icons.gen";
import { LocalMark, ProjectIcon } from "@/components/ui/place-icons";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { PREVIEW_LIMIT } from "@/lib/preview-pool";
import { cn } from "@/lib/cn";
import { errorText, loadArchived } from "@/state/actions";
import { artifactNote, artifactsEnabled, deleteArtifact, loadArtifacts, useArtifactList } from "@/state/artifacts";
import { useShownHosts } from "@/state/shell";
import { oneComputer, useApp, type HostState } from "@/state/store";
import { canAddTodo, deviceHost, lastNotePlace, loadNotes, loadTodos, projectKey, setTodoView, useWorkbench, useWorkbenchHosts, workbenchProjects } from "@/state/workbench";
import { ArtifactPanel } from "./artifact-panel";
import { NoteInput, noteProject, resolveProject, type NoteStart } from "./note-input";
import { NoteCard, NoteReader, type NoteRow } from "./note-reader";
import { TodoInput } from "./todo-input";
import { Quadrants, SaveTodoLink, TodoList, type TodoRow } from "./todo-list";

/** 对话可能归档在没开工作台的电脑上，按对话所在电脑补读项目。 */
function ArchivedChats({ host, owners }: { host: HostState; owners: HostState[] }) {
  const t = useT();
  const missing = useApp(s => host.connection.status === "open" && host.catalog === "current" && host.features.sessionManagement &&
    owners.some(owner => owner.notes?.some(note => note.sessions.some(ref => ref.deviceId === host.deviceId && !s.sessions[ref.sessionId]))));
  useEffect(() => {
    if (missing) void loadArchived(host.id).catch(error => toastError(t("error.listSessions"), errorText(error)));
  }, [host.id, missing, t]);
  return null;
}

function HostStatus({ host }: { host: HostState }) {
  const t = useT();
  const single = useApp(oneComputer);
  const status = useArtifactList(artifactsEnabled(host) ? host.id : undefined);
  const offline = host.connection.status !== "open";
  if (!offline && status !== "failed" && host.todoStatus !== "failed" && host.noteStatus !== "failed") return null;
  return <div role="status" className="flex items-center gap-1 text-meta text-fg-muted">
    {!single && <><span className="truncate">{host.name}</span><LocalMark hostId={host.id} /></>}
    {offline && t("workbench.offline")}
    {status === "failed" && <Button size="sm" onClick={() => void loadArtifacts(host.id)}>{t("artifacts.failed")} · {t("common.retry")}</Button>}
    {host.noteStatus === "failed" && <Button size="sm" onClick={() => void loadNotes(host.id)}>{t("notes.failed")} · {t("common.retry")}</Button>}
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
  const reading = useApp(state => state.noteSelection);
  const [start, setStart] = useState<NoteStart>();
  const [kind, setKind] = useState<"all" | "notes" | "artifacts">("all");
  const wall = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (reading) wall.current?.scrollTo(0, 0); }, [reading]);
  const selected = useApp(state => state.artifactSelection);
  const { view, queue, enabled } = useWorkbench();
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [remove, setRemove] = useState<Target>();
  const [busy, setBusy] = useState(false);
  const computers = ids.flatMap(id => hosts[id] ?? []);
  const targets = computers.filter(host => canAddTodo(host, enabled));
  const projects = workbenchProjects(projectHosts);
  const filter = projects.has(project) ? project : "";
  const needle = query.trim().toLowerCase();
  function matches(host: HostState | undefined, item: { projectId?: string; title: string; description?: string }) {
    const p = host?.projects.find(candidate => candidate.id === item.projectId);
    return (!filter || (host && p && filter === projectKey(host.id, p))) &&
      (!needle || [item.title, item.description, p?.name].some(value => value?.toLowerCase().includes(needle)));
  }
  const rows: TodoRow[] = computers.flatMap(host => (host.todos ?? []).map(todo => ({ host, todo })));
  const notes: NoteRow[] = computers.flatMap(host => (host.notes ?? []).map(note => ({ host, hostId: host.id, note })));
  for (const queued of queue) {
    if (!ids.includes(queued.hostId)) continue;
    const { command, createdAt } = queued;
    const host = hosts[queued.hostId];
    if (command.type === "SaveNote") {
      const existing = notes.find(r => r.hostId === queued.hostId && r.note.id === command.noteId);
      if (existing) existing.queued = queued;
      else notes.push({ hostId: queued.hostId, host, queued, note: {
        id: command.noteId, title: queued.preview?.title ?? command.markdown?.split("\n")[0] ?? command.url!,
        kind: command.draftId ? "article" : command.markdown ? "markdown" : "url", url: command.url,
        summary: queued.preview?.summary ?? command.markdown, site: queued.preview?.site, imageCount: 0, totalBytes: 0,
        projects: command.projects ?? [], sessions: [], createdAt, updatedAt: createdAt,
      } });
      continue;
    }
    if (host?.todos?.some(todo => todo.id === command.todoId)) continue;
    rows.push({ host, queued, todo: { ...command, id: command.todoId, status: "pending", sessions: [], createdAt, updatedAt: createdAt } });
  }
  const todos = rows.filter(row => matches(row.host, row.todo)).sort((a, b) => b.todo.createdAt - a.todo.createdAt);
  const counts = new Map<string, number>();
  for (const { host, todo } of rows) if (host && todo.note) {
    const owner = todo.note.deviceId ? deviceHost(hosts, todo.note.deviceId) : host;
    if (!owner) continue;
    const key = JSON.stringify([owner.id, todo.note.id]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const active = todos.filter(row => row.todo.status !== "completed");
  const [locating, setLocating] = useState(() => !!useApp.getState().todoSelection);
  const grid = !reading && !locating && view === "quadrants";
  const artifacts = computers.flatMap(host => (host.artifacts ?? []).filter(item => matches(host, item)).map(artifact => ({ host, artifact })))
    .sort((a, b) => b.artifact.updatedAt - a.artifact.updatedAt);
  const previews = new Set(artifacts.slice(0, PREVIEW_LIMIT));
  const visible = notes.filter(({ note, host }) => {
    if (filter && !note.projects.some(ref => {
      const p = resolveProject(projectHosts, ref);
      return p && projects.get(filter)?.some(entry => entry.project === p);
    })) return false;
    return !needle || [note.title, note.summary, note.site, note.author, note.url, host?.noteDetails?.get(note.id)?.markdown,
      ...note.projects.map(p => p.name)].some(value => value?.toLowerCase().includes(needle));
  });
  const cards = [...(kind === "artifacts" ? [] : visible), ...(kind === "notes" ? [] : artifacts)]
    .sort((a, b) => ("note" in b ? b.note : b.artifact).updatedAt - ("note" in a ? a.note : a.artifact).updatedAt);
  const single = !grid && !start && !filter && !needle && kind === "all" && cards.length === 1 && !artifacts.length;
  const article = reading ? notes.find(r => r.hostId === reading.hostId && r.note.id === reading.noteId) : single ? visible[0] : undefined;
  const filtered = projects.get(filter);
  const target = filtered?.find(p => p.hostId === article?.hostId) ?? filtered?.[0];
  const close = () => useApp.setState({ noteSelection: undefined });
  function begin(input: NoteStart) {
    close();
    setStart(input);
    setKind("all");
    wall.current?.scrollTo(0, 0);
  }
  const current = artifacts.find(row => row.host.id === selected?.hostId && row.artifact.id === selected.artifactId);
  const loading = computers.some(host => host.noteStatus === "loading" || (artifactsEnabled(host) && (!host.artifactStatus || host.artifactStatus === "loading")));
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
    const origin = host.projects.find(p => p.id === todo.projectId);
    begin({ place: { hostId: host.id, project: origin && noteProject(origin) }, link: { todoId: todo.id, text } });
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
          <Segmented label={t("workbench.view")} value={grid ? "quadrants" : "list"} onChange={next => { setLocating(false); if (next === "quadrants") close(); setTodoView(next); }}
            options={[{ value: "list", label: t("workbench.list"), icon: ListBulletsIcon },
              { value: "quadrants", label: t("workbench.quadrants"), icon: TableIcon }]} />
        </div>
        <TodoList key={reading?.noteId} rows={todos} targets={targets} grid={grid} reading={reading} />
      </div>
      <div ref={wall} className="quiet-scroll min-w-0 flex-1 overflow-y-auto px-1">
        {reading && <Button variant="ghost" className="mb-3.5 px-1" onClick={close}><CaretLeftIcon />{t("notes.board")}</Button>}
        {grid && <>
          <div className="mb-3.5 flex h-8 items-center gap-2">
            <h2 className="text-title font-semibold">{t("workbench.quadrants")}</h2>
            <span className="text-meta text-fg-muted">{active.filter(row => row.todo.quadrant).length}</span>
            <span className="ml-auto text-meta text-fg-muted">{t("workbench.drag")}</span>
          </div>
          <Quadrants rows={active} targets={targets} />
        </>}
        {!reading && <div className="mb-3.5 flex min-h-8 flex-wrap items-center gap-2">
          <h2 className="text-title font-semibold">{t("notes.board")}</h2>
          <span className="mr-auto text-meta text-fg-muted">{cards.length}</span>
          {!!targets.length && <Button className="bg-card px-3 shadow-card" onClick={() => begin({ place: lastNotePlace(targets) })}>
            <PlusIcon className="text-link" />{t("notes.add")}
          </Button>}
          <Segmented<typeof kind> label={t("notes.board")} value={kind} onChange={setKind} options={[
            { value: "all", label: t("notes.all") }, { value: "notes", label: t("notes.title") }, { value: "artifacts", label: t("artifacts.title") },
          ]} />
        </div>}
        {start && <Activity mode={reading ? "hidden" : "visible"}>
          <NoteInput key={JSON.stringify(start)} start={start} targets={targets} hosts={projectHosts} close={() => setStart(undefined)} />
        </Activity>}
        {article ? <NoteReader key={JSON.stringify([article.hostId, article.note.id])} row={article} hosts={projectHosts} filter={target && { hostId: target.hostId, projectId: target.project.id }} close={close} /> :
          reading ? <p className="text-ui text-fg-muted">{t(hosts[reading.hostId]?.noteStatus === "loading" ? "common.loading" : "notes.missing")}</p> : <>
        {!cards.length && <p className="text-meta text-fg-muted">{t(!ids.length ? "workbench.noHost" : loading ? "panels.starting" : "notes.empty")}</p>}
        <div className="columns-1 gap-4 min-[960px]:columns-2 min-[1401px]:columns-3 min-[1701px]:columns-4">
          {cards.map(row => {
            if ("note" in row) {
              const key = JSON.stringify([row.hostId, row.note.id]);
              return <NoteCard key={"note:" + key} row={row} hosts={projectHosts} count={counts.get(key) ?? 0} />;
            }
            const { host, artifact } = row;
            const { id: artifactId, title, latestVersion, updatedAt, entry } = artifact;
            const hostId = host.id;
            const p = host.projects.find(candidate => candidate.id === artifact.projectId);
            const note = artifactNote(host, artifactId);
            return <article key={JSON.stringify([hostId, artifactId])} className="group relative mb-4 break-inside-avoid overflow-hidden rounded-lg bg-card shadow-card">
              {!note && previews.has(row) && <Thumbnail compact key={latestVersion} hostId={hostId} item={{ artifactId, title, entry, version: latestVersion }} />}
              <div className="space-y-1.5 p-3">
                <h3 className="flex items-center gap-2 pr-6 text-ui font-semibold"><StackIcon className="size-icon shrink-0 text-fg-muted" />
                  <span className="truncate">{title}</span></h3>
                <div className="flex items-center gap-1 text-meta text-fg-muted">
                  <span className="truncate">{t("workbench.version", { version: latestVersion })} · {ago(updatedAt)}{projectHosts.length > 1 && " · " + host.name}</span>
                  {projectHosts.length > 1 && <LocalMark hostId={hostId} />}
                  {p && <span className="ml-auto" title={p.name}><ProjectIcon project={p} /></span>}
                </div>
                {note && <p className="text-meta text-fg-muted">{note}</p>}
              </div>
              <button type="button" aria-label={title} disabled={!!note} className="absolute inset-0 rounded-lg hover:bg-hover focus-visible:inset-ring-2 focus-visible:inset-ring-focus"
                onClick={() => useApp.setState({ artifactSelection: { hostId, artifactId } })} />
              {artifactsEnabled(host) && <Button variant="ghost" size="icon-sm" aria-label={t("artifacts.confirm", { title })} title={t("artifacts.delete")}
                className="absolute right-2 bottom-9 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                onClick={() => setRemove({ hostId, artifactId, title })}><TrashIcon /></Button>}
            </article>;
          })}
        </div>
        </>}
      </div>
    </div>
    <Dialog open={!!current} onOpenChange={open => { if (!open) useApp.setState({ artifactSelection: undefined }); }}>
      <DialogPopup title={t("artifacts.title")} className="flex h-[90vh] w-[92vw] flex-col">
        {current && <div className="min-h-0 flex-1 overflow-hidden rounded-lg bg-card">
          <ArtifactPanel key={current.artifact.id} globalPage hostId={current.host.id} artifactId={current.artifact.id}
            title={current.artifact.title} version={selected?.version} />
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
