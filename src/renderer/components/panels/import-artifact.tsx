import { useEffect, useRef, useState } from "react";
import { formatSize } from "@/components/attachment";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { artifactIcons } from "@/components/workbench-link";
import { useT } from "@/i18n";
import { PackageError, parsePackage, type ArtifactPackage } from "@/lib/artifact-package";
import { errorCode } from "@/state/actions";
import { prepareImport } from "@/state/artifact-transfer";
import { useApp, type HostState } from "@/state/store";
import { lastNotePlace, rememberArtifactPlace, workbenchOnline } from "@/state/workbench";
import { hostOptions, ProjectPicker } from "./todo-input";

export function ImportArtifactDialog({ file, targets, close }: { file: File; targets: HostState[]; close(): void }) {
  const t = useT();
  const [place, setPlace] = useState(() => targets.length ? lastNotePlace(targets) : { hostId: "" });
  const [content, setContent] = useState<ArtifactPackage>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const job = useRef<ReturnType<typeof prepareImport>>(undefined);
  const host = targets.find(h => h.id === place.hostId);
  useEffect(() => {
    let active = true;
    void parsePackage(file).then(value => {
      if (active) setContent(value);
    }, error => {
      if (active) setFailure(t(error instanceof PackageError ? `artifacts.package.${error.reason}` : "artifacts.package.invalid"));
    });
    return () => { active = false; };
  }, [file, t]);

  async function send() {
    if (!content || !workbenchOnline(host) || busy) return;
    setFailure(undefined);
    setBusy(true);
    try {
      job.current ??= prepareImport(place, content);
      const artifact = await job.current();
      rememberArtifactPlace(place);
      close();
      useApp.setState({ artifactSelection: { hostId: place.hostId, artifactId: artifact.id } });
    } catch (error) {
      const code = errorCode(error);
      setFailure(t(code === "PermissionDenied" || code === "Forbidden" ? "artifacts.noPermission"
        : code === "ArtifactExists" ? "artifacts.exists"
        : code === "PluginUnavailable" ? "workbench.unavailable"
        : code === "FileTooLarge" ? "artifacts.package.limit"
        : code === "InvalidArguments" ? "artifacts.package.invalid"
        : code === "NotFound" ? "artifacts.projectGone" : "artifacts.interrupted"));
    } finally {
      setBusy(false);
    }
  }
  const Icon = content && artifactIcons[content.kind];
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogPopup title={t("artifacts.importTitle")} className="space-y-4">
      {content && Icon ? <>
        <div className="flex items-center gap-3 rounded-md bg-field p-4">
          <Icon className="size-icon-nav shrink-0 text-fg-muted" />
          <div className="min-w-0">
            <p className="text-ui font-semibold wrap-anywhere">{content.title}</p>
            <p className="mt-1 text-meta text-fg-muted">
              {t(`artifacts.${content.kind}`)} · {t("artifacts.files", { count: content.files.length })} · {formatSize(content.files.reduce((sum, f) => sum + f.bytes.length, 0))}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-ui">
          {(targets.length > 1 || !host) && <Select label={t("workbench.host")} value={place.hostId} options={hostOptions(targets)}
            disabled={busy || !!failure} onChange={hostId => setPlace({ hostId })} />}
          {host && (busy || failure ? <span>{host.projects.find(p => p.id === place.projectId)?.name ?? t("workbench.global")}</span>
            : <ProjectPicker hosts={[host]} place={place} onChange={setPlace} />)}
        </div>
        {!workbenchOnline(host) && <p className="text-ui text-fg-muted">{t("artifacts.offline")}</p>}
      </> : !failure && <Spinner />}
      {failure && <p role="alert" className="text-ui text-status-error">{failure}</p>}
      <div className="flex justify-end gap-2">
        <DialogClose render={<Button disabled={busy} />}>{t(content ? "common.cancel" : "common.close")}</DialogClose>
        {content && <Button variant="primary" disabled={!workbenchOnline(host) || busy} onClick={() => void send()}>
          {busy && <Spinner />}{t(busy ? "artifacts.importing" : failure ? "common.retry" : "artifacts.import")}
        </Button>}
      </div>
    </DialogPopup>
  </Dialog>;
}
