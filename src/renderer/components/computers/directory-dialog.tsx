import type { ListDirectoryResult, ProjectPreview } from "@tenonade/protocol";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeftIcon, ArrowUpIcon, CaretRightIcon, CheckIcon, FolderPlusIcon, HardDrivesIcon,
  HouseIcon, MagnifyingGlassIcon, MonitorIcon, PencilSimpleIcon, XIcon } from "@/components/ui/icons.gen";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { LocalMark, objectImage } from "@/components/ui/place-icons";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { RequestError } from "@/lib/client";
import { cn } from "@/lib/cn";
import { directoryInputError, expandHome, pathCrumbs } from "@/lib/directory-path";
import { folderName } from "@/lib/project-avatar";
import { addProject, createDirectory, errorText, listDirectory, previewProject } from "@/state/actions";
import { useShell } from "@/state/shell";
import { useApp, type HostState } from "@/state/store";
import { EditProject } from "./project-dialog";

export function startAddProject(hostId: string): void {
  useShell.setState({ browsingHost: hostId });
}

const row = "flex h-button w-full items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset [&_svg]:size-icon-toolbar [&_svg]:shrink-0";
const input = "selectable h-button min-w-0 flex-1 rounded-md bg-field px-3 text-fg outline-none focus:inset-ring-2 focus:inset-ring-focus";

function Browser({ host, close }: { host: HostState; close(): void }) {
  const t = useT();
  const { id, features } = host;
  const setup = features.projectSetup && features.displaySettings && features.projectAvatars;
  const key = "tenon:project-parent:" + id;
  const [listing, setListing] = useState<ListDirectoryResult>();
  const [previous, setPrevious] = useState<string[]>([]);
  const [preview, setPreview] = useState<ProjectPreview>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<"path" | "folder">();
  const [value, setValue] = useState("");
  const [filter, setFilter] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const known = host.projects.find(p => p.path === listing?.path && p.kind !== "scratch");
  const paths = pathCrumbs(listing?.path ?? "");
  const root = paths[0]!.path;
  const homeIndex = paths.findIndex(part => part.path === listing?.home);
  const crumbs = homeIndex > 0 ? paths.slice(homeIndex) : paths;
  const items = listing?.directories.filter(entry => entry.name.toLowerCase().includes(filter.trim().toLowerCase())) ?? [];

  useEffect(() => {
    let current = true;
    const last = localStorage.getItem(key);
    const open = async () => {
      // 上次的父目录可能已经移动。
      if (last) try { return await listDirectory(id, last); } catch { /* 回到主目录 */ }
      return listDirectory(id);
    };
    open().then(result => { if (current) setListing(result); }, cause => {
      if (current) setError(errorText(cause));
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id, key]);
  useEffect(() => {
    if (bar.current) bar.current.scrollLeft = bar.current.scrollWidth;
    if (list.current) list.current.scrollTop = 0;
  }, [listing, editing, preview]);

  const edit = (mode?: "path" | "folder") => {
    setEditing(mode);
    setError("");
    setValue(mode === "path" ? listing?.path ?? "" : "");
  };
  const go = async (path?: string, back = false, folder?: string) => {
    if (loading) return;
    setError("");
    setLoading(true);
    try {
      const next = folder && listing ? await createDirectory(id, listing.path, folder) : await listDirectory(id, path);
      if (back) setPrevious(previous.slice(0, -1));
      else if (listing && listing.path !== next.path) setPrevious([...previous, listing.path]);
      setListing(next);
      setFilter("");
      edit();
      body.current?.focus();
    } catch (cause) {
      setError(cause instanceof RequestError && cause.error.type === "CommandError" && cause.error.code === "AlreadyExists"
        ? t("directory.exists") : errorText(cause));
    } finally { setLoading(false); }
  };
  const applyInput = () => {
    if (!editing) return;
    const issue = directoryInputError(editing, value);
    if (issue) setError(t(issue));
    else if (editing === "path") void go(expandHome(value, listing?.home));
    else void go(undefined, false, value.trim());
  };
  const done = () => {
    if (listing?.parent) localStorage.setItem(key, listing.parent);
    close();
  };
  const next = async () => {
    if (!listing || loading || editing) return;
    setError("");
    setLoading(true);
    try {
      if (!known && setup) {
        const result = await previewProject(id, listing.path);
        if (!result.existing) { setPreview(result); return; }
      }
      await addProject(id, listing.path);
      done();
    } catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  };
  const keys = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || loading) return;
    const key = event.key;
    const modifier = event.metaKey || event.ctrlKey;
    if (modifier && key.toLowerCase() === "l") edit("path");
    else if (key === "Escape" && (editing || filter)) { edit(); setFilter(""); body.current?.focus(); }
    else if (event.target instanceof HTMLInputElement) {
      if (key === "Enter" && editing) applyInput();
      else if (key === "ArrowDown" && !editing) list.current?.querySelector("button")?.focus();
      else return;
    } else if (key === "Backspace" && listing?.parent) void go(listing.parent);
    else if (key === "Enter" && modifier) void next();
    else if (key === "ArrowDown" || key === "ArrowUp") {
      const rows = [...list.current?.querySelectorAll("button") ?? []];
      const at = rows.indexOf(event.target as HTMLButtonElement);
      rows[Math.min(rows.length - 1, Math.max(0, at + (key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else return;
    event.stopPropagation();
    event.preventDefault();
  };
  if (preview) return <EditProject host={host} project={preview.project} setup={{ preview, back: () => setPreview(undefined) }} onDone={done} />;

  return (
    <DialogPopup
      className="w-[min(660px,calc(100vw-48px))]" initialFocus={body}
      title={<span className="flex items-center gap-1"><span className="truncate">{t("project.addOn", { name: host.name })}</span><LocalMark hostId={id} /></span>}
    >
      <div ref={body} tabIndex={-1} onKeyDown={keys} className="flex flex-col gap-3 text-ui outline-none">
        <div className="flex min-h-button items-center gap-1 rounded-lg bg-sunken p-1">
          <Button variant="ghost" size="icon" aria-label={t("directory.back")} disabled={loading || !previous.length} onClick={() => void go(previous.at(-1), true)}><ArrowLeftIcon /></Button>
          <Button variant="ghost" size="icon" aria-label={t("directory.up")} disabled={loading || !listing?.parent} onClick={() => void go(listing?.parent)}><ArrowUpIcon /></Button>
          {editing === "path" ? <>
            <input autoFocus aria-label={t("directory.path")} value={value} onFocus={e => e.target.select()} onChange={e => setValue(e.target.value)} className={cn(input, "font-mono text-code")} />
            <Button size="icon" disabled={loading || !value.trim()} onClick={applyInput} aria-label={t("directory.openPath")}><CheckIcon /></Button>
            <Button size="icon" variant="ghost" onClick={() => edit()} aria-label={t("common.cancel")}><XIcon /></Button>
          </> : <>
            <div ref={bar} title={listing?.path} className="quiet-scroll flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap">
              {crumbs.map((part, index) => (
                <span key={part.path} className="flex shrink-0 items-center gap-0.5">
                  {index > 0 && <CaretRightIcon className="size-icon-sm text-fg-subtle" />}
                  <button className={cn("rounded-sm px-1.5 py-1 hover:bg-hover", index < crumbs.length - 1 ? "text-fg-muted" : "font-medium")}
                    disabled={loading} onClick={() => void go(part.path)}>{part.path === listing?.home ? "~" : part.name}</button>
                </span>
              ))}
            </div>
            <Button variant="ghost" size="icon" title={t("directory.path")} aria-label={t("directory.path")} onClick={() => edit("path")}><PencilSimpleIcon /></Button>
            {setup && <Button size="sm" variant="raised" disabled={!listing || loading} onClick={() => edit("folder")}><FolderPlusIcon />{t("directory.new")}</Button>}
          </>}
        </div>
        <div className="flex h-[clamp(10rem,43vh,21rem)] gap-3">
          <nav className="quiet-scroll w-1/4 shrink-0 overflow-y-auto text-fg-muted">
            <button className={cn(row, listing && listing.path === listing.home && "bg-selected text-fg")} disabled={loading} onClick={() => void go()}><HouseIcon />{t("directory.home")}</button>
            <button className={cn(row, listing && listing.path === root && "bg-selected text-fg")} disabled={loading || !listing} onClick={() => void go(root)}><MonitorIcon />{t("directory.root")}</button>
            {listing?.volumes?.map(volume => <button className={cn(row, listing.path === volume && "bg-selected text-fg")} disabled={loading} title={volume} key={volume} onClick={() => void go(volume)}>
              <HardDrivesIcon /><span className="truncate">{folderName(volume) || volume}</span>
            </button>)}
          </nav>
          <div className="flex min-w-0 flex-1 flex-col rounded-lg bg-sunken p-1">
            <label className="mx-1 mb-1 flex h-button shrink-0 items-center gap-2 px-1 text-fg-subtle">
              <MagnifyingGlassIcon className="size-icon" />
              <input aria-label={t("directory.filter")} placeholder={t("directory.filter")} className="selectable min-w-0 flex-1 bg-transparent text-fg outline-none" value={filter} onChange={e => setFilter(e.target.value)} />
              {loading && <span role="status" aria-label={t("directory.loading")}><Spinner /></span>}
            </label>
            {editing === "folder" && <div className="mb-1 flex items-center gap-1">
              <input autoFocus value={value} aria-label={t("directory.newName")} placeholder={t("directory.newName")} onChange={e => setValue(e.target.value)} className={input} />
              <Button size="sm" disabled={!value.trim() || loading} onClick={applyInput}>{t("directory.create")}</Button>
              <Button size="icon" variant="ghost" onClick={() => edit()} aria-label={t("common.cancel")}><XIcon /></Button>
            </div>}
            <ul ref={list} aria-busy={loading} aria-label={t("directory.folders")} className="quiet-scroll flex-1 overflow-y-auto">
              {items.map(entry => (
                <li key={entry.path}>
                  <button type="button" disabled={loading} title={entry.name} onClick={() => void go(entry.path)} className={row}>
                    <img alt="" src={objectImage("folder")} className="size-icon-toolbar" />
                    <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                    {host.projects.some(p => p.path === entry.path) && <span className="text-meta text-fg-subtle">{t("directory.added")}</span>}
                    {entry.isGitRepository && <span className="text-meta text-fg-subtle">{t("directory.git")}</span>}
                    <CaretRightIcon className="size-icon! text-fg-subtle" />
                  </button>
                </li>
              ))}
              {listing && !items.length && !loading && <li className="py-6 text-center text-fg-subtle">{t(filter ? "directory.none" : "directory.empty")}</li>}
            </ul>
          </div>
        </div>
        {error && <div role="alert" className="flex items-center gap-2 text-meta text-status-error">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          {!listing && <Button size="sm" onClick={() => void go()}>{t("directory.retry")}</Button>}
        </div>}
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-meta text-fg-subtle">{t("directory.target")}</span>
          <code aria-label={t("directory.current")} title={listing?.path} dir="rtl" className="selectable min-w-0 flex-1 truncate text-left font-mono text-code text-fg-muted"><bdi>{listing?.path}</bdi></code>
          <Button onClick={close}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={loading || !!editing || !listing} onClick={() => void next()}>{t(known ? "directory.open" : setup ? "directory.next" : "directory.add")}</Button>
        </div>
      </div>
    </DialogPopup>
  );
}

export function DirectoryDialog() {
  const hostId = useShell(state => state.browsingHost);
  const host = useApp(state => state.hosts[hostId ?? ""]);
  const close = () => useShell.setState({ browsingHost: undefined });
  return <Dialog open={!!host} onOpenChange={open => { if (!open) close(); }}>
    {host && <Browser key={host.id} host={host} close={close} />}
  </Dialog>;
}
