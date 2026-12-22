// web 面板：插件自带的网页在沙箱里运行，只能经 MessagePort 和自己的插件进程通信。
import { PANEL_PORT_MESSAGE, PANEL_STATE_BYTES, type JsonValue, type PanelFromPage, type PanelToPage, type PanelUpdate, type PluginLink } from "@tenonade/protocol/panel";
import { useEffect, useRef, useState } from "react";
import { PANEL_SHORTCUTS, runShortcut } from "@/components/use-shortcuts";
import { useLanguage } from "@/i18n";
import { cn } from "@/lib/cn";
import type { PanelStream } from "@/lib/client";
import { mountPanel, panelEnvironment } from "@/lib/panel-host";
import { errorText } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { livePanels, openTarget, usePanels } from "@/state/panels";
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
  onUpdate(change: PanelUpdate): void;
  /** 打不开、插件停止或自己结束。 */
  onEnd(reason: string | undefined): void;
}

function validLink(link: PluginLink): boolean {
  switch (link?.type) {
    case "session": return typeof link.sessionId === "string";
    case "file": case "diff": return typeof link.path === "string";
    // 只有用户点击才能打开网址，避免面板自己把内容带出去。
    case "url": return /^https?:\/\//i.test(link.url) && navigator.userActivation.isActive;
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
  const { id, hostId, pluginId, viewId, entry, sessionId, projectId, title, hidden } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string>();
  const { locale } = useLanguage();
  const dragging = usePanels((state) => state.dragging);
  const latest = useRef({ ...props, locale });
  useEffect(() => { latest.current = { ...props, locale }; });
  const post = useRef<(message: PanelToPage) => void>(undefined);

  useEffect(() => {
    const mount = mountPanel({ hostId, pluginId, entry, shortcuts: PANEL_SHORTCUTS, environment: () => panelEnvironment(latest.current.locale) });
    let stream: PanelStream | undefined;
    let port: MessagePort | undefined;
    let done = false;
    const finish = (reason?: string) => {
      if (done) return;
      done = true;
      latest.current.onEnd(reason);
    };

    // 网页每次加载都送来新的端口，对应一次新的打开。
    function connect(next: MessagePort) {
      stream?.close("detached");
      port?.close();
      stream = undefined;
      port = next;
      const send = (message: PanelToPage) => next.postMessage(message);
      let consumed = 0;
      const { state } = latest.current;
      send({ type: "environment", environment: panelEnvironment(latest.current.locale) });
      const opened = clientFor(hostId).openPanel({ type: "OpenPluginPanel", pluginId, viewId, sessionId, projectId, locale: latest.current.locale, state }, {
        onMessage: (payload) => { if (port === next) send({ type: "message", payload }); },
        onEnd: (reason) => { if (port === next) finish(reason); },
      });
      opened.then((panel) => {
        if (done || port !== next) return panel.close("detached");
        stream = panel;
        post.current = send;
        send({ type: "opened", context: panel.context, state });
        panel.credit(WINDOW);
        deliver();
      }, (error) => { if (port === next) finish(errorText(error)); });
      next.onmessage = ({ data }: MessageEvent<PanelFromPage>) => {
        switch (data?.type) {
          case "received":
            if (++consumed < WINDOW / 2) return;
            stream?.credit(consumed);
            consumed = 0;
            return;
          case "send":
            opened.then((panel) => panel.send(data.payload)).then(
              () => send({ type: "sent", id: data.id }),
              (error) => send({ type: "sent", id: data.id, error: errorText(error) }),
            );
            return;
          case "update": return latest.current.onUpdate(validUpdate(data.change));
          case "open":
            if (validLink(data.link)) openTarget(data.link);
            return;
          case "shortcut":
            if (PANEL_SHORTCUTS.includes(data.key)) runShortcut(data.key);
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
    livePanels.set(id, { close: () => stream?.close("closed") });
    setSrc(mount.url);
    return () => {
      done = true;
      window.removeEventListener("message", receive);
      unwatch();
      livePanels.delete(id);
      post.current = undefined;
      stream?.close("detached");
      port?.close();
      mount.unmount();
    };
  }, [id, hostId, pluginId, viewId, entry, sessionId, projectId]);

  // 语言和主题切换时马上告诉网页。系统深浅变化不经过 useTheme，单独监听。
  useEffect(() => {
    const push = () => post.current?.({ type: "environment", environment: panelEnvironment(locale) });
    push();
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", push);
    const unwatch = useTheme.subscribe(push);
    return () => {
      dark.removeEventListener("change", push);
      unwatch();
    };
  }, [locale]);

  // 收起后焦点不能留在看不见的网页里。
  useEffect(() => { if (hidden) frame.current?.blur(); }, [hidden]);

  return (
    <iframe
      ref={frame} src={src} title={title} sandbox="allow-scripts" allow="clipboard-write"
      className={cn("size-full border-0 bg-app", dragging && "pointer-events-none")}
    />
  );
}
