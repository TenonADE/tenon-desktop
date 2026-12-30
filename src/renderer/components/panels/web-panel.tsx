// web 面板：插件自带的网页在沙箱里运行，只能经 MessagePort 和自己的插件进程通信。
import { PANEL_PORT_MESSAGE, PANEL_STATE_BYTES, type JsonValue, type PanelFromPage, type PanelToPage, type PanelUpdate, type PluginLink } from "@tenonade/protocol/panel";
import { useEffect, useRef, useState } from "react";
import { panelShortcuts, runShortcut } from "@/components/use-shortcuts";
import { useLanguage } from "@/i18n";
import { cn } from "@/lib/cn";
import type { PanelStream } from "@/lib/client";
import { mountPanel, panelEnvironment } from "@/lib/panel-host";
import { errorText } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { livePanels, openTarget, usePanels, type LivePanel } from "@/state/panels";
import { HostChannels, PanelHosts } from "./panel-hosts";
import { usageChannels, type UsageChannels } from "./usage-channels";
import { LOCAL_HOST } from "@/state/store";
import { useTheme } from "@/theme";

/** 网页最多有这么多条没处理完的消息，处理掉一半再要新的。 */
const WINDOW = 16;

export interface WebPanelProps {
  id: string;
  hostId: string;
  pluginId: string;
  viewId: string;
  entry: string;
  title: string;
  sessionId?: string;
  projectId?: string;
  state?: JsonValue;
  hidden?: boolean;
  embedded: boolean;
  multiHost?: boolean;
  onReady?(): void;
  onUpdate(change: PanelUpdate): void;
  /** 打不开、插件停止或自己结束。lost 表示只是它所在的连接断了，重新打开即可。 */
  onEnd(reason: string | undefined, lost?: boolean): void;
}

/** focused 表示这个面板正显示着，而且焦点在它里面。 */
function validLink(link: PluginLink, focused: boolean): boolean {
  switch (link?.type) {
    case "session": return typeof link.sessionId === "string";
    case "file": case "diff": return typeof link.path === "string";
    // 只有用户在这个面板里点击才能打开网址，避免面板自己把内容带出去。userActivation 是整个窗口的，点别处也算，所以还要看焦点。
    case "url": return focused && /^https?:\/\//i.test(link.url) && navigator.userActivation.isActive;
    default: return false;
  }
}

function validUpdate({ title, badge, confirmClose, state }: PanelUpdate): PanelUpdate {
  return {
    ...(typeof title === "string" && { title: title.slice(0, 80) }),
    ...(typeof badge === "string" && { badge: badge.slice(0, 12) }),
    ...(typeof confirmClose === "boolean" && { confirmClose }),
    ...(state !== undefined && new Blob([JSON.stringify(state)]).size <= PANEL_STATE_BYTES && { state }),
  };
}

export function WebPanel(props: WebPanelProps) {
  const { id, hostId, pluginId, viewId, entry, sessionId, projectId, title, hidden, embedded, multiHost } = props;
  const [channels, setChannels] = useState<PanelHosts | UsageChannels>();
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string>();
  const { locale } = useLanguage();
  const dragging = usePanels((state) => state.dragging);
  const latest = useRef({ ...props, locale });
  useEffect(() => { latest.current = { ...props, locale }; });
  const post = useRef<(message: PanelToPage) => void>(undefined);

  useEffect(() => {
    const shortcuts = panelShortcuts(embedded);
    const mount = mountPanel({ multiHost, hostId, pluginId, entry, shortcuts, environment: () => panelEnvironment(latest.current.locale, embedded) });
    let stream: PanelStream | undefined;
    let extra: PanelHosts | UsageChannels | undefined;
    let port: MessagePort | undefined;
    let done = false;
    const live: LivePanel = {};
    const finish = (reason?: string, lost?: boolean) => {
      if (done) return;
      done = true;
      latest.current.onEnd(reason, lost);
    };

    // 网页每次加载都送来新的端口，对应一次新的打开。
    function connect(next: MessagePort) {
      void stream?.close("detached");
      extra?.close();
      port?.close();
      stream = undefined;
      port = next;
      const send = (message: PanelToPage) => next.postMessage(message);
      if (multiHost) {
        extra = pluginId === "usage" && viewId === "usage" && hostId === LOCAL_HOST
          ? usageChannels.attach(send) : new PanelHosts(send);
        setChannels(extra);
      }
      let consumed = 0;
      const { state } = latest.current;
      send({ type: "environment", environment: panelEnvironment(latest.current.locale, embedded) });
      const opened = clientFor(hostId).openPanel({ type: "OpenPluginPanel", pluginId, viewId, sessionId, projectId, locale: latest.current.locale, state }, {
        onMessage: (payload) => { if (port === next) send({ type: "message", payload }); },
        onEnd: (reason, lost) => { if (port === next) finish(reason, lost); },
      });
      live.opened = opened;
      opened.then((panel) => {
        if (live.closing && port === next) return;
        if (done || port !== next) return void panel.close("detached");
        stream = panel;
        latest.current.onReady?.();
        post.current = send;
        send({ type: "opened", context: panel.context, state });
        panel.credit(WINDOW);
        deliver();
      }, (error) => { if (port === next) finish(errorText(error)); });
      next.onmessage = ({ data }: MessageEvent<PanelFromPage>) => {
        switch (data?.type) {
          case "received":
            if (data.channel !== undefined) return extra?.stream(data.channel)?.credit(1);
            if (++consumed < WINDOW / 2) return;
            stream?.credit(consumed);
            consumed = 0;
            return;
          case "send":
            (data.channel === undefined ? opened.then((panel) => panel.send(data.payload))
              : extra?.stream(data.channel)?.send(data.payload) ?? Promise.reject(new Error("Panel closed"))).then(
              () => send({ type: "sent", id: data.id }),
              (error) => send({ type: "sent", id: data.id, error: errorText(error) }),
            );
            return;
          case "update": return latest.current.onUpdate(validUpdate(data.change));
          case "open":
            if (data.link?.type === "artifactFile") {
              if (embedded && !latest.current.hidden && (!projectId || data.link.projectId === undefined || data.link.projectId === projectId)) {
                openTarget({ type: "artifactFile", path: data.link.path, projectId: projectId ?? data.link.projectId }, hostId);
              }
              return;
            }
            if (validLink(data.link, !latest.current.hidden && document.activeElement === frame.current)) openTarget(data.link, hostId);
            return;
          case "shortcut":
            if (shortcuts.includes(data.key)) runShortcut(data.key);
        }
      };
    }

    const receive = ({ source, data, ports }: MessageEvent) => {
      if (data === PANEL_PORT_MESSAGE && ports[0] && source === frame.current?.contentWindow) connect(ports[0]);
    };
    // 面板打开后才把目标交过去，之后新来的随到随送。
    function deliver() {
      const targets = usePanels.getState().targets[id];
      if (!stream || !targets?.length) return;
      usePanels.setState((state) => ({ targets: { ...state.targets, [id]: [] } }));
      for (const target of targets) post.current?.({ type: "target", target });
    }
    window.addEventListener("message", receive);
    const unwatch = usePanels.subscribe((state, before) => { if (state.targets !== before.targets) deliver(); });
    livePanels.set(id, live);
    setSrc(mount.url);
    return () => {
      done = true;
      window.removeEventListener("message", receive);
      unwatch();
      livePanels.delete(id);
      post.current = undefined;
      if (!live.closing) void stream?.close("detached");
      extra?.close();
      port?.close();
      mount.unmount();
    };
  }, [id, hostId, pluginId, viewId, entry, sessionId, projectId, embedded, multiHost]);

  // 语言和主题切换时马上告诉网页。系统深浅变化不经过 useTheme，单独监听。
  useEffect(() => {
    const push = () => post.current?.({ type: "environment", environment: panelEnvironment(locale, embedded) });
    push();
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", push);
    const unwatch = useTheme.subscribe(push);
    return () => {
      dark.removeEventListener("change", push);
      unwatch();
    };
  }, [locale, embedded]);

  // 收起后焦点不能留在看不见的网页里。
  useEffect(() => { if (hidden) frame.current?.blur(); }, [hidden]);

  return (
    <>
      {multiHost && channels && <HostChannels channels={channels} pluginId={pluginId} viewId={viewId} />}
      <iframe
        ref={frame} src={src} title={title} sandbox="allow-scripts" allow="clipboard-write"
        className={cn("size-full border-0", dragging && "pointer-events-none")}
      />
    </>
  );
}
