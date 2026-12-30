// 关闭标签时，不论流是否就绪、是否断线，插件都要收到 closed。
import type { PluginInfo, Project, Session } from "@tenonade/protocol";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { commandError } from "../lib/mock/mock-daemon";
import { RequestError, type PanelStream, type ProtocolClient } from "../lib/client";
import { connections, type Connection } from "./connections";
import { canOpenRequests, closeTab, livePanels, missing, openArtifactSource, openRequests, openTarget, panelContext, placeStateOf, replyFileTarget, switchProject, updatePlace, updateTab, usePanels, type PanelTab, type Place } from "./panels";
import { linkedFile } from "../lib/file-refs";
import { emptySlice } from "./session-reducer";
import { updateHost, useApp } from "./store";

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

it("回复的 HTML 和 HTM 可独立运行，行号、普通文件和旧电脑走文件面板", () => {
  const before = useApp.getState();
  const features = { ...before.hosts.local!.features, artifactFiles: true };
  useApp.setState({ selectedId: "s", sessions: { s: emptySlice("s") } });
  updateHost("local", { plugins: [], features });
  const target = (href: string) => replyFileTarget(useApp.getState(), "s", { type: "file", ...linkedFile(href, "/work")! });
  expect(target("foo.html:12")).toEqual({ type: "file", path: "foo.html", line: 12 });
  expect(target("foo.HTM#L2").type).toBe("file");
  expect(target("foo.md").type).toBe("file");
  expect(target("/work/docs/foo.HTM")).toEqual({ type: "artifactFile", path: "docs/foo.HTM" });
  expect(openTarget(target("foo.html"))).toBe(true);
  const current = () => usePanels.getState().places.s!;
  const run = current().tabs[0]!;
  expect(current()).toMatchObject({ open: true, active: run.id, tabs: [{ title: "foo.html", entryPath: "foo.html" }] });
  expect(openTarget({ type: "artifactFile", path: "foo.html" })).toBe(true);
  expect(openTarget({ type: "artifactFile", path: "../foo.html" })).toBe(false);
  expect(openTarget({ type: "artifactFile", path: "foo.js" })).toBe(false);
  expect(openTarget({ type: "artifactFile", path: "foo.html" }, "other")).toBe(false);
  expect(current().tabs).toHaveLength(1);
  closeTab({ key: "s", sessionId: "s", hostId: "local" }, run);
  expect(current().open).toBe(false);
  expect(openPanel).not.toHaveBeenCalled();
  updateHost("local", { features: { ...features, artifactFiles: false } });
  expect(target("foo.html").type).toBe("file");
  updateHost("local", { relayTier: "ordinary" });
  expect(target("foo.html").type).toBe("artifactFile");
  useApp.setState(before, true);
});

it("关闭右侧最后一页时收起，保留其他标签和切换项目时的打开状态", () => {
  const second = { ...tab, id: "other", state: undefined };
  const current = () => usePanels.getState().places[place.key]!;
  updatePlace(place.key, () => ({ tabs: [tab, second] }));
  closeTab(place, { ...tab, state: undefined });
  expect(current()).toMatchObject({ open: true, active: second.id, tabs: [second] });
  switchProject(place, second, "another");
  expect(current()).toMatchObject({ open: true, tabs: [{ projectId: "another" }] });
  closeTab(place, current().tabs[0]!);
  expect(current()).toMatchObject({ open: false, tabs: [], active: undefined });
});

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

it("总管里按项目工作的面板打开负责的项目：文件在哪个项目就用哪个，可以换，关闭时带同一个项目", async () => {
  const before = useApp.getState();
  const files: PluginInfo = {
    type: "PluginInfo", enabled: true, status: "running",
    manifest: { id: "files", name: "Files", version: "1.0.0", api: 1, entry: "main.mjs", contributes: {
      panels: [{ id: "files", title: "文件", icon: "folder", kind: "web", entry: "index.html", requires: "project" }],
      openers: [{ panel: "files", accepts: ["file"] }],
    } },
  };
  const boss: PluginInfo = { ...files, manifest: { ...files.manifest, id: "boss", contributes: { coordinator: true } } };
  const project = (id: string): Project => ({ type: "Project", id, deviceId: "d", name: id, path: "/code/" + id });
  const session: Session = {
    type: "Session", id: "main", projectId: "own", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {},
    plugins: [{ pluginId: "boss", projectIds: ["a", "b"] }],
  };
  updateHost("local", { plugins: [files, boss], projects: [{ ...project("own"), kind: "scratch" }, project("a"), project("b")] });
  useApp.setState({ selectedId: "main", sessions: { main: { ...emptySlice("main"), session } } });
  const at: Place = { key: "main", hostId: "local", sessionId: "main", projectId: "a", agent: true };
  const tabs = () => usePanels.getState().places.main!.tabs;
  const contexts = () => tabs().map((item) => panelContext(at, item));

  openTarget({ type: "file", path: "/code/b/x.ts" }, "local");
  openTarget({ type: "file", path: "/code/a/x.ts" }, "local");
  openTarget({ type: "file", path: "/code/a/y.ts" }, "local");
  // 总管自己文件夹里的记录仍按会话打开。
  openTarget({ type: "file", path: "/agents/main/spec.md" }, "local");
  expect(contexts()).toEqual([{ projectId: "b" }, { projectId: "a" }, { sessionId: "main" }]);

  // 文件面板传来的相对路径按所选项目运行，查看源码时回到同一个文件标签。
  expect(openTarget({ type: "artifactFile", projectId: "unknown", path: "index.html" })).toBe(false);
  expect(openTarget({ type: "artifactFile", projectId: "b", path: "index.html" })).toBe(true);
  const html = tabs().at(-1)!;
  expect(html).toMatchObject({ projectId: "b", entryPath: "index.html" });
  if (html.entryPath === undefined) throw new Error("Expected an HTML tab");
  expect(openArtifactSource(html)).toBe(true);
  expect(usePanels.getState().places.main!.active).toBe(tabs()[0]!.id);
  expect(usePanels.getState().targets[tabs()[0]!.id]?.at(-1)).toEqual({ type: "file", path: "index.html", line: 1 });
  closeTab(at, html);

  openPanel.mockResolvedValue(stream());
  updateTab("main", tabs()[0]!.id, { state: 1 });
  switchProject(at, tabs()[0]!, "a");
  expect(contexts()).toEqual([{ projectId: "a" }, { projectId: "a" }, { sessionId: "main" }]);
  expect(usePanels.getState().places.main!.active).toBe(tabs()[0]!.id);
  await settle();
  expect(openPanel).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: "b", state: 1 }), expect.anything());
  expect(openPanel.mock.lastCall![0]).not.toHaveProperty("sessionId");

  const option = { plugin: files, panel: files.manifest.contributes.panels![0]! };
  expect(missing(option, { ...at, projectId: undefined }, session)).toBeUndefined();
  expect(missing(option, { ...at, sessionId: undefined, projectId: undefined }, undefined)).toBe("project");
  useApp.setState(before, true);
});

it("Domo 默认打开它的任务面板，停用插件也留着，关掉后记住；普通对话默认关着", () => {
  const before = useApp.getState();
  const boss: PluginInfo = {
    type: "PluginInfo", enabled: true, status: "running",
    manifest: { id: "boss", name: "Domo", version: "1.0.0", api: 1, entry: "main.mjs", contributes: {
      coordinator: true, panels: [{ id: "board", title: "任务面板", icon: "list", kind: "native", requires: "session" }],
    } },
  };
  const session = (id: string, extra: Partial<Session> = {}): Session =>
    ({ type: "Session", id, projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {}, ...extra });
  updateHost("local", { plugins: [boss], features: { ...before.hosts.local!.features, pluginPanels: true } });
  useApp.setState({ sessions: {
    domo: { ...emptySlice("domo"), session: session("domo", { plugins: [{ pluginId: "boss" }] }) }, plain: { ...emptySlice("plain"), session: session("plain") },
  } });
  const state = (key: string) => placeStateOf(useApp.getState(), usePanels.getState().places, key);
  expect(state("domo")).toMatchObject({ open: true, tabs: [{ pluginId: "boss", viewId: "board" }] });
  expect(state("plain").open).toBe(false);
  updateHost("local", { plugins: [{ ...boss, enabled: false }] });
  expect(state("domo").open).toBe(true);
  updatePlace("domo", () => ({ open: false }));
  expect(state("domo")).toMatchObject({ open: false, tabs: [{ viewId: "board" }] });
  useApp.setState(before, true);
});

it("请求面板只打开当前任务，直接定位到用量记录，不接收通用链接", () => {
  const before = useApp.getState();
  const plugin: PluginInfo = {
    type: "PluginInfo", builtin: true, enabled: true, status: "idle",
    manifest: { id: "requests", name: "Requests", version: "1", api: 1, entry: "main.mjs", activation: "onDemand", contributes: {
      panels: [{ id: "requests", title: "请求", icon: "activity", kind: "web", entry: "index.html", requires: "session" }],
    } },
  };
  const record = { sessionId: "topic", runtimeId: "r", runId: "run", request: { at: 1234, inputTokens: 9 } };
  const target = { type: "request", sessionId: "topic", runId: "run", at: 1234 } as const;
  const features = { ...before.hosts.local!.features, pluginPanels: true };
  useApp.setState({ selectedId: "topic", sessions: { topic: emptySlice("topic"), side: emptySlice("side") } });
  updateHost("local", { plugins: [plugin], features });
  const available = () => canOpenRequests(useApp.getState(), "topic");
  expect(available()).toBe(true);
  expect(canOpenRequests(useApp.getState(), "side")).toBe(false);
  expect(openRequests({ ...record, sessionId: "side" })).toBe(false);
  expect(openTarget(target)).toBe(false);
  expect(usePanels.getState().places.topic).toBeUndefined();

  expect(openRequests("topic")).toBe(true);
  const current = usePanels.getState().places.topic!;
  expect(current).toMatchObject({ open: true, tabs: [{ pluginId: "requests", viewId: "requests" }] });
  const targets = () => usePanels.getState().targets[current.active!];
  expect(targets()).toBeUndefined();
  expect(openRequests(record)).toBe(true);
  expect(targets()).toEqual([target]);

  online("reconnecting");
  expect(available()).toBe(false);
  online("open");
  updateHost("local", { features: { ...features, pluginPanels: false } });
  expect(available()).toBe(false);
  updateHost("local", { features, plugins: [{ ...plugin, manifest: { ...plugin.manifest, contributes: {} } }] });
  expect(available()).toBe(false);
  updateHost("local", { plugins: [{ ...plugin, builtin: false }] });
  expect(available()).toBe(false);
  updateHost("local", { plugins: [{ ...plugin, enabled: false }] });
  expect(available()).toBe(false);
  expect(openRequests(record)).toBe(false);
  expect(targets()).toEqual([target]);
  useApp.setState(before, true);
});
