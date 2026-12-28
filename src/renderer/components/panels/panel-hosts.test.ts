import type { PluginInfo } from "@tenonade/protocol";
import type { PanelHost, PanelToPage } from "@tenonade/protocol/panel";
import { expect, it, vi } from "vitest";
import { panelShortcuts } from "@/components/use-shortcuts";
import { type PanelStream } from "@/lib/client";
import { clientFor } from "@/state/connections";
import { createHost } from "@/state/store";
import { availability, PanelHosts } from "./panel-hosts";

vi.mock("@/theme", () => ({}));
vi.mock("@/state/connections", () => ({ clientFor: vi.fn<typeof clientFor>() }));

it("混用新旧内置插件，离线、未启用和旧版分别标记，第三方同名页无权接入", () => {
  const plugin = (entry: string): PluginInfo => ({
    type: "PluginInfo", enabled: true, builtin: true, status: "idle",
    manifest: { id: "demo", version: "1", api: 1, entry: "main.js", name: "Demo",
      contributes: { pages: [{ id: "stats", title: "Stats", icon: "chart", kind: "web", entry }] } },
  });
  const host = createHost({ id: "b", name: "B" });
  host.features.pluginPanels = true;
  const status = (p: PluginInfo) => availability({ ...host, plugins: [p] }, "demo", "stats");
  // 插件整页转发后退和前进，嵌入面板把 Ctrl+[ 留给终端。
  expect(panelShortcuts(false)).toEqual(["\\", "k", "b", "[", "]"]);
  expect(panelShortcuts(true)).toEqual(["\\", "k", "b"]);
  const current = plugin("ui/multi-host.html");
  expect(status(current)).toBe("offline");
  host.connection = { status: "open" };
  expect(status(current)).toBe("opening");
  expect(status(plugin("ui/index.html"))).toBe("outdated");
  expect(status({ ...current, enabled: false })).toBe("disabled");
  expect(status({ ...current, builtin: false })).toBe("disabled");
});

it("慢机不挡其他通道，取消勾选关闭迟到的流，断线后丢弃旧消息", async () => {
  const slow = Promise.withResolvers<PanelStream>();
  const stream = () => ({ context: { locale: "zh" as const }, close: vi.fn<PanelStream["close"]>(), send: vi.fn<PanelStream["send"]>(), credit: vi.fn<PanelStream["credit"]>() });
  const a = stream(), b = stream();
  const openPanel = vi.fn<ReturnType<typeof clientFor>["openPanel"]>().mockReturnValueOnce(slow.promise).mockResolvedValueOnce(b);
  vi.mocked(clientFor).mockReturnValue({ openPanel } as unknown as ReturnType<typeof clientFor>);
  const messages: PanelToPage[] = [];
  const channels = new PanelHosts(message => messages.push(structuredClone(message)));
  const host = (id: string): PanelHost => ({ id, name: id, icon: "", status: "opening" });
  channels.sync([host("a"), host("b")], "p", "v", "zh");
  await Promise.resolve();
  expect(channels.stream(1)).toBe(b);
  channels.sync([host("b")], "p", "v", "zh");
  slow.resolve(a);
  await slow.promise;
  expect(a.close).toHaveBeenCalledWith("detached");
  expect(b.close).not.toHaveBeenCalled();
  channels.sync([{ ...host("b"), status: "offline" }], "p", "v", "zh");
  expect(b.close).toHaveBeenCalledWith("detached");
  expect(channels.stream(1)).toBeUndefined();
  openPanel.mock.calls[1]![1].onMessage("late");
  expect(messages.at(-1)).toMatchObject({ type: "hosts", hosts: [{ id: "b", status: "offline" }] });
});
