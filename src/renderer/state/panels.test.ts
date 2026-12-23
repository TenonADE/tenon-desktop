// 关闭标签时，不论流是否就绪、是否断线，插件都要收到 closed。
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { commandError } from "../lib/mock/mock-daemon";
import { RequestError, type PanelStream, type ProtocolClient } from "../lib/client";
import { connections, type Connection } from "./connections";
import { closeTab, livePanels, usePanels, type PanelTab, type Place } from "./panels";
import { useApp } from "./store";

const place: Place = { key: "local/p", hostId: "local", projectId: "p" };
const tab: PanelTab = { id: "t", pluginId: "term", viewId: "shell", state: { terminalId: "1" } };
const stream = (close = vi.fn<PanelStream["close"]>(async () => {})) => ({ context: {}, credit() {}, send: async () => {}, close }) satisfies PanelStream;
const openPanel = vi.fn<ProtocolClient["openPanel"]>();
const online = (status: "open" | "reconnecting") => useApp.setState(({ hosts }) => ({ hosts: { ...hosts, local: { ...hosts.local, connection: { status } } } }));
const settle = () => new Promise((done) => setTimeout(done));

beforeEach(() => {
  openPanel.mockReset();
  livePanels.clear();
  connections.set("local", { client: { openPanel } } as unknown as Connection);
  usePanels.setState({ places: { [place.key]: { open: true, width: 460, tabs: [tab], active: tab.id } } });
  online("open");
});
afterAll(() => connections.clear());

it("流还没就绪时关闭，就绪后发 closed，不另外打开", async () => {
  const opened = Promise.withResolvers<PanelStream>();
  const live = { opened: opened.promise };
  livePanels.set(tab.id, live);
  closeTab(place, { ...tab, state: undefined });
  expect(live).toMatchObject({ closing: true });
  const panel = stream();
  opened.resolve(panel);
  await settle();
  expect(panel.close).toHaveBeenCalledExactlyOnceWith("closed");
  expect(openPanel).not.toHaveBeenCalled();
});

it("离线时关闭，重连后带着保存的内容补发一次；期间又断线会再补", async () => {
  online("reconnecting");
  openPanel.mockRejectedValue(new Error("断线"));
  closeTab(place, tab);
  await settle();
  expect(openPanel).toHaveBeenCalledTimes(1);
  // 离线期间的其他变化不触发重试。
  useApp.setState(({ hosts }) => ({ hosts: { ...hosts } }));
  await settle();
  expect(openPanel).toHaveBeenCalledTimes(1);
  const lost = stream(vi.fn<PanelStream["close"]>(async () => { throw new Error("断线"); }));
  openPanel.mockResolvedValue(lost);
  online("open");
  await settle();
  const panel = stream();
  openPanel.mockResolvedValue(panel);
  online("open");
  await settle();
  online("open");
  await settle();
  expect(lost.close).toHaveBeenCalledOnce();
  expect(panel.close).toHaveBeenCalledExactlyOnceWith("closed");
  expect(openPanel).toHaveBeenLastCalledWith(expect.objectContaining({ pluginId: "term", viewId: "shell", projectId: "p", state: tab.state }), expect.anything());
});

it("插件不在运行或没有存下内容时不重试", async () => {
  openPanel.mockRejectedValue(new RequestError(commandError("PluginUnavailable", "停用").error));
  closeTab(place, tab);
  closeTab(place, { ...tab, state: undefined });
  await settle();
  online("open");
  await settle();
  expect(openPanel).toHaveBeenCalledTimes(1);
});
