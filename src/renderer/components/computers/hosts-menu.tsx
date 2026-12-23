import { Layers, MonitorSmartphone, Plus } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { railButton } from "@/components/rail-button";
import { useNeeds } from "@/components/sidebar/needs-you";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { ComputerIcon, computerKind } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import { isMac } from "@/lib/shortcuts";
import { showHost, useShell, useShownHosts } from "@/state/shell";
import { hostName, LOCAL_HOST, useApp, useRowStatuses } from "@/state/store";

const WORKING: RowStatus[] = ["running", "background", "starting"];

/** 行尾的状态。没勾选的电脑有事等用户时先写件数，它在别处都不列出。 */
function HostStatus({ hostId, needs }: { hostId: string; needs: number }) {
  const t = useT();
  const connection = useApp((state) => state.hosts[hostId]?.connection.status);
  const ids = useApp(useShallow((state) => state.sessionOrder.filter((id) => state.sessions[id]?.hostId === hostId)));
  const working = useRowStatuses(ids).filter((status) => WORKING.includes(status)).length;
  const [text, dot] = connection !== "open" ? [t(connection === "connecting" ? "peer.state.connecting" : "peer.state.offline")]
    : needs ? [t("needs.count", { count: needs }), "bg-status-waiting"]
      : working ? [t("hosts.working", { count: working }), "bg-status-running"]
        : hostId === LOCAL_HOST ? [t(isMac ? "hosts.thisMac" : "hosts.thisComputer")]
          : [t("host.lan"), "bg-status-success"];
  return (
    <span className={cn("ml-auto flex shrink-0 items-center gap-1.5 pl-3 text-xs", needs && connection === "open" ? "text-status-waiting" : "text-fg-subtle")}>
      {dot && <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />}{text}
    </span>
  );
}

/** 图标栏下方的“远程连接”：勾选界面里显示哪些电脑。 */
export function HostsMenu() {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const shown = useShownHosts();
  const { elsewhere } = useNeeds();
  const all = Object.values(hosts);
  const waiting = Object.values(elsewhere).reduce((sum, count) => sum + count, 0);
  const label = t("hosts.title", { shown: shown.length, total: all.length });
  return (
    <Menu>
      <Tooltip content={label} side="right">
        <MenuTrigger aria-label={label} aria-description={waiting ? t("hosts.hiddenNeeds", { count: waiting }) : undefined} className={cn(railButton, "relative")}>
          <MonitorSmartphone />
          {waiting > 0 && <span aria-hidden data-dot className="absolute top-1.5 right-1.5 size-2 rounded-full bg-status-waiting ring-2 ring-sidebar" />}
        </MenuTrigger>
      </Tooltip>
      <MenuPopup side="right" align="end">
        <div className="w-72">
          <MenuCheckboxItem closeOnClick={false} checked={shown.length === all.length} className="pr-2" onCheckedChange={() => useShell.setState({ hiddenHosts: [] })}>
            <Layers className="size-4 shrink-0 text-fg-muted" />{t("hosts.all")}
            <span className="ml-auto text-xs text-fg-subtle">{t("hosts.count", { count: all.length })}</span>
          </MenuCheckboxItem>
          <div className="mx-2 my-1 h-px bg-line" />
          {all.map((host) => {
            const on = shown.includes(host.id);
            return (
              <MenuCheckboxItem
                key={host.id} closeOnClick={false} checked={on} disabled={on && shown.length === 1} className="pr-2"
                onCheckedChange={(checked) => showHost(host.id, checked)}
              >
                <ComputerIcon kind={computerKind(host.id)} className="text-fg-muted" />
                <span title={hostName(host)} className="min-w-0 truncate">{hostName(host)}</span>
                <HostStatus hostId={host.id} needs={elsewhere[host.id] ?? 0} />
              </MenuCheckboxItem>
            );
          })}
          <div className="mx-2 my-1 h-px bg-line" />
          <MenuItem onClick={() => useShell.setState({ addingHost: true })}>
            <span className="size-3.5" /><Plus className="size-4 text-fg-muted" />{t("host.add")}
          </MenuItem>
        </div>
      </MenuPopup>
    </Menu>
  );
}
