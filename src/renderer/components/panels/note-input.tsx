import type { NoteFetchMethod, NotePreview, Project, WorkbenchProject } from "@tenonade/protocol";
import { useLayoutEffect, useState } from "react";
import { NoteImage, webLink } from "@/components/thread/note-image";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { ArrowsClockwiseIcon, ArrowsInSimpleIcon, ArrowsOutSimpleIcon, PlusIcon, XIcon } from "@/components/ui/icons.gen";
import { LocalMark, ProjectIcon } from "@/components/ui/place-icons";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { errorCode, errorText } from "@/state/actions";
import { fetchFailure, fetchPreview } from "@/state/note-fetch";
import type { HostState } from "@/state/store";
import { addNote, todosOnline, useWorkbench, workbenchProjects, type NotePlace, type TodoLink } from "@/state/workbench";
import { hostOptions } from "./todo-input";

export type NoteStart = { place: NotePlace; link?: TodoLink };

export const noteProject = ({ deviceId, id, name }: Project): WorkbenchProject => ({ deviceId, projectId: id, name });
export function resolveProject(hosts: HostState[], ref: WorkbenchProject) {
  return hosts.find(h => h.deviceId === ref.deviceId)?.projects.find(p => p.id === ref.projectId);
}

export function NoteProjectPicker({ hosts, selected, choose, single, disabled }: {
  hosts: HostState[]; selected: WorkbenchProject[]; choose(ref: WorkbenchProject): void; single?: boolean; disabled?: boolean;
}) {
  const t = useT();
  const current = single && selected[0];
  const last = useWorkbench(s => s.projectHosts);
  const options = [...workbenchProjects(hosts)].flatMap(([key, group]) => {
    const linked = group.find(({ project }) => selected.some(p => p.deviceId === project.deviceId && p.projectId === project.id));
    if (!single && linked) return [];
    const { project, hostId } = linked ?? group.find(item => item.hostId === last[key]) ?? group[0]!;
    const { id, deviceId, name } = project;
    return [{ value: JSON.stringify([deviceId, id]), label: name, project, render: <>
      <ProjectIcon project={project} /><span className="truncate">{name}</span>
      {hosts.length > 1 && <span className="ml-auto flex items-center gap-1 text-meta text-fg-muted">
        {hosts.find(h => h.id === hostId)?.name}<LocalMark hostId={hostId} /></span>}
    </> }];
  });
  const label = t(single ? "workbench.project" : "notes.addProject");
  return <Select className="h-button-sm max-w-40 gap-1 rounded-full bg-transparent px-2 text-meta" align="start"
    value={current ? JSON.stringify([current.deviceId, current.projectId]) : undefined} label={label}
    disabled={disabled || !options.length} options={options} onChange={key => choose(noteProject(options.find(o => o.value === key)!.project))}
    trigger={single ? <><ProjectIcon project={current ? resolveProject(hosts, current) : undefined} />
      <span className="truncate">{current ? current.name : label}</span></> : <PlusIcon className="size-icon" />} />;
}

export function NoteInput({ targets, hosts, start, close }: {
  targets: HostState[]; hosts: HostState[]; start: NoteStart; close(): void;
}) {
  const t = useT();
  const { link } = start;
  const [place, setPlace] = useState(start.place);
  const [text, setText] = useState(link?.text ?? "");
  const [pasted, setPasted] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [method, setMethod] = useState<NoteFetchMethod>();
  const [cancelled, setCancelled] = useState(false);
  const [result, setResult] = useState<NotePreview | Error>();
  const host = targets.find(h => h.id === place.hostId);
  const online = todosOnline(host);
  const input = text.trim();
  const url = webLink(input) ? input : /^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(input) && webLink("https://" + input)
    ? "https://" + input : undefined;
  const tooLong = url && Array.from(url).length > 4096;
  const fetching = !!url && online && !tooLong && !cancelled && pasted === undefined;
  const preview = fetching && !(result instanceof Error) ? result : undefined;
  const failure = fetching && result instanceof Error ? result : undefined;
  const writing = !url || pasted !== undefined;
  const body = pasted ?? text;
  useLayoutEffect(() => {
    if (!fetching || !url || result) return;
    const controller = new AbortController();
    const timer = setTimeout(() => void fetchPreview(place.hostId, url, method, controller.signal, setResult), 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [fetching, url, method, place.hostId, result]);

  function reset() {
    setResult(undefined);
    setMethod(undefined);
    setCancelled(false);
  }
  function submit() {
    if (!host) return;
    try {
      if (writing && Array.from(body).length > 131072) throw new Error(t("notes.tooLong"));
      addNote(place, preview ? { draftId: preview.draftId } : { url, markdown: writing ? body.trim() : undefined }, link,
        preview && { title: preview.title, site: preview.site, summary: preview.summary });
      close();
    } catch (error) {
      toastError(t("notes.saveFailed"), errorText(error));
    }
  }
  const label = t(link ? "notes.url" : "notes.new");
  const next = errorCode(failure) === "FirecrawlNotConfigured" || (preview?.method ?? method) === "firecrawl" ? "local" : "firecrawl";
  const alternate = <Button size="sm" variant="ghost" className="text-link" title={t(next === "local" ? "notes.local" : "notes.firecrawl")}
    onClick={() => { setMethod(next); setResult(undefined); }}><ArrowsClockwiseIcon />{t("notes.switch")}</Button>;
  return <div className="mb-4 rounded-lg bg-card p-3 shadow-card">
    <div className="flex items-start gap-2">
      <textarea autoFocus readOnly={!!link || pasted !== undefined} aria-label={label} placeholder={label} value={text} rows={1}
        className={cn(fieldClass, "selectable min-h-9 flex-1 resize-none py-2 [field-sizing:content]", expanded && !url ? "h-[55vh]" : "max-h-40")}
        onChange={e => { if (e.target.value.trim() !== input) reset(); setText(e.target.value); }}
        onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === "Escape") close(); }} />
      <Button size="icon" variant="ghost" aria-label={t("common.close")} onClick={close}><XIcon /></Button>
    </div>
    {pasted !== undefined ? <textarea autoFocus rows={5} className={cn(fieldClass, "selectable mt-3 w-full resize-y py-2", expanded && "h-[55vh]")}
      value={pasted} onChange={e => setPasted(e.target.value)} placeholder={t("notes.paste")} aria-label={t("notes.body")} />
      : url && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-field p-3 text-ui" aria-live="polite">
        {tooLong ? t("notes.longUrl") : preview ? <>
          {preview.coverPath && <NoteImage key={preview.draftId} hostId={place.hostId} draftId={preview.draftId} path={preview.coverPath}
            className="h-21 w-33 rounded-sm object-cover" />}
          <div className="min-w-40 flex-1 space-y-1 wrap-anywhere">
            <h3 className="font-semibold">{preview.title}</h3>
            <p className="line-clamp-2 text-meta text-fg-muted">{preview.summary}</p>
            <p className="text-meta text-fg-muted">{preview.site || new URL(url).hostname} · {t("notes.images", { count: preview.imageCount })}</p>
          </div>
        </> : failure || !online || cancelled ? <>
          {(!online || failure) && <p className="w-full">{online ? fetchFailure(failure) : t("notes.offline")}</p>}
          {failure && alternate}
          {online && cancelled && <Button size="sm" onClick={reset}>{t("notes.fetch")}</Button>}
          <Button size="sm" variant="ghost" className="text-link" onClick={() => setPasted("")}>{t("notes.paste")}</Button>
        </> : <>{t("notes.fetching")}<Button size="sm" onClick={() => { setCancelled(true); setResult(undefined); }}>{t("common.cancel")}</Button></>}
      </div>}
    <div className="mt-3 flex flex-wrap items-center gap-1">
      {(targets.length > 1 || !host) && <Select className="h-button-sm max-w-36 rounded-full bg-transparent px-2 text-meta" align="start"
        label={t("workbench.host")} value={place.hostId} disabled={!!link} options={hostOptions(targets)}
        onChange={hostId => { setPlace({ ...place, hostId }); reset(); }} />}
      {host && !online && <span className="text-meta text-fg-muted">{t("workbench.later")}</span>}
      <div className={cn("flex items-center rounded-full", place.project && "bg-field pr-1")}>
        <NoteProjectPicker hosts={hosts} single selected={place.project ? [place.project] : []} choose={project => setPlace({ ...place, project })} />
        {place.project && <Button size="icon-sm" variant="ghost" aria-label={t("workbench.clearProject")}
          onClick={() => setPlace({ hostId: place.hostId })}><XIcon /></Button>}
      </div>
      <div className="ml-auto flex items-center gap-2">
        {preview && alternate}
        {writing && !!body && <Button size="sm" variant="ghost" onClick={() => setExpanded(!expanded)}>
          {expanded ? <ArrowsInSimpleIcon /> : <ArrowsOutSimpleIcon />}{t(expanded ? "notes.collapse" : "notes.expand")}
        </Button>}
        {pasted !== undefined && <Button size="sm" variant="ghost" onClick={() => { setPasted(undefined); setCancelled(true); }}>{t("common.cancel")}</Button>}
        <Button variant="primary" disabled={!host || !!tooLong || (writing ? !body.trim() : fetching && !result)}
          onClick={submit}>{t(writing || preview ? "notes.save" : "notes.onlyUrl")}</Button>
      </div>
    </div>
  </div>;
}
