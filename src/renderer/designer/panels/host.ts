// 模拟 daemon 的插件面板部分：交出插件真正的网页，把消息转给各面板的假进程，按额度发回。
import type { Command, CommandResult, JsonValue, PluginContext, PluginInfo, PluginManifest, Project, Session, SessionEvent } from "@tenonade/protocol";
import filesManifest from "../../../../../plugins/files/tenon-plugin.json";
import gitManifest from "../../../../../plugins/git/tenon-plugin.json";
import requestsManifest from "../../../../../plugins/requests/tenon-plugin.json";
import terminalManifest from "../../../../../plugins/terminal/tenon-plugin.json";
import usageManifest from "../../../../../plugins/usage/tenon-plugin.json";
import { CHUNK, encodeBytes } from "../../lib/attachments";
import { commandError, type MockDaemon } from "../../lib/mock/mock-daemon";
import { useDemo } from "../demo";
import { openFiles } from "./files";
import { absolute, relativeTo, type Folder } from "./folder";
import { openGit } from "./git";
import { buildFolder } from "./projects";
import { openRequests } from "./requests";
import { openTerminal } from "./terminal";
import { openUsage } from "./usage";

export interface ProcessContext {
  daemon: MockDaemon;
  context: PluginContext;
  /** 对话或项目所在的文件夹，Agent 在别的电脑上运行时没有。 */
  folder?: Folder;
  state?: JsonValue;
}
/** 发给网页，网页收下后完成。连接断开后不再完成。 */
export type Push = (payload: object) => Promise<void>;
export interface PanelProcess {
  receive(payload: JsonValue): void;
  close?(reason: "closed" | "detached"): void;
}
export type OpenProcess = (context: ProcessContext, push: Push) => PanelProcess;

const PLUGINS: Record<string, { manifest: PluginManifest; open: OpenProcess }> = {
  files: { manifest: filesManifest as PluginManifest, open: openFiles },
  git: { manifest: gitManifest as PluginManifest, open: openGit },
  terminal: { manifest: terminalManifest as PluginManifest, open: openTerminal },
  requests: { manifest: requestsManifest as PluginManifest, open: openRequests },
  usage: { manifest: usageManifest as PluginManifest, open: openUsage },
};

const SLOW_MS = 2500;

// —— 文件夹 ——

const folders = new WeakMap<MockDaemon, Map<string, Folder>>();

/** 第一次用到时才建。Git 里切换分支后，项目上显示的分支跟着变。 */
export function folderOf(daemon: MockDaemon, path: string): Folder {
  const known = folders.get(daemon) ?? new Map<string, Folder>();
  folders.set(daemon, known);
  const at = absolute(path);
  let folder = known.get(at);
  if (!folder) {
    known.set(at, folder = buildFolder(at));
    const [repo] = folder.repos;
    folder.watch(() => {
      const project = daemon.projects.find((item) => absolute(item.path) === at);
      if (!project?.repository || !repo || project.repository.branch === (repo.branch ?? undefined)) return;
      daemon.projects[daemon.projects.indexOf(project)] = { ...project, repository: { ...project.repository, branch: repo.branch ?? undefined } } as Project;
      daemon["listChanged"]("projects");
    });
  }
  return folder;
}

function ownerOf(daemon: MockDaemon, sessionId: string): Session {
  const found = daemon.sessions.get(sessionId)?.session;
  if (!found) throw commandError("NotFound", "Unknown session");
  return found.parentSessionId ? ownerOf(daemon, found.parentSessionId) : found;
}

function contextOf(daemon: MockDaemon, local: boolean, { sessionId, projectId, locale }: { sessionId?: string; projectId?: string; locale?: "zh" | "en" }): PluginContext {
  const session = sessionId ? ownerOf(daemon, sessionId) : undefined;
  const id = session?.projectId ?? projectId;
  const root = daemon.projects.find((project) => project.id === id)?.path;
  const cwd = session?.remote ? undefined : session?.workspace?.path ?? root;
  return {
    ...(sessionId && { sessionId }), ...(id && { projectId: id }), ...(root && { projectRoot: absolute(root) }), ...(cwd && { cwd: absolute(cwd) }),
    ...(locale && { locale }), computer: { name: daemon["device"]!.name, local },
  };
}

/** 对话里现做的改动也写进文件夹，文件和 Git 面板马上能看到。 */
export function applyEdits(daemon: MockDaemon, sessionId: string, event: SessionEvent): void {
  if (event.type !== "ItemUpdated") return;
  const { item } = event;
  const diffs = item.type === "approval" && item.status === "answered" && item.decision?.startsWith("allow") ? item.diffs ?? []
    : item.type === "tool" && item.status === "completed" ? item.content.filter((content) => content.type === "diff") : [];
  const { cwd } = diffs.length ? contextOf(daemon, true, { sessionId }) : {};
  if (!cwd) return;
  const folder = folderOf(daemon, cwd);
  for (const { path, hunks } of diffs) {
    const at = relativeTo(cwd, path);
    if (at === undefined) continue;
    const before = folder.work.get(at);
    for (const { oldText, newText } of hunks) {
      if (before === undefined && !oldText) folder.work.set(at, newText);
      else if (typeof before === "string" && oldText && before.includes(oldText)) folder.work.set(at, before.replace(oldText, () => newText));
    }
  }
  folder.changed();
}

// —— 面板 ——

type Connection = Parameters<MockDaemon["handle"]>[0];
interface Stream {
  daemon: MockDaemon;
  connection: Connection;
  pluginId: string;
  credit: number;
  queue: { payload: JsonValue; sent(): void }[];
  process: PanelProcess;
}

const streams = new Map<string, Stream>();

function pump(streamId: string, stream: Stream): void {
  while (stream.credit > 0 && stream.queue.length) {
    const { payload, sent } = stream.queue.shift()!;
    stream.credit--;
    stream.daemon["deliver"](stream.connection, { type: "PluginPanelData", streamId, payload });
    sent();
  }
}

function drop(streamId: string, reason: "closed" | "detached"): boolean {
  const stream = streams.get(streamId);
  streams.delete(streamId);
  stream?.process.close?.(reason);
  return !!stream;
}

/** 停用或移除插件时，开着的面板一起结束。 */
export function stopPanels(daemon: MockDaemon, pluginId: string, why = "Plugin stopped"): void {
  for (const [streamId, stream] of streams) {
    if (stream.daemon !== daemon || stream.pluginId !== pluginId) continue;
    drop(streamId, "detached");
    daemon["deliver"](stream.connection, { type: "StreamEnd", streamId, reason: why });
  }
}

const assets = new Map<string, Promise<Uint8Array>>();

async function readAsset({ pluginId, path, offset = 0 }: Extract<Command, { type: "GetPluginAsset" }>): Promise<CommandResult> {
  if (!PLUGINS[pluginId] || !path.startsWith("ui/")) throw commandError("Forbidden", "Path outside plugin interface");
  const url = `./plugins/${pluginId}/${path}`;
  const loading = assets.get(url) ?? fetch(url).then(async (response) => {
    if (!response.ok) throw commandError("NotFound", "Unknown plugin asset");
    return new Uint8Array(await response.arrayBuffer());
  });
  assets.set(url, loading);
  const bytes = await loading;
  return { type: "PluginAsset", path, offset, size: bytes.length, data: encodeBytes(bytes.subarray(offset, offset + CHUNK)) };
}

function open(daemon: MockDaemon, local: boolean, connection: Connection, command: Extract<Command, { type: "OpenPluginPanel" }>): CommandResult {
  const { pluginId, viewId, state } = command;
  const { manifest, enabled } = daemon.plugin(pluginId);
  if (!enabled) throw commandError("PluginUnavailable", "Plugin is not running");
  const context = contextOf(daemon, local, command);
  const requires = manifest.contributes.panels?.find((panel) => panel.id === viewId)?.requires;
  if (requires === "project" && !context.cwd) throw commandError("InvalidArguments", "This view requires a project on this computer");
  // 旧连接断开时不会来关面板。
  for (const [id, stream] of streams) if (!stream.connection.open) drop(id, "detached");
  const streamId = crypto.randomUUID();
  const queue: Stream["queue"] = [];
  const process = PLUGINS[pluginId]!.open({ daemon, context, state, folder: context.cwd ? folderOf(daemon, context.cwd) : undefined }, (payload) => new Promise((sent) => {
    queue.push({ payload: payload as JsonValue, sent });
    const stream = streams.get(streamId);
    if (stream) pump(streamId, stream);
  }));
  streams.set(streamId, { daemon, connection, pluginId, credit: 0, queue, process });
  return { type: "PluginPanelOpened", streamId, context };
}

/** 面板的命令不算改数据，各面板自己按“操作失败”处理。 */
export const isPanelCommand = (type: Command["type"]) => /^(GetPluginAsset|OpenPluginPanel|PluginPanelMessage|ClosePluginPanel)$/.test(type);

/** 处理和面板有关的命令，其余返回 undefined。 */
export function handlePanel(daemon: MockDaemon, local: boolean, connection: Connection, command: Command): CommandResult | Promise<CommandResult> | undefined {
  switch (command.type) {
    case "GetPluginAsset": return readAsset(command);
    case "OpenPluginPanel": return open(daemon, local, connection, command);
    case "PluginPanelMessage": {
      const stream = streams.get(command.streamId);
      if (!stream) throw commandError("StreamNotFound", "Unknown stream");
      // 终端逐字回显，慢下来没法用。
      if (useDemo.getState().slow && stream.pluginId !== "terminal") setTimeout(() => stream.process.receive(command.payload), SLOW_MS);
      else stream.process.receive(command.payload);
      return { type: "Ok" };
    }
    case "ClosePluginPanel":
      if (!drop(command.streamId, "closed")) throw commandError("StreamNotFound", "Unknown stream");
      return { type: "Ok" };
    case "Unsubscribe": return drop(command.streamId, "detached") ? { type: "Ok" } : undefined;
    case "SetPluginEnabled": if (!command.enabled) stopPanels(daemon, command.pluginId); return;
    case "RemovePlugin": stopPanels(daemon, command.pluginId); return;
    case "SearchFiles": {
      const { cwd } = contextOf(daemon, local, command);
      if (!cwd) return;
      const folder = folderOf(daemon, cwd);
      const query = command.query.toLowerCase();
      return { type: "FileMatches", paths: [...folder.work.keys()].filter((path) => !folder.isIgnored(path) && path.toLowerCase().includes(query)).slice(0, command.limit) };
    }
  }
}

export function addCredit(streamId: string, credit: number): void {
  const stream = streams.get(streamId);
  if (!stream) return;
  stream.credit += credit;
  pump(streamId, stream);
}

/** 装上五个内置插件，换掉原来的用量假页面。studio 的插件是旧版本，用量页显示“插件版本过旧”。 */
export function installPlugins(daemon: MockDaemon): void {
  for (const { manifest } of Object.values(PLUGINS)) {
    if (manifest.id === "usage" && daemon["device"]!.name === "studio") continue;
    const plugin: PluginInfo = { type: "PluginInfo", manifest, enabled: true, status: "running", builtin: true };
    daemon.setPlugin(manifest.id, plugin);
  }
}
