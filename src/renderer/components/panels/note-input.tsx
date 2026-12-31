import type { NoteFetchMethod, NotePreview } from "@tenonade/protocol";
import { useLayoutEffect, useState } from "react";
import { webLink } from "@/lib/artifact-host";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { ArrowsClockwiseIcon, ArrowsInSimpleIcon, ArrowsOutSimpleIcon, XIcon } from "@/components/ui/icons.gen";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { errorCode, errorText } from "@/state/actions";
import { fetchFailure, fetchPreview } from "@/state/note-fetch";
import type { HostState } from "@/state/store";
import { addNote, workbenchOnline, setNewNote, type TodoPlace, type NewNote } from "@/state/workbench";
import { hostOptions, ProjectPicker } from "./todo-input";

export function NoteInput({ targets, draft }: { targets: HostState[]; draft: NewNote }) {
  const t = useT();
  const { place, link, text, pasted } = draft;
  const close = () => setNewNote();
  const setPlace = (value: TodoPlace) => setNewNote({ ...draft, place: value });
  const setPasted = (value?: string) => setNewNote({ ...draft, pasted: value });
  const [expanded, setExpanded] = useState(false);
  const [method, setMethod] = useState<NoteFetchMethod>();
  const [cancelled, setCancelled] = useState(false);
  const [result, setResult] = useState<NotePreview | Error>();
  const host = targets.find(h => h.id === place.hostId);
  const online = workbenchOnline(host);
  const input = text.trim();
  const url = webLink(input) ? input : /^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(input) && webLink("https://" + input)
    ? "https://" + input : undefined;
  const tooLong = url && Array.from(url).length > 4096;
  const fetching = !!url && online && !tooLong && !cancelled && pasted === undefined;
  const preview = !(result instanceof Error) ? result : undefined;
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
    if (!host || (!writing && !preview)) return;
    try {
      if (writing && Array.from(body).length > 131072) throw new Error(t("notes.tooLong"));
      addNote(place, { url, markdown: preview?.markdown ?? body, title: preview?.title }, link);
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
        onChange={e => { if (e.target.value.trim() !== input) reset(); setNewNote({ ...draft, text: e.target.value }); }}
        onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === "Escape") close(); }} />
      <Button size="icon" variant="ghost" aria-label={t("common.close")} onClick={close}><XIcon /></Button>
    </div>
    {pasted !== undefined ? <textarea autoFocus rows={5} className={cn(fieldClass, "selectable mt-3 w-full resize-y py-2", expanded && "h-[55vh]")}
      value={pasted} onChange={e => setPasted(e.target.value)} placeholder={t("notes.paste")} aria-label={t("notes.body")} />
      : url && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-field p-3 text-ui" aria-live="polite">
        {tooLong ? t("notes.longUrl") : preview ? <>
          <div className="min-w-40 flex-1 space-y-1 wrap-anywhere">
            <h3 className="font-semibold">{preview.title}</h3>
            <p className="line-clamp-2 text-meta text-fg-muted">{preview.markdown}</p>
            <p className="text-meta text-fg-muted">{new URL(url).hostname}</p>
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
        onChange={hostId => { setPlace({ hostId }); setResult(undefined); }} />}
      {host && !online && <span className="text-meta text-fg-muted">{t("workbench.later")}</span>}
      <ProjectPicker hosts={host ? [host] : []} place={place} onChange={setPlace} />
      <div className="ml-auto flex items-center gap-2">
        {preview && alternate}
        {writing && !!body && <Button size="sm" variant="ghost" onClick={() => setExpanded(!expanded)}>
          {expanded ? <ArrowsInSimpleIcon /> : <ArrowsOutSimpleIcon />}{t(expanded ? "notes.collapse" : "notes.expand")}
        </Button>}
        {pasted !== undefined && <Button size="sm" variant="ghost" onClick={() => { setPasted(undefined); setCancelled(true); }}>{t("common.cancel")}</Button>}
        <Button variant="primary" disabled={!host || !!tooLong || (writing ? !body.trim() : !preview)}
          onClick={submit}>{t("notes.save")}</Button>
      </div>
    </div>
  </div>;
}
