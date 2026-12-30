import type { ArtifactList, ArtifactUpdated } from "@tenonade/protocol";
import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { t } from "../i18n";
import { pluginEnabled } from "../lib/plugins";
import { clientFor, connections } from "./connections";
import { useShownHosts } from "./shell";
import { updateHost, useApp, type HostState } from "./store";

export function artifactsEnabled(host?: HostState): host is HostState {
  return host?.connection.status === "open" && host.relayTier !== "ordinary" && host.features.artifacts &&
    host.plugins.some(p => p.manifest.id === "artifacts" && p.builtin && pluginEnabled(p) && p.status !== "failed");
}

export function artifactNote(host: HostState | undefined, id: string) {
  if (host?.connection.status !== "open") return t("panels.offline");
  if (host.relayTier === "ordinary") return t("panels.artifactRelay");
  if (!host.features.artifacts || !host.features.artifactFiles) return t("panels.artifactOld");
  if (!artifactsEnabled(host)) return t("panels.disabled", { name: t("artifacts.title") });
  if (host.removedArtifacts?.has(id)) return t("artifacts.deleted");
}

export function useArtifactHosts() {
  const shown = useShownHosts();
  return useApp(useShallow(state => shown.filter(id => artifactsEnabled(state.hosts[id]))));
}

/** 列表和推送按收帧顺序写入。在首次完整列表到达前，也要让打开的面板跟随新版本。 */
export function applyArtifactUpdate(hostId: string, update: ArtifactUpdated | ArtifactList) {
  updateHost(hostId, host => {
    if (!artifactsEnabled(host)) return {};
    const removedArtifacts = new Set(host.removedArtifacts);
    let artifacts;
    if (update.type === "ArtifactList") {
      artifacts = [...update.artifacts];
      for (const item of artifacts) removedArtifacts.delete(item.id);
    } else {
      artifacts = (host.artifacts ?? []).filter(a => a.id !== update.artifactId);
      if (update.artifact) {
        removedArtifacts.delete(update.artifactId);
        artifacts.push(update.artifact);
      } else removedArtifacts.add(update.artifactId);
    }
    return { artifacts: artifacts.sort((a, b) => b.updatedAt - a.updatedAt), removedArtifacts,
      artifactStatus: update.type === "ArtifactList" ? "ready" : host.artifactStatus };
  });
}

export async function loadArtifacts(hostId: string) {
  const host = useApp.getState().hosts[hostId];
  if (!artifactsEnabled(host) || host.artifactStatus === "loading") return;
  const client = clientFor(hostId);
  updateHost(hostId, { artifactStatus: "loading" });
  try {
    await client.request({ type: "ListArtifacts" });
  } catch {
    if (connections.get(hostId)?.client === client) updateHost(hostId, { artifactStatus: "failed" });
  }
}

export function useArtifactList(hostId?: string) {
  const status = useApp(state => hostId ? state.hosts[hostId]?.artifactStatus : undefined);
  useEffect(() => {
    if (hostId && !status) void loadArtifacts(hostId);
  }, [hostId, status]);
  return status;
}

export async function deleteArtifact(hostId: string, artifactId: string) {
  const client = clientFor(hostId);
  await client.request({ type: "DeleteArtifact", artifactId });
  if (connections.get(hostId)?.client === client) applyArtifactUpdate(hostId, { type: "ArtifactUpdated", artifactId });
}
