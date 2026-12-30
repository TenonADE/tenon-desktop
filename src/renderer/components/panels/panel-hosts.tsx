// 内置整页的附加通道。每台电脑独立打开、分配额度和关闭。
import { panelCapabilities, type PanelHost, type PanelToPage } from "@tenonade/protocol/panel";
import { useEffect, useRef } from "react";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import type { PanelStream } from "@/lib/client";
import { clientFor } from "@/state/connections";
import { useShownHosts } from "@/state/shell";
import { useApp, type HostState } from "@/state/store";
import { useLanguage } from "@/i18n";
import { useTheme } from "@/theme";

export function availability(host: HostState, pluginId: string, viewId: string): PanelHost["status"] {
  if (host.connection.revoked) return "failed";
  if (host.connection.status !== "open") return "offline";
  if (!host.features.pluginPanels) return "outdated";
  const plugin = host.plugins.find((item) => item.builtin && item.manifest.id === pluginId);
  // 启动时主机先连上，插件目录还没返回。此时不能把已显示的离线用量当作停用而清空。
  if (!plugin && pluginId === "usage" && !host.pluginsLoaded && host.features.plugins) return "offline";
  if (!plugin?.enabled) return "disabled";
  const view = plugin.manifest.contributes.pages?.find((item) => item.id === viewId);
  return panelCapabilities(view?.entry).multiHost ? "opening" : "outdated";
}

interface Slot {
  host: PanelHost;
  stream?: PanelStream;
}

export class PanelHosts {
  private next = 0;
  private slots = new Map<string, Slot>();
  private post: (message: PanelToPage) => void;

  constructor(post: (message: PanelToPage) => void) { this.post = post; }

  stream(channel: number) {
    for (const slot of this.slots.values()) if (slot.host.channel === channel) return slot.stream;
  }

  private publish() {
    this.post({ type: "hosts", hosts: Array.from(this.slots.values(), ({ host }) => host) });
  }

  sync(hosts: PanelHost[], pluginId: string, viewId: string, locale: "zh" | "en") {
    let changed = false;
    for (const [id, slot] of this.slots) {
      if (hosts.some((host) => host.id === id)) continue;
      this.slots.delete(id);
      void slot.stream?.close("detached");
      changed = true;
    }
    for (const host of hosts) {
      const old = this.slots.get(host.id);
      const available = host.status === "opening";
      if (old && (old.host.status === host.status || available && ["ready", "failed"].includes(old.host.status))) {
        if (old.host.name !== host.name || old.host.icon !== host.icon ||
            old.host.localMark?.icon !== host.localMark?.icon || old.host.localMark?.label !== host.localMark?.label) {
          Object.assign(old.host, { name: host.name, icon: host.icon, localMark: host.localMark });
          changed = true;
        }
        continue;
      }
      const slot = { host };
      this.slots.set(host.id, slot);
      void old?.stream?.close("detached");
      changed = true;
      if (available) void this.open(slot, pluginId, viewId, locale);
    }
    if (changed) this.publish();
  }

  private async open(slot: Slot, pluginId: string, viewId: string, locale: "zh" | "en") {
    const { host } = slot;
    const current = () => this.slots.get(host.id) === slot;
    const fail = () => {
      if (!current()) return;
      host.status = "failed";
      delete host.channel;
      this.publish();
    };
    try {
      const stream = await clientFor(host.id).openPanel({ type: "OpenPluginPanel", pluginId, viewId, locale }, {
        onMessage: (payload) => {
          if (current() && host.channel) this.post({ type: "message", channel: host.channel, payload });
        },
        onEnd: (_reason, lost) => {
          if (!lost || !current()) return fail();
          host.status = "opening";
          delete host.channel;
          this.publish();
          void this.open(slot, pluginId, viewId, locale);
        },
      });
      if (!current() || host.status !== "opening") return void stream.close("detached");
      slot.stream = stream;
      host.status = "ready";
      host.channel = ++this.next;
      this.publish();
      stream.credit(4);
    } catch { fail(); }
  }

  close() {
    for (const { stream } of this.slots.values()) void stream?.close("detached");
    this.slots.clear();
  }
}

// 直接取 HostIcon 和 LocalMark 的绘制结果，不向网页传 HTML。网页读不到这里的文件，图片要转成 data URL。
function iconURL(element: Element) {
  if (element instanceof HTMLImageElement) {
    // 还没加载完，加载后会重新同步。
    if (!element.naturalWidth) return "";
    const canvas = document.createElement("canvas");
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    canvas.getContext("2d")!.drawImage(element, 0, 0);
    return canvas.toDataURL();
  }
  const color = getComputedStyle(element).color;
  const svg = element instanceof SVGElement ? element.outerHTML.replace(' xmlns="http://www.w3.org/2000/svg"', "") :
    `<svg viewBox="0 0 16 16"><text x="8" y="13" text-anchor="middle" font-size="14">${element.innerHTML}</text></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg.replace("<svg ", `<svg xmlns="http://www.w3.org/2000/svg" color="${color}" `));
}

export function HostChannels({ channels, pluginId, viewId }: { channels: Pick<PanelHosts, "sync">; pluginId: string; viewId: string }) {
  const shown = useShownHosts();
  const hosts = useApp((state) => state.hosts);
  const { locale } = useLanguage();
  const icons = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sync = () => channels.sync(shown.map((id, i) => {
      const host = hosts[id]!;
      const row = icons.current!.children[i]!;
      const mark = row.querySelector<HTMLElement>('[role="img"]');
      const localMark = mark ? { icon: iconURL(mark.firstElementChild!), label: mark.title } : undefined;
      return { id, name: host.name, icon: iconURL(row.firstElementChild!.firstElementChild!), localMark, status: availability(host, pluginId, viewId) };
    }), pluginId, viewId, locale);
    sync();
    const row = icons.current!;
    row.addEventListener("load", sync, true);
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", sync);
    const unwatch = useTheme.subscribe(sync);
    return () => {
      row.removeEventListener("load", sync, true);
      dark.removeEventListener("change", sync);
      unwatch();
    };
  }, [channels, pluginId, viewId, locale, shown, hosts]);
  return <div hidden ref={icons}>{shown.map((id) => <span key={id}><HostIcon hostId={id} /><LocalMark hostId={id} /></span>)}</div>;
}
