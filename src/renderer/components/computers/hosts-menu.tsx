import { DevicesIcon, PlusIcon, StackIcon, LinkSimpleIcon } from "@/components/ui/icons.gen";
import { useShallow } from "zustand/react/shallow";
import { railButton } from "@/components/rail-button";
import { useNeeds } from "@/components/sidebar/needs-you";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { RowStatus } from "@/lib/row-status";
import { showHost, useShell, useShownHosts } from "@/state/shell";
import { LOCAL_HOST, useApp, useRowStatuses } from "@/state/store";

const WORKING: RowStatus[] = ["running", "background", "starting"];

/** 行尾的状态。没勾选的电脑有事等用户时先写件数，它在别处都不列出。 */
function HostStatus({ hostId, needs }: { hostId: string; needs: number }) {
  const t = useT();
  const connection = useApp((state) => state.hosts[hostId]?.connection.status);
  const notStarted = useApp((state) => hostId === LOCAL_HOST && !!state.hosts[hostId]?.connection.failed);
  const route = useApp((state) => state.hosts[hostId]?.route);
  const tier = useApp((state) => state.hosts[hostId]?.relayTier);
  const ids = useApp(useShallow((state) => state.sessionOrder.filter((id) => state.sessions[id]?.hostId === hostId)));
  const working = useRowStatuses(ids).filter((status) => WORKING.includes(status)).length;
  const [text, dot] = connection !== "open" ? [t(notStarted ? "hosts.notStarted" : connection === "connecting" ? "peer.state.connecting" : "peer.state.offline")]
    : needs ? [t("needs.count", { count: needs }), "bg-status-waiting"]
      : working ? [t("hosts.working", { count: working }), "bg-status-running"]
        : hostId === LOCAL_HOST ? []
          : [route && t(tier ? `relay.tier.${tier}` : `host.via.${route}`), "bg-status-success"];
  return (
    <span className={cn("ml-auto flex shrink-0 items-center gap-1.5 pl-3 text-meta", needs && connection === "open" ? "text-status-waiting" : "text-fg-subtle")}>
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
        <MenuTrigger aria-label={label} aria-description={waiting ? t("hosts.hiddenNeeds", { count: waiting }) : undefined} className={railButton}>
          <DevicesIcon />
          {waiting > 0 && <span aria-hidden data-dot className="absolute top-1 right-1 size-2 rounded-full bg-status-waiting-dot ring-2 ring-app" />}
        </MenuTrigger>
      </Tooltip>
      <MenuPopup side="right" align="end">
        <div className="w-72">
          <MenuCheckboxItem closeOnClick={false} checked={shown.length === all.length} className="pr-2" onCheckedChange={() => useShell.setState({ hiddenHosts: [] })}>
            <StackIcon className="size-icon-toolbar shrink-0 text-fg-muted" />{t("hosts.all")}
            <span className="ml-auto text-meta text-fg-subtle">{t("hosts.count", { count: all.length })}</span>
          </MenuCheckboxItem>
          <div className="mx-2 my-1 h-px bg-line" />
          {all.map((host) => {
            const on = shown.includes(host.id);
            return (
              <MenuCheckboxItem
                key={host.id} closeOnClick={false} checked={on} disabled={on && shown.length === 1} className="pr-2"
                onCheckedChange={(checked) => showHost(host.id, checked)}
              >
                <HostIcon hostId={host.id} />
                <span title={host.name} className="min-w-0 truncate">{host.name}</span>
                <LocalMark hostId={host.id} />
                <HostStatus hostId={host.id} needs={elsewhere[host.id] ?? 0} />
              </MenuCheckboxItem>
            );
          })}
          <div className="mx-2 my-1 h-px bg-line" />
          <MenuItem onClick={() => useShell.setState({ addingHost: true })}>
            <span className="size-icon" /><PlusIcon className="size-icon-toolbar text-fg-muted" />{t("host.add")}
          </MenuItem>
          <MenuItem disabled={hosts.local.connection.status !== "open"} onClick={() => useShell.setState({ invitingHost: true })}>
            <span className="size-icon" /><LinkSimpleIcon className="size-icon-toolbar text-fg-muted" />{t("invite.local")}
          </MenuItem>
        </div>
      </MenuPopup>
    </Menu>
  );
}
