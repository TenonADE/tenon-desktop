// 在面板网页里最先运行，提供 window.tenonPanel。
import type { PanelHost, PanelEnvironment, PanelFromPage, PanelToPage, PluginLink, JsonValue, PluginContext } from "@tenonade/protocol/panel";

export interface BridgeOptions {
  /** 见协议的 PANEL_PORT_MESSAGE。 */
  tag: string;
  stateBytes: number;
  environment: PanelEnvironment;
  multiHost?: boolean;
  mac: boolean;
  shortcuts: string[];
}

/** 以源码形式注入网页，不能引用函数以外的任何变量。 */
export function installBridge({ tag, stateBytes, environment, multiHost, mac, shortcuts }: BridgeOptions): void {
  const { port1: port, port2 } = new MessageChannel();
  const post = (message: PanelFromPage) => port.postMessage(message);
  const ready = Promise.withResolvers<{ context: PluginContext; state?: JsonValue }>();
  const sends = new Map<number, PromiseWithResolvers<void>>();
  const queues = new Map<number | undefined, JsonValue[]>();
  let hosts: PanelHost[] = [];
  let onHosts: ((hosts: PanelHost[]) => void) | undefined;
  const targets: PluginLink[] = [];
  let nextId = 0;
  const draining = new Set<number | undefined>();
  let onMessage: ((payload: JsonValue, channel?: number) => void | Promise<void>) | undefined;
  let onOpen: ((target: PluginLink) => void) | undefined;
  let onEnvironment: ((environment: PanelEnvironment) => void) | undefined;

  function apply({ locale, appearance, theme }: PanelEnvironment) {
    const root = document.documentElement;
    root.lang = locale === "zh" ? "zh-CN" : "en";
    root.dataset.appearance = appearance;
    root.style.colorScheme = appearance;
    for (const [name, value] of Object.entries(theme)) root.style.setProperty(name, value);
  }

  // 处理完一条才算收下，桌面端据此控制插件的输出速度。
  async function drain(channel?: number) {
    if (draining.has(channel) || !onMessage) return;
    const inbox = queues.get(channel)!;
    draining.add(channel);
    while (inbox.length && queues.has(channel)) {
      try {
        await onMessage(inbox.shift()!, channel);
      } catch (error) {
        console.error(error);
      }
      post({ type: "received", channel });
    }
    draining.delete(channel);
  }

  port.onmessage = ({ data }: MessageEvent<PanelToPage>) => {
    switch (data.type) {
      case "environment":
        environment = data.environment;
        apply(environment);
        onEnvironment?.(environment);
        break;
      case "opened":
        ready.resolve({ context: data.context, state: data.state });
        break;
      case "hosts":
        hosts = data.hosts;
        for (const channel of queues.keys()) {
          if (channel !== undefined && !hosts.some((host) => host.channel === channel)) queues.delete(channel);
        }
        onHosts?.(hosts);
        break;
      case "message":
        if (!queues.has(data.channel)) queues.set(data.channel, []);
        queues.get(data.channel)!.push(data.payload);
        void drain(data.channel);
        break;
      case "sent": {
        const send = sends.get(data.id);
        sends.delete(data.id);
        if (data.error === undefined) send?.resolve();
        else send?.reject(new Error(data.error));
        break;
      }
      case "target":
        if (onOpen) onOpen(data.target);
        else targets.push(data.target);
    }
  };

  window.tenonPanel = Object.freeze({
    ready: ready.promise,
    get environment() { return environment; },
    ...(multiHost && { onHosts(listener: (hosts: PanelHost[]) => void) {
      onHosts = listener;
      if (hosts.length) listener(hosts);
    } }),
    send(payload: JsonValue, channel?: number) {
      const send = Promise.withResolvers<void>();
      sends.set(++nextId, send);
      post({ type: "send", id: nextId, payload, channel });
      return send.promise;
    },
    onMessage(listener: typeof onMessage) {
      onMessage = listener;
      for (const channel of queues.keys()) void drain(channel);
    },
    onEnvironment(listener: typeof onEnvironment) { onEnvironment = listener; },
    onOpen(listener: (target: PluginLink) => void) {
      onOpen = listener;
      for (const target of targets.splice(0)) listener(target);
    },
    update(change: Parameters<typeof window.tenonPanel.update>[0]) {
      if (new TextEncoder().encode(JSON.stringify(change.state) ?? "").length > stateBytes) {
        throw new RangeError("Panel state exceeds " + stateBytes + " bytes");
      }
      post({ type: "update", change });
    },
    open(link: PluginLink) { post({ type: "open", link }); },
  });

  window.addEventListener("keydown", (event) => {
    if (event.altKey || event.metaKey !== mac || event.ctrlKey === mac) return;
    const key = (event.shiftKey ? "⇧" : "") + (event.code === "Backslash" ? "\\" : event.key.toLowerCase());
    if (!shortcuts.includes(key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    post({ type: "shortcut", key });
  }, true);

  apply(environment);
  window.parent.postMessage(tag, "*", [port2]);
}
