import type { NoteSummary, UpdateNote } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { Markdown } from "@/components/thread/markdown";
import { NoteImage, webLink } from "@/components/thread/note-image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { fieldClass, inputClass } from "@/components/ui/field";
import { ArrowSquareOutIcon, InfoIcon, PencilSimpleIcon, TrashIcon, XIcon } from "@/components/ui/icons.gen";
import { LocalMark, ProjectIcon } from "@/components/ui/place-icons";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { dayText } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { errorText, openWorkbenchChat, workbenchDraft } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { oneComputer, useApp, updateHost, type HostState } from "@/state/store";
import { deliver, deviceHost, deviceName, discardQueued, noteSource, noteChatPlace, type TodoPlace, openNote, todosOnline, useDeliveries, type QueuedItem } from "@/state/workbench";
import { NoteProjectPicker, resolveProject } from "./note-input";

export interface NoteRow {
  hostId: string;
  host?: HostState;
  note: NoteSummary;
  queued?: QueuedItem;
}

function Delivery({ row, close }: { row: NoteRow; close(): void }) {
  const t = useT();
  const { host, note } = row;
  const status = useDeliveries(s => s[note.id]);
  const saved = host?.notes?.some(n => n.id === note.id);
  return <div className="flex flex-wrap items-center gap-2 text-meta text-fg-muted">
    <span>{t(saved ? "notes.pending" : "workbench.unsent")}</span>
    {status && <span className="wrap-anywhere text-status-error">{status}</span>}
    {todosOnline(host) && <Button size="sm" disabled={status === null} onClick={() => void deliver(note.id)}>{t("common.retry")}</Button>}
    <Dialog>
      <DialogTrigger render={<Button size="sm" disabled={status === null} />}>{t(saved ? "notes.discard" : "artifacts.delete")}</DialogTrigger>
      <DialogPopup title={saved ? t("notes.discard") : t("artifacts.confirm", { title: note.title })}>
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" onClick={() => { discardQueued(note.id); close(); }}>{t(saved ? "notes.discard" : "artifacts.delete")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  </div>;
}

export function NoteCard({ row, hosts, count }: { row: NoteRow; hosts: HostState[]; count: number }) {
  const t = useT();
  const { host, hostId, note, queued } = row;
  const single = useApp(oneComputer);
  const summary = note.summary?.startsWith(note.title + "\n") ? note.summary.slice(note.title.length + 1) : note.summary;
  return <button type="button" className="mb-4 block w-full break-inside-avoid overflow-hidden rounded-lg bg-card text-left shadow-card hover:ring-1 hover:ring-focus"
    onClick={() => openNote(hostId, note.id)}>
    {note.coverPath && <NoteImage hostId={hostId} noteId={note.id} path={note.coverPath} className="block aspect-video w-full object-cover" />}
    <span className="block p-4">
      <span className="line-clamp-2 text-ui font-semibold wrap-anywhere">{note.title}</span>
      {summary && <span className={cn("mt-1 block text-meta leading-relaxed wrap-anywhere whitespace-pre-line text-fg-muted",
        note.coverPath ? "line-clamp-3" : "line-clamp-6")}>{summary}</span>}
      <span className="mt-3 flex items-center gap-1 text-meta text-fg-muted">
        <span className="truncate">{[noteSource(note) || t("notes.self"), count && t("notes.todos", { count })].filter(Boolean).join(" · ")}</span>
        <span className="ml-auto flex max-w-1/2 gap-1 overflow-hidden">
          {note.projects.map(p => <span key={JSON.stringify([p.deviceId, p.projectId])} title={p.name}><ProjectIcon project={resolveProject(hosts, p)} /></span>)}
        </span>
      </span>
      {(queued || !todosOnline(host)) && <span className="mt-1 flex items-center gap-1 text-meta text-fg-muted">
        {t(queued ? host?.notes?.includes(note) ? "notes.pending" : "workbench.unsent" : "workbench.offline")}
        {!single && <><span className="truncate">{host?.name ?? queued?.name}</span><LocalMark hostId={hostId} /></>}
      </span>}
    </span>
  </button>;
}

export function NotePanel({ hostId, noteId }: { hostId: string; noteId: string }) {
  const t = useT();
  const host = useApp(state => state.hosts[hostId]);
  const note = host?.notes?.find(n => n.id === noteId);
  if (!host || !note) return <p className="p-4 text-ui text-fg-muted">{t(host?.noteStatus === "ready" ? "notes.missing" :
    host?.noteStatus === "loading" ? "common.loading" : "workbench.unavailable")}</p>;
  return <div className="quiet-scroll min-h-0 flex-1 overflow-auto p-4">
    <NoteReader row={{ hostId, host, note }} hosts={[host]} panel close={() => openNote(hostId, noteId)} />
  </div>;
}

export function NoteReader({ row, hosts, close, panel, filter }: {
  row: NoteRow; hosts: HostState[]; close(): void; panel?: boolean; filter?: TodoPlace;
}) {
  const t = useT();
  const { host, hostId, note, queued } = row;
  const single = useApp(oneComputer);
  const allHosts = useApp(state => state.hosts);
  const { id: noteId, updatedAt, projects, sessions, url } = note;
  const [editing, setEditing] = useState<{ title: string; markdown: string }>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const online = !!todosOnline(host);
  const editable = online && !queued && !busy;
  const cached = host?.noteDetails?.get(noteId);
  const markdown = cached?.markdown ?? (queued?.command.type === "SaveNote" ? queued.command.markdown : undefined);
  const load = online && !failure && (!queued || host?.notes?.includes(note)) && markdown === undefined && note.kind !== "url";
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const { signal } = controller;
    void clientFor(hostId).request({ type: "GetNote", noteId }, undefined, signal).then(result => {
      if (signal.aborted) return;
      updateHost(hostId, current => {
        if (!current.notes?.some(n => n.id === noteId && n.updatedAt === updatedAt)) return {};
        return { noteDetails: new Map(current.noteDetails).set(noteId, result.note) };
      });
    }, error => { if (!signal.aborted) setFailure(errorText(error)); });
    return () => controller.abort();
  }, [load, hostId, noteId, updatedAt]);

  async function change(patch?: Omit<UpdateNote, "type" | "noteId">) {
    setBusy(true);
    try {
      if (patch) {
        if (Array.from(patch.title ?? "").length > 200 || Array.from(patch.markdown ?? "").length > 131072) throw new Error(t("notes.tooLong"));
        await clientFor(hostId).request({ type: "UpdateNote", noteId, ...patch });
        setEditing(undefined);
      } else {
        await clientFor(hostId).request({ type: "DeleteNote", noteId });
        close();
      }
    } catch (error) {
      toastError(t(patch ? "notes.saveFailed" : "notes.deleteFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  }
  const details = <div className="space-y-5 text-ui">
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-semibold">{t("notes.projects")}</h3>
        {online && !queued && <NoteProjectPicker hosts={hosts} selected={projects} disabled={!editable || !!editing || projects.length >= 64}
          choose={project => void change({ projects: [...projects, project] })} />}
      </div>
      {!projects.length && <span className="text-meta text-fg-muted">{t("notes.none")}</span>}
      {projects.map(p => <div key={JSON.stringify([p.deviceId, p.projectId])} className="flex min-h-row items-center gap-2">
        <ProjectIcon project={resolveProject(hosts, p)} /><span className="truncate">{p.name}</span>
        {online && !queued && <Button variant="ghost" className="ml-auto" size="icon-sm" aria-label={t("notes.removeProject", { name: p.name })}
          disabled={!editable || !!editing} onClick={() => void change({ projects: projects.filter(q => q !== p) })}><XIcon /></Button>}
      </div>)}
    </section>
    <section>
      <h3 className="mb-2 font-semibold">{t("notes.talks")}</h3>
      {!sessions.length && <span className="text-meta text-fg-muted">{t("notes.none")}</span>}
      {sessions.map(s => {
        const target = deviceHost(allHosts, s.deviceId);
        return <button type="button" key={JSON.stringify([s.deviceId, s.sessionId])} onClick={() => openWorkbenchChat(s)}
          className="flex min-h-row w-full items-center gap-2 text-left enabled:hover:text-link disabled:text-fg-muted">
          <span className="flex-1 truncate">{s.title}</span>
          {!single && target !== host && <>{deviceName(allHosts, s.deviceId)}<LocalMark hostId={target?.id} /></>}
          {target?.connection.status !== "open" && t("peer.state.offline")}
          <span className="text-meta text-fg-muted">{dayText(s.usedAt)}</span>
        </button>;
      })}
    </section>
    <div className="flex flex-wrap items-center gap-1 text-meta text-fg-muted">
      {note.kind === "url" ? t("notes.url") : t("notes.images", { count: note.imageCount })}
      {!single && <>{t("notes.stored")}<span className="truncate">{host?.name ?? queued?.name}</span><LocalMark hostId={hostId} /></>}
    </div>
  </div>;
  function chat(text?: string) {
    const place = noteChatPlace(hostId, note, useApp.getState(), filter);
    workbenchDraft(place.hostId, place.projectId ?? null, "note", note, text, hostId);
  }
  const actions = editable && !editing && !panel && <div className="flex flex-wrap items-center gap-2">
    <Button onClick={() => chat(t("notes.extractPrompt"))}>{t("notes.extract")}</Button>
    <Button variant="primary" onClick={() => chat()}>{t("notes.chat")}</Button>
  </div>;
  return <div className="flex items-start gap-4">
    <article className={cn("min-w-0 flex-1", !panel && "rounded-lg bg-card px-4 py-6 shadow-card min-[960px]:px-7 min-[1401px]:px-8")}>
      <div className="mx-auto max-w-[700px] space-y-4">
        {actions}
        {queued ? <Delivery row={row} close={close} /> : !online && <p className="text-meta text-fg-muted">{t("workbench.offline")}</p>}
        <div className="flex items-start gap-2">
          {editing ? <input className={cn(inputClass, "min-w-0 flex-1")} aria-label={t("notes.noteTitle")} value={editing.title}
            onChange={e => setEditing({ ...editing, title: e.target.value })} /> :
            <h2 className={cn("selectable flex-1 font-semibold wrap-anywhere", panel ? "text-title" : "text-page")}>{note.title}</h2>}
          {panel ? online && <Button size="sm" variant="ghost" onClick={close}>{t("workbench.viewItem")}</Button> : <Dialog>
            <DialogTrigger render={<Button variant="ghost" size="icon" className="min-[1401px]:hidden" aria-label={t("notes.details")} />}><InfoIcon /></DialogTrigger>
            <DialogPopup title={t("notes.details")} className="max-h-[85vh] overflow-y-auto">{details}</DialogPopup>
          </Dialog>}
          {!panel && !editing && online && !queued && <>
            <Button size="icon" variant="ghost" disabled={busy || (note.kind !== "url" && markdown === undefined)}
              aria-label={t("workbench.edit")} onClick={() => setEditing({ title: note.title, markdown: markdown ?? "" })}><PencilSimpleIcon /></Button>
            <Dialog>
              <DialogTrigger render={<Button variant="ghost" size="icon" disabled={busy} aria-label={t("artifacts.delete")} />}><TrashIcon /></DialogTrigger>
              <DialogPopup title={t("artifacts.confirm", { title: note.title })}>
                <div className="flex justify-end gap-2">
                  <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
                  <DialogClose render={<Button variant="danger" disabled={!editable} onClick={() => void change()} />}>{t("artifacts.delete")}</DialogClose>
                </div>
              </DialogPopup>
            </Dialog>
          </>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-meta text-fg-muted">
          {[note.author, note.publishedDate, !url && t("notes.self")].filter(Boolean).join(" · ")}
          {url && webLink(url) && <a className="inline-flex items-center gap-1 text-link hover:underline" href={url} title={url} target="_blank" rel="noreferrer">
            {noteSource(note)}<ArrowSquareOutIcon className="size-icon-sm" /><span className="sr-only">{t("notes.original")}</span>
          </a>}
        </div>
        {editing ? <>
          <textarea className={cn(fieldClass, "selectable min-h-80 w-full resize-y py-3 text-body [field-sizing:content]")}
            value={editing.markdown} aria-label={t("notes.body")} onChange={e => setEditing({ ...editing, markdown: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button disabled={busy} onClick={() => setEditing(undefined)}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={!editable || !editing.title.trim() || (note.kind !== "url" && !editing.markdown.trim())}
              onClick={() => void change({ title: editing.title.trim(), ...(editing.markdown && editing.markdown !== markdown && { markdown: editing.markdown }) })}>
              {t("workbench.save")}
            </Button>
          </div>
        </> : markdown !== undefined ? <Markdown id={noteId}
          text={note.kind === "markdown" && markdown.startsWith(note.title + "\n") ? markdown.slice(note.title.length + 1) : markdown}
          note={{ hostId, noteId }} className="text-body wrap-anywhere" /> :
          note.kind !== "url" && <div className="text-ui text-fg-muted">
            {queued ? note.summary : !online ? t("notes.connect") : failure ?
              <>{failure} <Button size="sm" onClick={() => setFailure(undefined)}>{t("common.retry")}</Button></> : t("common.loading")}
          </div>}
        {markdown && actions}
      </div>
    </article>
    {!panel && <aside className="hidden w-[300px] shrink-0 rounded-lg bg-card p-4 shadow-card min-[1401px]:block">{details}</aside>}
  </div>;
}
