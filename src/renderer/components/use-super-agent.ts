import { coordinatorPlugin } from "@/lib/plugins";
import { startHostId, useShell, useShownHosts } from "@/state/shell";
import { useApp, type HostState } from "@/state/store";

export function agentPlugin(host: HostState) {
  if (host.connection.status !== "open" || !host.features.sessionCollaboration || !host.features.topics) return;
  return coordinatorPlugin(host.plugins);
}

/** 在能新建 Domo 的电脑里，优先选当前对话或草稿所在的那台。 */
export function useNewAgent() {
  const shown = useShownHosts();
  const hostId = useApp((state) => {
    const available = shown.filter((id) => agentPlugin(state.hosts[id]!));
    return available.length ? startHostId(state, available) : undefined;
  });
  return hostId ? () => useShell.setState({ newAgent: hostId }) : undefined;
}
