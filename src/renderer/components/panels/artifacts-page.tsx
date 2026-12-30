import { useState } from "react";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { ArrowClockwiseIcon, TrashIcon } from "@/components/ui/icons.gen";
import { LocalMark } from "@/components/ui/place-icons";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { errorText } from "@/state/actions";
import { deleteArtifact, loadArtifacts, useArtifactHosts, useArtifactList } from "@/state/artifacts";
import { titleOf, useApp } from "@/state/store";
import { ArtifactPanel } from "./artifact-panel";
import { PanelNote } from "./panel-note";

function HostStatus({ hostId }: { hostId: string }) {
  const t = useT();
  const status = useArtifactList(hostId);
  const name = useApp(state => state.hosts[hostId]?.name);
  return status === "failed" ? (
    <div role="alert" className="flex items-center gap-1 rounded-lg bg-card p-3 text-meta text-fg-muted">
      <span className="min-w-0 flex-1 truncate">{name} · {t("artifacts.failed")}</span>
      <Button size="sm" onClick={() => void loadArtifacts(hostId)}>{t("common.retry")}</Button>
    </div>
  ) : null;
}

interface Target {
  hostId: string;
  artifactId: string;
  title: string;
}

export function ArtifactsPage() {
  const t = useT();
  const ids = useArtifactHosts();
  const hosts = useApp(state => state.hosts);
  const selected = useApp(state => state.artifactSelection);
  const [computer, setComputer] = useState("");
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [remove, setRemove] = useState<Target>();
  const [busy, setBusy] = useState(false);
  const filterHost = ids.includes(computer) ? computer : "";
  const computers = ids.map(id => hosts[id]!);
  const projects = new Map<string, string>();
  const all = computers.filter(host => !filterHost || host.id === filterHost).flatMap(host =>
    (host.artifacts ?? []).map(artifact => {
      const projectId = artifact.projectId;
      const projectKey = projectId && JSON.stringify([host.id, projectId]);
      const name = projectId && (host.projects.find(p => p.id === projectId)?.name || projectId);
      if (projectKey && name) projects.set(projectKey, filterHost || computers.length === 1 ? name : name + " · " + host.name);
      return { host, artifact, projectKey, name };
    }));
  const filterProject = projects.has(project) ? project : "";
  const needle = query.trim().toLowerCase();
  const items = all.filter(({ artifact, projectKey, name }) => (!filterProject || filterProject === projectKey) &&
    (!needle || [artifact.title, name].some(value => value?.toLowerCase().includes(needle))))
    .sort((a, b) => b.artifact.updatedAt - a.artifact.updatedAt);
  const match = items.find(row => row.host.id === selected?.hostId && row.artifact.id === selected.artifactId);
  const current = match ?? items[0];
  const loading = computers.some(host => !host.artifactStatus || host.artifactStatus === "loading");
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

  return (
    <>
      <TopBar>
        <h1 className="mr-auto shrink-0 text-title font-semibold text-fg">{t("artifacts.title")}</h1>
        <div className="no-drag flex min-w-0 items-center gap-2">
          <Select className="max-w-36" label={t("artifacts.allHosts")} value={filterHost}
            options={[{ value: "", label: t("artifacts.allHosts") }, ...computers.map(host => ({
              value: host.id, label: host.name, render: <><span className="truncate">{host.name}</span><LocalMark hostId={host.id} /></>,
            }))]} onChange={id => { setComputer(id); setProject(""); }} />
          <Select className="max-w-40" label={t("artifacts.allProjects")} value={filterProject}
            options={[{ value: "", label: t("artifacts.allProjects") }, ...Array.from(projects, ([value, label]) => ({ value, label }))]}
            onChange={setProject} />
          <input type="search" className="h-button w-48 min-w-0 rounded-md bg-field px-3 text-ui text-fg outline-none focus:ring-2 focus:ring-focus"
            aria-label={t("artifacts.search")} placeholder={t("artifacts.search")} value={query} onChange={e => setQuery(e.target.value)} />
          <Button variant="ghost" size="icon" aria-label={t("common.refresh")} title={t("common.refresh")}
            onClick={() => ids.forEach(id => void loadArtifacts(id))}><ArrowClockwiseIcon /></Button>
        </div>
      </TopBar>
      <div className="flex min-h-0 flex-1 gap-3 px-4 pb-4">
        <div className="quiet-scroll flex w-1/3 max-w-96 min-w-52 flex-col gap-2 overflow-y-auto p-1">
          {ids.map(id => <HostStatus key={id} hostId={id} />)}
          {items.map(row => {
            const { host, artifact, name } = row;
            const { id: artifactId, title, latestVersion, updatedAt, sourceSessionId } = artifact;
            const hostId = host.id;
            return (
              <div key={JSON.stringify([hostId, artifactId])} className={cn("flex items-center gap-1 rounded-lg bg-card pr-2 shadow-card",
                row === current && "ring-2 ring-inset ring-focus")}>
                <button type="button" aria-current={row === current} className="flex min-w-0 flex-1 flex-col gap-1 px-3 py-2.5 text-left"
                  onClick={() => useApp.setState({ artifactSelection: { hostId, artifactId } })}>
                  <span className="w-full truncate text-ui font-medium text-fg">{title}</span>
                  <span className="flex w-full items-center gap-1 text-meta text-fg-muted">
                    <span className="max-w-1/2 truncate">{host.name}</span><LocalMark hostId={hostId} />
                    <span className="truncate">{name}{name && sourceSessionId && " · "}{sourceSessionId && <SourceTitle id={sourceSessionId} />}</span>
                  </span>
                  <span className="text-meta text-fg-subtle">v{latestVersion} · {ago(updatedAt)}</span>
                </button>
                <Button variant="ghost" size="icon-sm" aria-label={t("artifacts.confirm", { title })} title={t("artifacts.delete")}
                  onClick={() => setRemove({ hostId, artifactId, title })}><TrashIcon /></Button>
              </div>
            );
          })}
        </div>
        <div className="my-1 min-w-0 flex-1 overflow-hidden rounded-lg bg-card shadow-card">
          {current ? <ArtifactPanel key={JSON.stringify([current.host.id, current.artifact.id])} globalPage hostId={current.host.id}
            artifactId={current.artifact.id} title={current.artifact.title} version={match ? selected?.version : undefined} />
            : <PanelNote title={t(!ids.length ? "artifacts.noHost" : loading ? "panels.starting" : "artifacts.empty")} />}
        </div>
      </div>
      <Dialog open={!!remove} onOpenChange={open => { if (!open && !busy) setRemove(undefined); }}>
        <DialogPopup title={t("artifacts.confirm", { title: remove?.title ?? "" })} description={t("artifacts.warning")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button disabled={busy} />}>{t("common.cancel")}</DialogClose>
            <Button variant="danger" disabled={busy} onClick={() => void confirm()}>{t("artifacts.delete")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function SourceTitle({ id }: { id: string }) {
  const t = useT();
  return useApp(state => state.sessions[id]?.session ? titleOf(state.sessions[id]?.session) : t("artifacts.source"));
}
