// 反馈表单的草稿和提交。只留在内存里，关掉表单再打开还在。先发文字，再逐个传附件。
import {
  FEEDBACK_MAX_FILE_BYTES, FEEDBACK_MAX_FILES, type FeedbackClient, type FeedbackContext, type FeedbackFileKind, type FeedbackSubmission,
} from "@tenonade/protocol/feedback";
import { create } from "zustand";
import { toastError, toastManager } from "../components/ui/toast";
import { t } from "../i18n";
import { decodeBytes, imageType, prepareImage } from "../lib/attachments";
import { LOCAL_HOST, type FeedbackFailure, type FeedbackResult } from "../../shared/bridge";
import { clientFor } from "./connections";
import { useShell } from "./shell";
import { composerHost, hostRuntime, parsePage, sessionHost, sessionRuntime, useApp, type AppState } from "./store";

/** 留两个位置给桌面端和后台服务的日志。 */
export const MAX_FILES = FEEDBACK_MAX_FILES - 2;

export interface FeedbackAttachment {
  id: string;
  kind: "image" | "video";
  file: File;
  /** 正在转换或压缩，0 到 1。 */
  progress?: number;
  /** 缩略图的地址，处理完才有。 */
  url?: string;
}

export interface LogFile {
  id: string;
  source: "desktop" | "daemon";
  blob: Blob;
}

/** 选中的那台电脑为什么没有日志。 */
export type LogsMissing = "offline" | "old" | "failed";

interface Outgoing {
  id: string;
  kind: FeedbackFileKind;
  name: string;
  blob: Blob;
}

interface FeedbackState {
  open: boolean;
  text: string;
  contact: string;
  files: FeedbackAttachment[];
  /** 刚才没加上的附件和原因。 */
  notice?: string;
  withLogs: boolean;
  logHost: string;
  /** 正在读取时没有值。 */
  logs?: { files: LogFile[]; missing?: LogsMissing };
  client?: FeedbackClient;
  context: FeedbackContext;
  /** total 为 0 表示还在发文字。 */
  sending?: { current: number; total: number; percent: number };
  /** 上次没发成的内容。可能只是没等到回应，内容没变时用同一个 ID 重试。 */
  attempt?: { id: string; body: FeedbackSubmission };
  error?: FeedbackFailure;
  /** 文字已收到，这些附件没传完。 */
  partial?: { id: string; unsent: Outgoing[]; reason: FeedbackFailure };
  done?: boolean;
}

const blank = (): FeedbackState => ({ open: false, text: "", contact: "", files: [], withLogs: true, logHost: LOCAL_HOST, context: {} });

export const useFeedback = create<FeedbackState>(blank);
const { getState: get, setState: set } = useFeedback;

/** 清掉草稿，表单是否打开不变。 */
function reset(change: Partial<FeedbackState> = {}): void {
  for (const { url } of get().files) if (url) URL.revokeObjectURL(url);
  set({ ...blank(), open: get().open, ...change }, true);
}

function pageOf({ page, selectedId }: AppState): string {
  if (page === "settings") return `settings/${useShell.getState().settings}`;
  // 整页的 ID 带电脑公钥，只取插件和视图。
  const plugin = parsePage(page);
  return plugin ? `plugin/${plugin.pluginId}/${plugin.viewId}` : page ?? (selectedId ? "session" : "home");
}

/** 从错误卡打开时带对话，从连接提示打开时带电脑。 */
export interface FeedbackSource {
  sessionId?: string;
  hostId?: string;
  code: string;
}

function contextOf(state: AppState, from?: FeedbackSource): FeedbackContext {
  const sessionId = from ? from.sessionId : state.selectedId;
  const host = (sessionId ? sessionHost(state, sessionId) : state.hosts[from?.hostId ?? ""]) ?? composerHost(state);
  const session = sessionId ? state.sessions[sessionId]?.session : undefined;
  const { runtimeId, remote } = state.draft;
  const runtime = session ? sessionRuntime(state, session) : !from && runtimeId ? hostRuntime(host, runtimeId, remote?.peerId) : undefined;
  const context: FeedbackContext = {
    page: pageOf(state),
    errorCode: from?.code,
    connection: [host.id === LOCAL_HOST ? "local" : host.route, host.relayTier, host.connection.status].filter(Boolean).join(" "),
    daemonVersion: host.daemon?.version,
    harness: runtime?.harness,
  };
  return Object.fromEntries(Object.entries(context).filter(([, value]) => value).map(([key, value]) => [key, value.slice(0, 200)]));
}

export function openFeedback(from?: FeedbackSource): void {
  if (get().done) reset();
  set({ open: true });
  const { text, contact, files, sending, partial, attempt } = get();
  // 上一条还没传完，先看它的结果。
  if (sending || partial) return;
  const fresh = !text && !contact && !files.length;
  if (from || fresh) {
    const state = useApp.getState();
    set({
      context: contextOf(state, from), error: undefined,
      logHost: from?.sessionId ? sessionHost(state, from.sessionId)?.id ?? LOCAL_HOST : LOCAL_HOST,
    });
  } else if (attempt) return; // 日志也属于上次的内容，重新读会换掉附件。
  void window.tenon!.feedbackClient().then((client) => set({ client }));
  loadLogs(get().logHost);
}

// —— 日志 ——

async function remoteLog(hostId: string): Promise<Uint8Array<ArrayBuffer> | LogsMissing> {
  const host = useApp.getState().hosts[hostId];
  if (host?.connection.status !== "open") return "offline";
  if (!host.features.logExport) return "old";
  try {
    return decodeBytes((await clientFor(hostId).request({ type: "ReadLogs" }, undefined, AbortSignal.timeout(20_000))).data);
  } catch {
    return "failed";
  }
}

let loading: Promise<void> | undefined;

/** 桌面端的日志总是读，后台服务的读 hostId 那台。 */
export function loadLogs(hostId: string): void {
  set({ logHost: hostId, logs: undefined });
  const local = hostId === LOCAL_HOST;
  const task = Promise.all([
    window.tenon!.feedbackLogs(local).catch(() => undefined),
    local ? undefined : remoteLog(hostId),
  ]).then(([own, remote]) => {
    if (loading !== task) return;
    const missing = typeof remote === "string" ? remote : own ? undefined : "failed";
    const daemon = typeof remote === "string" ? undefined : remote ?? own?.daemon;
    const files = Object.entries({ desktop: own?.desktop, daemon }).flatMap(([source, data]) =>
      data ? [{ id: crypto.randomUUID(), source: source as LogFile["source"], blob: new Blob([data as Uint8Array<ArrayBuffer>]) }] : []);
    set({ logs: { files, missing } });
  });
  loading = task;
}

const PREVIEW = 64 * 1024;
const unpack = (blob: Blob) => new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).blob();

/** 只取最后一段，日志很大时界面也不会卡住。 */
export async function logTail({ blob }: LogFile): Promise<string> {
  const all = await unpack(blob);
  const text = await all.slice(-PREVIEW).text();
  return all.size > PREVIEW ? text.slice(text.indexOf("\n") + 1) : text;
}

/** 合成一个能直接打开的文本文件。 */
export const logText = async (files: LogFile[]): Promise<Blob> =>
  new Blob((await Promise.all(files.map(async ({ source, blob }) => [`===== ${source} =====\n`, await unpack(blob)]))).flat(), { type: "text/plain" });

// —— 附件 ——

/** 和服务端认的文件头一致。HEIC、AVIF 图片也用 ftyp，要排除。 */
function isVideo(head: Uint8Array): boolean {
  const text = String.fromCharCode(...head);
  return (text.startsWith("\x1a\x45\xdf\xa3") && text.includes("webm"))
    || (text.slice(4, 8) === "ftyp" && !/^(hei|hev|mif|msf|avi)/.test(text.slice(8)));
}

const updateFile = (id: string, change: Partial<FeedbackAttachment>) =>
  set(({ files }) => ({ files: files.map((item) => item.id === id ? { ...item, ...change } : item) }));

/** 转成能直接上传的文件。不能用时抛出给用户看的原因。 */
async function convert(id: string, file: File): Promise<Pick<FeedbackAttachment, "kind" | "file">> {
  const { name } = file;
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  } catch {
    throw new Error(t("feedback.unreadable", { name }));
  }
  if (!isVideo(head)) {
    const image = await prepareImage(file, head);
    const type = image === file ? imageType(head) : image.type;
    if (!type || type === "image/gif" || image.size > FEEDBACK_MAX_FILE_BYTES.image) throw new Error(t("feedback.unsupported", { name }));
    return { kind: "image", file: image };
  }
  const limit = FEEDBACK_MAX_FILE_BYTES.video;
  if (file.size <= limit) return { kind: "video", file };
  const size = `${limit / 1024 ** 2} MB`;
  if (window.tenon!.platform !== "darwin") throw new Error(t("feedback.tooLong", { name, size }));
  updateFile(id, { kind: "video" });
  const result = await window.tenon!.compressVideo(id, file, (percent) => updateFile(id, { progress: percent / 100 }));
  if (typeof result === "string") throw new Error(t(result === "large" ? "feedback.stillLong" : "feedback.compressFailed", { name, size }));
  return { kind: "video", file: new File([result as Uint8Array<ArrayBuffer>], name.replace(/\.[^.]+$/, "") + ".m4v", { type: "video/mp4" }) };
}

export function addFiles(list: File[]): void {
  const room = MAX_FILES - get().files.length;
  set({ notice: list.length > room ? t("feedback.tooMany", { count: MAX_FILES }) : undefined });
  for (const file of list.slice(0, room)) {
    const id = crypto.randomUUID();
    set(({ files }) => ({ files: [...files, { id, kind: "image", file, progress: 0 }] }));
    // 处理期间可能已经移除。
    const kept = () => get().files.some((item) => item.id === id);
    void convert(id, file).then((ready) => {
      if (kept()) updateFile(id, { ...ready, progress: undefined, url: URL.createObjectURL(ready.file) });
    }, (error: Error) => {
      if (!kept()) return;
      removeFile(id);
      set({ notice: error.message });
    });
  }
}

export function removeFile(id: string): void {
  const file = get().files.find((item) => item.id === id);
  if (file?.kind === "video" && file.progress !== undefined) void window.tenon!.cancelCompress(id);
  if (file?.url) URL.revokeObjectURL(file.url);
  set(({ files }) => ({ files: files.filter((item) => item.id !== id), notice: undefined }));
}

// —— 提交 ——

const broken = (): FeedbackResult => ({ ok: false, reason: "failed" });

/** 除了去掉附件没有别的改动，仍是同一条。 */
function sameSubmission(before: FeedbackSubmission, body: FeedbackSubmission): boolean {
  const rest = (item: FeedbackSubmission) => JSON.stringify({ ...item, files: undefined });
  return rest(before) === rest(body) && body.files!.every(({ id }) => before.files!.some((file) => file.id === id));
}

/** 表单关着时用提示告诉用户结果。 */
function report(title: string, failed: boolean): void {
  if (get().open) return;
  if (failed) toastError(title);
  else toastManager.add({ title });
}

export async function submitFeedback(textOnly = false): Promise<void> {
  if (get().sending) return;
  set({ sending: { current: 0, total: 0, percent: 0 }, error: undefined, notice: undefined });
  const withLogs = get().withLogs && !textOnly;
  if (withLogs) await loading;
  const client = await window.tenon!.feedbackClient();
  const compose = () => {
    const { text, contact, context, files, logs } = get();
    const outgoing: Outgoing[] = textOnly ? [] : [
      ...files.map(({ id, kind, file }) => ({ id, kind, name: file.name, blob: file })),
      ...(withLogs ? logs?.files ?? [] : []).map(({ id, source, blob }) => ({ id, kind: "log" as const, name: `${source}.jsonl.gz`, blob })),
    ];
    const body: FeedbackSubmission = {
      text: text.trim(), contact: contact.trim() || undefined, client, context,
      files: outgoing.map(({ id, kind, name, blob }) => ({ id, kind, name, size: blob.size })),
    };
    return { outgoing, body };
  };
  const { attempt } = get();
  let { outgoing, body } = compose();
  let current = attempt;
  if (!current || !sameSubmission(current.body, body)) {
    // 上一条可能已经收到，它的附件 ID 不能再用。
    if (current) {
      const renew = <T extends { id: string }>(item: T): T => ({ ...item, id: crypto.randomUUID() });
      set(({ files, logs }) => ({ files: files.map(renew), logs: logs && { ...logs, files: logs.files.map(renew) } }));
      ({ outgoing, body } = compose());
    }
    current = { id: crypto.randomUUID(), body };
  }
  set({ attempt: current });
  const result = await window.tenon!.sendFeedback(current.id, body).catch(broken);
  if (!result.ok) {
    set({ sending: undefined, error: result.reason });
    return report(t(`feedback.error.${result.reason}`), true);
  }
  await upload(current.id, outgoing);
}

/** 只重传没传完的附件。 */
export async function retryFiles(): Promise<void> {
  const { partial, sending } = get();
  if (partial && !sending) await upload(partial.id, partial.unsent);
}

async function upload(id: string, files: Outgoing[]): Promise<void> {
  const unsent: Outgoing[] = [];
  let reason: FeedbackFailure = "failed";
  for (const [index, file] of files.entries()) {
    const show = (percent: number) => set({ sending: { current: index + 1, total: files.length, percent } });
    show(0);
    const result = await file.blob.arrayBuffer()
      .then((data) => window.tenon!.sendFeedbackFile(id, file.id, new Uint8Array(data), show)).catch(broken);
    if (result.ok) continue;
    ({ reason } = result);
    // 网络断了，后面的也传不上去。
    unsent.push(...(reason === "network" ? files.slice(index) : [file]));
    if (reason === "network") break;
  }
  if (unsent.length) {
    set({ sending: undefined, partial: { id, unsent, reason } });
    report(t("feedback.partial", { count: unsent.length }), true);
  } else {
    reset({ done: true });
    report(t("feedback.done"), false);
  }
}

/** 文字已收到，剩下的附件不传了。 */
export const skipFiles = () => reset({ done: true });
