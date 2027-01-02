import { decodeCanvasLayout, type CanvasLayout, type ArtifactDetail } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { Markdown } from "../thread/markdown";
import { fieldClass, inputClass } from "@/components/ui/field";
import { toastError } from "@/components/ui/toast";
import { Dialog, DialogClose, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { artifactNote, artifactChatPlace, setNoteEdit, useWorkbench, type NoteEdit, type TodoPlace } from "@/state/workbench";
import { ProjectPicker } from "./todo-input";
import { exportArtifact } from "@/state/artifact-transfer";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Button } from "@/components/ui/button";
import { CaretDownIcon, DownloadSimpleIcon, GlobeIcon, ListChecksIcon, NotePencilIcon, ArrowClockwiseIcon, ArrowSquareOutIcon, ChatsIcon, PencilSimpleIcon, InfoIcon } from "@/components/ui/icons.gen";
import { Select } from "@/components/ui/select";
import { useT } from "@/i18n";
import { ArtifactCanvas } from "./artifact-canvas";
import { artifactUrl, readChunks, webLink, mountArtifact, readArtifactEntry, unmountArtifact, type Artifact } from "@/lib/artifact-host";
import { pageTheme } from "@/lib/artifact-theme";
import { useTheme } from "@/theme";
import { RequestError } from "@/lib/client";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { errorCode, errorText, openSession, openWorkbenchChat, workbenchDraft, type Conversion } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { openSnapshot, usePanels } from "@/state/panels";
import { useApp } from "@/state/store";
import { PanelNote } from "./panel-note";

/** 实时文件、缩略图和交互视图各有独立的打开 ID。 */
export function ArtifactFrame(props: Artifact & { title: string; preview?: boolean }) {
  const t = useT();
  const { hostId, entryPath, title, preview } = props;
  const { artifactId, artifactVersion } = props.source === "artifact" ? props : {};
  const { sessionId, projectId } = props.source === "file" ? props : {};
  const [css, setCss] = useState(() => artifactId ? pageTheme() : undefined);
  useEffect(() => {
    if (!artifactId) return;
    const sync = () => setCss(pageTheme());
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", sync);
    const unsubscribe = useTheme.subscribe(sync);
    sync();
    return () => {
      scheme.removeEventListener("change", sync);
      unsubscribe();
    };
  }, [artifactId]);
  const [entry, setEntry] = useState<{ openId: string; url: string; layout?: CanvasLayout }>();
  const [failure, setFailure] = useState<"artifacts.forbidden" | "artifacts.failed" | "panels.artifactFailed">();
  useEffect(() => {
    const { openId, url } = mountArtifact(artifactId !== undefined
      ? { hostId, source: "artifact", artifactId, artifactVersion: artifactVersion!, entryPath, css }
      : { hostId, source: "file", sessionId: sessionId!, projectId, entryPath });
    let closed = false;
    const failed = artifactId ? "artifacts.failed" : "panels.artifactFailed";
    void readArtifactEntry(openId, entryPath).then(file => {
      if (closed) return;
      if (!file) return setFailure(failed);
      const layout = artifactId && entryPath === "canvas.json"
        ? decodeCanvasLayout(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(file.body)))
        : undefined;
      setEntry({ openId, url, layout });
    }).catch(error => {
      if (closed) return;
      const denied = error instanceof RequestError && error.error.type === "CommandError" && error.error.code === "Forbidden";
      setFailure(artifactId && denied ? "artifacts.forbidden" : failed);
    });
    return () => {
      closed = true;
      unmountArtifact(openId);
    };
  }, [hostId, artifactId, artifactVersion, sessionId, projectId, entryPath, css]);
  if (failure) return <PanelNote title={t(failure)} />;
  if (!entry) return <PanelNote title={t("panels.starting")} icon={<Spinner />} />;
  if (entry.layout) return <ArtifactCanvas openId={entry.openId} layout={entry.layout} renderPage={(page, inert) =>
    <ArtifactIframe title={page.title} src={artifactUrl(entry.openId, page.path)} preview={inert} />} />;
  return <ArtifactIframe title={title} src={entry.url} preview={preview} />;
}

function ArtifactIframe({ title, src, preview }: { title: string; src: string; preview?: boolean }) {
  const dragging = usePanels(state => state.dragging);
  return <iframe title={title} src={src} inert={preview} tabIndex={preview ? -1 : undefined} sandbox="allow-scripts" referrerPolicy="no-referrer"
    className={cn("size-full border-0", (preview || dragging) && "pointer-events-none")} />;
}

export function ArtifactPanel({ hostId, artifactId, title, version, globalPage, filter, queued }: {
  hostId: string; artifactId: string; title: string; version?: number; globalPage?: boolean; filter?: TodoPlace; queued?: string;
}) {
  const t = useT();
  const host = useApp(state => state.hosts[hostId]);
  const unavailable = artifactNote(host, artifactId);
  const summary = host?.artifacts?.find(a => a.id === artifactId);
  const latest = summary?.latestVersion;
  const [detail, setDetail] = useState<ArtifactDetail>();
  const [error, setError] = useState<string>();
  const [body, setBody] = useState<{ version: number; text: string }>();
  const [attempt, setAttempt] = useState(0);
  const refresh = () => setAttempt(n => n + 1);
  const key = JSON.stringify([hostId, artifactId]);
  const saved = useWorkbench(s => s.edits?.[key]);
  const [original, setOriginal] = useState<NoteEdit>();
  const [restored, setRestored] = useState(!!saved);
  const draft = saved ?? original;
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const editing = draft && !reading;
  const current = detail?.versions.find(v => v.version === (version ?? detail.latestVersion));
  const markdown = current && body?.version === current.version ? body.text : undefined;
  const isNote = current && /\.md$/i.test(current.entry);
  const newest = Math.max(latest ?? 0, detail?.latestVersion ?? 0);
  const changed = draft && newest > draft.expectedVersion;
  function choose(choice?: number) {
    if (globalPage) useApp.setState({ artifactSelection: { hostId, artifactId, version: choice } });
    else openSnapshot(hostId, artifactId, title, choice);
  }

  useEffect(() => {
    if (unavailable || queued !== undefined) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const { artifact } = await clientFor(hostId).request({ type: "GetArtifact", artifactId }, undefined, signal);
      if (signal.aborted) return;
      setDetail(artifact);
      setError(undefined);
      const selected = artifact.versions.find(v => v.version === (version ?? artifact.latestVersion));
      if (!selected || !/\.md$/i.test(selected.entry)) return;
      const file = await readChunks(hostId, { type: "ReadArtifactFile", source: "artifact",
        artifactId, artifactVersion: selected.version, path: selected.entry }, signal);
      if (!signal.aborted) setBody({ version: selected.version, text: new TextDecoder().decode(file.body) });
    }
    void load().catch(reason => { if (!signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  // 收到版本通知和手动刷新时，都从所属电脑重新拉完整版本列表。
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [hostId, artifactId, version, latest, attempt, unavailable, queued]);

  function chat(conversion?: Conversion) {
    if (!info) return;
    const place = artifactChatPlace(hostId, info, filter);
    useApp.setState({ artifactSelection: undefined });
    workbenchDraft(place.hostId, place.projectId ?? null, "artifact", info, conversion, hostId);
  }
  function edit(next: NoteEdit) {
    if (!original) setOriginal({ ...next, ...next.original });
    setNoteEdit(key, next);
  }
  function finish() {
    setNoteEdit(key);
    setOriginal(undefined);
    setRestored(false);
    choose();
    refresh();
  }
  async function save() {
    if (!saved || !draft || !detail || busy) return;
    setBusy(true);
    try {
      if (Array.from(draft.title.trim()).length > 200 || Array.from(draft.markdown).length > 131072) throw new Error(t("notes.tooLong"));
      await clientFor(hostId).request({ type: "UpdateArtifact", artifactId, title: draft.title.trim(), markdown: draft.markdown,
        expectedVersion: changed ? newest : draft.expectedVersion });
      // 另一视图可能已经继续写了。
      if (useWorkbench.getState().edits?.[key] === draft) finish();
    } catch (reason) {
      if (errorCode(reason) === "ArtifactChanged") {
        toastError(t("notes.changed"));
        refresh();
      } else toastError(t("notes.saveFailed"), errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    if (!current || busy) return;
    setBusy(true);
    try {
      await exportArtifact(hostId, artifactId, current.version);
    } catch {
      toastError(t("artifacts.exportFailed"));
    } finally {
      setBusy(false);
    }
  }
  async function assign(projectId?: string) {
    try {
      await clientFor(hostId).request({ type: "UpdateArtifact", artifactId, projectId: projectId ?? null });
      refresh();
    } catch (reason) {
      toastError(t("artifacts.updateFailed"), errorText(reason));
    }
  }
  const info = detail && detail.latestVersion > (latest ?? 0) ? detail : summary ?? detail;
  const disabled = !!unavailable || busy;
  const versionOptions = detail?.versions.toSorted((a, b) => b.version - a.version).map(v => ({
    value: String(v.version), label: "v" + v.version,
  }));
  const article = "selectable mx-auto w-full max-w-[760px] px-5 py-6 text-body wrap-anywhere";
  if (queued !== undefined) return <div className="quiet-scroll h-full overflow-auto">
    <Markdown note={hostId} id={artifactId} text={queued} className={article} />
  </div>;
  return <div className="flex h-full flex-col">
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-line-subtle px-3 py-1">
      {versionOptions && <Select label={t("artifacts.version")} value={String(editing ? draft?.expectedVersion : current?.version)} disabled={!!editing}
        className="h-7 px-2 text-meta" options={versionOptions} onChange={value => choose(Number(value) === newest ? undefined : Number(value))} />}
      <Button variant="ghost" size="icon-sm" title={t("common.refresh")} aria-label={t("common.refresh")}
        disabled={disabled} onClick={refresh}><ArrowClockwiseIcon /></Button>
      {current && !editing && <Button size="icon-sm" variant="ghost" disabled={disabled} aria-label={t("artifacts.export")}
        title={t("artifacts.export")} onClick={() => void download()}><DownloadSimpleIcon /></Button>}
      {info && <Dialog>
        <DialogTrigger render={<Button variant="ghost" size="icon-sm" title={t("artifacts.details")} aria-label={t("artifacts.details")} />}><InfoIcon /></DialogTrigger>
        <DialogPopup title={t("artifacts.details")} className="max-h-[80vh] overflow-y-auto text-ui">
          {host && !disabled && <ProjectPicker hosts={[host]} place={{ hostId, projectId: info.projectId }} onChange={p => void assign(p.projectId)} />}
          {info.sourceSessionId && <Button variant="ghost" size="sm" onClick={() => openSession(info.sourceSessionId!, hostId)}>
            <ChatsIcon />{t("artifacts.source")}
          </Button>}
          <h3 className="my-2 font-semibold">{t("notes.talks")}</h3>
          {!info.sessions.length && <span className="text-fg-muted">{t("notes.none")}</span>}
          {info.sessions.map(s => <button type="button" key={JSON.stringify([s.deviceId, s.sessionId])} onClick={() => openWorkbenchChat(s)}
            className="block min-h-row w-full truncate text-left hover:text-link">{s.title}</button>)}
        </DialogPopup>
      </Dialog>}
      {info?.url && webLink(info.url) && <a className="inline-flex max-w-36 items-center gap-1 text-meta text-link hover:underline"
        href={info.url} aria-label={t("notes.original")} title={info.url} target="_blank" rel="noreferrer"><span className="truncate">{new URL(info.url).hostname}</span><ArrowSquareOutIcon /></a>}
      <span className="flex-1" />
      {!editing && info && !unavailable && <>
        {draft ? <Button size="sm" onClick={() => setReading(false)}>{t("notes.resume")}</Button> :
          isNote && current?.version === info.latestVersion && markdown !== undefined &&
          <Button size="sm" variant="ghost" onClick={() => {
            const base = { title: info.title, markdown };
            setOriginal({ ...base, original: base, expectedVersion: info.latestVersion });
            setRestored(false);
            setReading(false);
          }}><PencilSimpleIcon />{t("workbench.edit")}</Button>}
        <Menu>
          <MenuTrigger render={<Button size="sm" />}>{t("artifacts.convert")}<CaretDownIcon /></MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => chat("todos")}><ListChecksIcon />{t("notes.extract")}</MenuItem>
            {info.kind === "html" && <MenuItem onClick={() => chat("note")}><NotePencilIcon />{t("artifacts.makeNote")}</MenuItem>}
            {info.kind === "note" && <MenuItem onClick={() => chat("page")}><GlobeIcon />{t("artifacts.makePage")}</MenuItem>}
          </MenuPopup>
        </Menu>
        <Button variant="primary" size="sm" onClick={() => chat()}>{t("notes.chat")}</Button>
      </>}
      {!globalPage && !editing && <Button variant="ghost" size="icon-sm" title={t("artifacts.open")} aria-label={t("artifacts.open")}
        onClick={() => useApp.setState({ page: "workbench", artifactSelection: { hostId, artifactId, version } })}><ArrowSquareOutIcon /></Button>}
    </div>
    {editing && draft ? <div className="mx-auto flex min-h-0 w-full max-w-[820px] flex-1 flex-col gap-3 p-4">
      <input className={inputClass} value={draft.title} disabled={busy} aria-label={t("notes.noteTitle")}
        onChange={e => edit({ ...draft, title: e.target.value })} />
      <textarea autoFocus className={cn(fieldClass, "selectable min-h-0 w-full flex-1 resize-none py-3 text-body")}
        value={draft.markdown} disabled={busy} aria-label={t("notes.body")} onChange={e => edit({ ...draft, markdown: e.target.value })} />
      <p role="status" className="text-ui text-fg-muted empty:hidden">
        {[restored && saved && t("notes.restored"), changed && t("notes.changed"), unavailable || error].filter(Boolean).join(" ")}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        {saved ? <Dialog>
          <DialogTrigger render={<Button disabled={busy} variant="ghost" className="mr-auto" />}>{t("notes.drop")}</DialogTrigger>
          <DialogPopup title={t("notes.confirmDrop")} description={t("notes.dropWarning")}>
            <div className="flex justify-end gap-2">
              <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
              <Button variant="danger" onClick={finish}>{t("notes.drop")}</Button>
            </div>
          </DialogPopup>
        </Dialog> : <Button disabled={busy} onClick={() => setOriginal(undefined)}>{t("common.cancel")}</Button>}
        {changed && <Button disabled={disabled} onClick={() => { setReading(true); choose(); }}>{t("notes.viewLatest")}</Button>}
        <Button variant="primary" disabled={disabled || !detail || !saved || !draft.title.trim() || !draft.markdown.trim()}
          onClick={() => void save()}>{t(changed ? "notes.saveLatest" : "workbench.save")}</Button>
      </div>
    </div> : <div className="quiet-scroll min-h-0 flex-1 overflow-auto">
      {unavailable || error ? <PanelNote title={unavailable ?? t("artifacts.failed")} detail={unavailable ? undefined : error} />
        : !current ? <PanelNote title={t(detail ? "artifacts.failed" : "panels.starting")} />
        : isNote ? markdown === undefined ? <PanelNote title={t("panels.starting")} /> :
          <Markdown note={hostId} id={artifactId} text={markdown} className={article} />
        : <ArtifactFrame source="artifact" key={current.version + "/" + attempt} hostId={hostId} artifactId={artifactId}
            artifactVersion={current.version} entryPath={current.entry} title={info?.title ?? title} />}
    </div>}
  </div>;
}
