// 在其他电脑上逐级选一个文件夹，添加为项目。
import type { ListDirectoryResult } from "@tenonade/protocol";
import { ChevronRight, CornerLeftUp, Folder, FolderGit2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { addProject, errorText, listDirectory, pickProject } from "@/state/actions";
import { useShell } from "@/state/shell";
import { LOCAL_HOST, useApp } from "@/state/store";

/** 本机用系统的选择窗口，其他电脑用下面的弹窗。 */
export function startAddProject(hostId: string): void {
  if (hostId === LOCAL_HOST) void pickProject();
  else useShell.setState({ browsingHost: hostId });
}

const rowClass =
  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset [&_svg]:size-4 [&_svg]:shrink-0";

function Browser({ hostId, close }: { hostId: string; close(): void }) {
  const t = useT();
  // 省略路径时从那台电脑的用户目录开始。每次重试换一个新对象。
  const [target, setTarget] = useState<{ path?: string }>({});
  const [loaded, setLoaded] = useState<{ target: object; listing?: ListDirectoryResult; error?: string }>();
  const [listing, setListing] = useState<ListDirectoryResult>();
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  useEffect(() => {
    let current = true;
    listDirectory(hostId, target.path).then(
      (result) => {
        if (!current) return;
        setListing(result);
        setLoaded({ target });
      },
      (error) => { if (current) setLoaded({ target, error: errorText(error) }); },
    );
    return () => { current = false; };
  }, [hostId, target]);
  const loading = loaded?.target !== target;
  const error = loading ? undefined : loaded.error;
  const go = (path: string) => {
    setAddError("");
    setTarget({ path });
  };
  const add = async () => {
    setAdding(true);
    try {
      await addProject(hostId, listing!.path);
      close();
    } catch (cause) {
      setAddError(errorText(cause));
      setAdding(false);
    }
  };
  return (
    <>
      <div className="mb-2 flex h-7 items-center gap-2">
        <Button
          variant="ghost" size="icon" aria-label={t("directory.up")} title={t("directory.up")}
          disabled={loading || !listing?.parent} onClick={() => go(listing!.parent!)}
        >
          <CornerLeftUp />
        </Button>
        <code aria-label={t("directory.current")} title={listing?.path} className="selectable min-w-0 flex-1 truncate font-mono text-xs text-fg-muted">
          {listing?.path}
        </code>
        {loading && <span role="status" aria-label={t("directory.loading")}><Spinner /></span>}
      </div>
      <div aria-busy={loading} className="quiet-scroll h-[min(20rem,50vh)] overflow-y-auto rounded-md border border-line p-1">
        {error !== undefined ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
            <p role="alert" className="text-status-error">{error}</p>
            <Button size="sm" onClick={() => setTarget({ ...target })}>{t("directory.retry")}</Button>
          </div>
        ) : listing && (
          <ul aria-label={t("directory.folders")} className={loading ? "opacity-50" : undefined}>
            {listing.directories.map((entry) => (
              <li key={entry.path}>
                <button type="button" disabled={loading} title={entry.name} onClick={() => go(entry.path)} className={rowClass}>
                  {entry.isGitRepository ? <FolderGit2 aria-hidden className="text-accent" /> : <Folder aria-hidden className="text-fg-subtle" />}
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  {entry.isGitRepository && <span className="shrink-0 text-xs text-fg-subtle">{t("directory.git")}</span>}
                  <ChevronRight aria-hidden className="size-3.5! text-fg-subtle" />
                </button>
              </li>
            ))}
            {listing.directories.length === 0 && <li className="py-6 text-center text-fg-subtle">{t("directory.empty")}</li>}
          </ul>
        )}
      </div>
      {addError && <p role="alert" className="mt-2 text-xs text-status-error">{addError}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <Button onClick={close}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={loading || error !== undefined || adding} onClick={() => void add()}>
          {adding && <Spinner />}{t("directory.add")}
        </Button>
      </div>
    </>
  );
}

export function DirectoryDialog() {
  const t = useT();
  const hostId = useShell((state) => state.browsingHost);
  const name = useApp((state) => state.hosts[hostId ?? ""]?.name) ?? "";
  const close = () => useShell.setState({ browsingHost: undefined });
  return (
    <Dialog open={!!hostId} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogPopup title={t("project.addOn", { name })} description={t("directory.desc")}>
        {hostId && <Browser key={hostId} hostId={hostId} close={close} />}
      </DialogPopup>
    </Dialog>
  );
}
