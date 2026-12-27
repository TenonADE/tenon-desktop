// 面板网页的文件：经协议从插件所在的电脑读取，入口网页里加上接口脚本和当前主题。
import { PANEL_PORT_MESSAGE, PANEL_STATE_BYTES, type PanelEnvironment } from "@tenonade/protocol/panel";
import { PANEL_SCHEME } from "../../shared/bridge";
import { fixedTokens, themeTokens } from "../../shared/theme-tokens.gen";
import { clientFor } from "../state/connections";
import { installBridge, type BridgeOptions } from "./panel-bridge";
import { isMac } from "./shortcuts";

const BRIDGE = "__tenon/bridge.js";

interface Mount {
  hostId: string;
  pluginId: string;
  entry: string;
  environment(): PanelEnvironment;
  shortcuts: string[];
  multiHost?: boolean;
}

const mounts = new Map<string, Mount>();

/** 登记一次打开，返回网页地址。地址里的 ID 是随机的，面板之间互相访问不到。 */
export function mountPanel(mount: Mount): { url: string; unmount(): void } {
  const id = crypto.randomUUID();
  mounts.set(id, mount);
  return { url: `${PANEL_SCHEME}://${id}/${mount.entry}`, unmount: () => mounts.delete(id) };
}

const names = [
  ...Object.keys({ ...themeTokens, ...fixedTokens }).map((token) => "--tn-" + token.replaceAll(".", "-")),
  ...["page", "title", "body", "ui", "meta", "code", "micro"].flatMap((type) => ["", "-line", "-weight"].map((part) => `--tn-type-${type}${part}`)),
  ...[4, 8, 12, 16, 24, 32].map((space) => `--tn-space-${space}`),
  "--tn-size-button", "--tn-size-icon", "--tn-size-icon-toolbar",
];

export function panelEnvironment(locale: "zh" | "en", embedded: boolean): PanelEnvironment {
  const style = getComputedStyle(document.documentElement);
  const theme = Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name).trim()]));
  // 整页透出宿主窗口的背景，插件拿不到本机背景图片。嵌入面板仍沿用侧栏底色。
  theme["--tn-surface-panel"] = embedded ? theme["--tn-surface-sidebar"]! : "transparent";
  return {
    locale,
    appearance: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    theme,
  };
}

async function readAsset({ hostId, pluginId }: Mount, path: string): Promise<Uint8Array<ArrayBuffer>> {
  const client = clientFor(hostId);
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  let offset = 0;
  do {
    const { size, data } = await client.request({ type: "GetPluginAsset", pluginId, path, offset });
    // 读到一半文件变了，交给重新打开处理。
    if (bytes && bytes.length !== size) throw new Error("Plugin asset changed while loading");
    bytes ??= new Uint8Array(size);
    const chunk = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    if (!chunk.length && offset < size) throw new Error("Incomplete plugin asset");
    bytes.set(chunk, offset);
    offset += chunk.length;
  } while (offset < bytes.length);
  return bytes;
}

/** 脚本先于插件自己的脚本运行，样式让页面在加载期间就是当前主题。 */
export function injectBridge(html: string, { theme, appearance }: PanelEnvironment): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (!head) throw new Error("Panel page needs a <head>");
  const at = head.index + head[0].length;
  const vars = Object.entries(theme).map(([name, value]) => `${name}:${value}`).join(";");
  return html.slice(0, at)
    + `<style>:root{${vars};color-scheme:${appearance}}html{background:var(--tn-surface-panel);color:var(--tn-text-primary);font:var(--tn-type-ui)/1.5 var(--tn-font-sans)}</style>`
    + `<script src="/${BRIDGE}"></script>` + html.slice(at);
}

export async function loadPanelFile(id: string, path: string): Promise<Uint8Array<ArrayBuffer>> {
  const mount = mounts.get(id);
  if (!mount) throw new Error("Panel closed");
  const environment = mount.environment();
  if (path === BRIDGE) {
    const options: BridgeOptions = {
      tag: PANEL_PORT_MESSAGE, stateBytes: PANEL_STATE_BYTES, environment, mac: isMac, shortcuts: mount.shortcuts, multiHost: mount.multiHost,
    };
    return new TextEncoder().encode(`(${installBridge})(${JSON.stringify(options)});`);
  }
  const bytes = await readAsset(mount, path);
  return path === mount.entry ? new TextEncoder().encode(injectBridge(new TextDecoder().decode(bytes), environment)) : bytes;
}
