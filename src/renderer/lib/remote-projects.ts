// 其他电脑上的项目：总管负责范围的选项和状态说明。纯函数，不依赖 React。
import type { ManagedRemoteProject, RemoteComputer } from "@tenonade/protocol";
import { t } from "../i18n";

export const managesRemote = (selected: readonly ManagedRemoteProject[], peerId: string, projectId: string) =>
  selected.some((item) => item.peerId === peerId && item.projectId === projectId);

/** 电脑名后面的说明，能用时返回 undefined。 */
export function computerNote({ state, error }: RemoteComputer): string | undefined {
  if (error === "PeerUnsupported") return t("remoteProject.unsupported");
  if (state === "disabled" || error === "RemoteDelegationDisabled" || error === "PeerIdentityMismatch") return t("remoteProject.revoked");
  if (state === "connecting") return t("peer.state.connecting");
  return state === "online" && !error ? undefined : t("peer.state.offline");
}

export const projectNote = ({ unavailable }: RemoteComputer["projects"][number]) =>
  unavailable && (unavailable === "offline" ? t("peer.state.offline") : t(`remoteProject.${unavailable}`));

/** 按电脑列出可选的项目。草稿里已选的项目不在目录里时也列出，才能取消。没有项目的在线电脑不占位置。 */
export function projectGroups(computers: RemoteComputer[], selected: readonly ManagedRemoteProject[]): RemoteComputer[] {
  const groups = computers.map((computer) => ({ ...computer, projects: [...computer.projects] }));
  for (const { peerId, projectId, name = projectId, computer = peerId } of selected) {
    let group = groups.find((item) => item.peerId === peerId);
    if (!group) groups.push(group = { peerId, name: computer, state: "disabled", projects: [] });
    if (group.projects.some((project) => project.id === projectId)) continue;
    group.projects.push({ id: projectId, name, unavailable: computerNote(group) ? "offline" : "removed" });
  }
  return groups.filter((group) => group.projects.length || computerNote(group));
}

export function toggleRemote(selected: readonly ManagedRemoteProject[], item: ManagedRemoteProject, on: boolean): ManagedRemoteProject[] {
  const others = selected.filter(({ peerId, projectId }) => peerId !== item.peerId || projectId !== item.projectId);
  return on ? [...others, item] : others;
}
