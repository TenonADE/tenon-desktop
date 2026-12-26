// 添加和移除电脑、移除项目的弹窗。
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { RequestError } from "@/lib/client";
import { errorText, getPeerGrant, pairHost, removeHost, removeProject } from "@/state/actions";
import { useShell } from "@/state/shell";
import { useApp } from "@/state/store";
import { PairLinkForm } from "../pair-link-form";

export function AddHostDialog() {
  const t = useT();
  const open = useShell((state) => state.addingHost);
  const close = () => useShell.setState({ addingHost: false });
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogPopup title={t("host.add")} description={t("host.addDesc")}>
        <PairLinkForm submitLabel={t("host.pairSubmit")} onSubmit={async (link) => {
          await pairHost(link);
          close();
        }} />
      </DialogPopup>
    </Dialog>
  );
}

export function RemoveHostDialog() {
  const t = useT();
  const hostId = useShell((state) => state.removingHost);
  const name = useApp((state) => state.hosts[hostId ?? ""]?.name) ?? "";
  const isPeer = useApp((state) => !!hostId && state.hosts.local.peers.some((peer) => peer.peerId === hostId));
  const [inboundGrantHost, setInboundGrantHost] = useState<string>();
  const [busy, setBusy] = useState(false);
  const close = () => useShell.setState({ removingHost: undefined });
  useEffect(() => {
    if (!hostId || !isPeer) return;
    let active = true;
    void getPeerGrant(hostId).then((grant) => { if (active) setInboundGrantHost(grant ? hostId : undefined); }, () => {});
    return () => { active = false; };
  }, [hostId, isPeer]);
  const hasInboundGrant = !!hostId && isPeer && inboundGrantHost === hostId;
  const remove = async () => {
    setBusy(true);
    try {
      await removeHost(hostId!);
      close();
    } catch (error) {
      toastError(t("host.removeFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!hostId} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogPopup title={t("host.removeTitle", { name })} description={t("host.removeDesc")}>
        {hasInboundGrant && <p className="mb-3 text-meta text-fg-muted">{t("network.removeKeepsInbound")}</p>}
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" disabled={busy} onClick={() => void remove()}>{t("host.remove")}</Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

export function RemoveProjectDialog() {
  const target = useShell((state) => state.removingProject);
  const close = () => useShell.setState({ removingProject: undefined });
  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) close(); }}>
      {target && <RemoveProject key={target.hostId + target.projectId} {...target} onDone={close} />}
    </Dialog>
  );
}

function RemoveProject({ hostId, projectId, onDone }: { hostId: string; projectId: string; onDone(): void }) {
  const t = useT();
  const project = useApp((state) => state.hosts[hostId]?.projects.find((item) => item.id === projectId));
  const agents = useApp(useShallow((state) => state.sessionOrder.flatMap((id) => {
    const session = state.sessions[id]?.hostId === hostId ? state.sessions[id].session : undefined;
    return session?.plugins?.some(({ projectIds }) => projectIds?.includes(projectId))
      ? [session.title || t("common.unnamedSession")] : [];
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  /** 后台拒绝时给出了是哪个任务。 */
  const reason = (failure: unknown) => {
    if (failure instanceof RequestError && failure.error.type === "CommandError" && failure.error.sessionId) {
      const { code, sessionId } = failure.error;
      const name = useApp.getState().sessions[sessionId]?.session?.title || t("common.unnamedSession");
      if (code === "SessionBusy") return t("project.removeBusy", { name });
    }
    return errorText(failure);
  };
  const remove = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await removeProject(hostId, projectId);
      onDone();
    } catch (failure) {
      setError(reason(failure));
      setBusy(false);
    }
  };
  return (
    <DialogPopup title={t("project.removeTitle", { name: project?.name ?? "" })} description={t("project.removeDesc")}>
      <div className="flex flex-col gap-3 text-ui">
        {project && <p className="truncate font-mono text-code text-fg-muted" title={project.path}>{project.path}</p>}
        {agents.length > 0 && <p>{t("project.removeManaged", { names: agents.join(t("common.listSep")) })}</p>}
        {error && <p role="alert" className="text-status-error">{error}</p>}
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
          <Button variant="danger" disabled={busy} onClick={() => void remove()}>{t("project.remove")}</Button>
        </div>
      </div>
    </DialogPopup>
  );
}
