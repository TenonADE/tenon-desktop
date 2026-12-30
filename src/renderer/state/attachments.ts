import type { Attachment } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { toastError, toastManager } from "../components/ui/toast";
import { joinList, t } from "../i18n";
import { CHUNK, MAX_ATTACHMENTS, MAX_FILE, decodeBytes, encodeBytes, prepareImage } from "../lib/attachments";
import { RequestError } from "../lib/client";
import { clientFor } from "./connections";
import { flushInputs, inputHost, setInput } from "./outbox";
import { uploads, useApp, type AppState, type Upload } from "./store";

export type InputAttachment = Attachment;
/** 消息图片只送到查看器，不进待发送附件和上传队列。 */
export type PreviewImage = Attachment & { source?: Blob };

export function useUpload(id: string): Upload["status"] | undefined {
  return uploads((state) => state[id]?.status);
}

export const canAttach = (state: AppState, key: string) => !!inputHost(state, key)?.features.attachments;

export function attachmentError(error: unknown): string {
  if (error instanceof RequestError && error.error.type === "CommandError" && error.error.code === "AttachmentNotFound") {
    return t("file.missing");
  }
  return error instanceof Error ? error.message : String(error);
}

function forgetUpload(id: string): void {
  const { [id]: _, ...rest } = uploads.getState();
  uploads.setState(rest, true);
}

function updateFile(hostId: string, key: string, id: string, file?: Attachment): void {
  const input = useApp.getState().hosts[hostId]?.inputs[key];
  if (!input?.attachments?.some((a) => a.id === id)) return;
  const attachments = file ? input.attachments.map((a) => a.id === id ? file : a) : input.attachments.filter((a) => a.id !== id);
  setInput(key, { ...input, attachments }, hostId);
  flushInputs();
}

/** 仅上传当前文件，重连或手动重试时从首段重新询问已收字节数。 */
async function upload(id: string, job: Upload): Promise<void> {
  const { hostId, key, file } = job;
  uploads.setState({ [id]: job });
  try {
    const client = clientFor(hostId);
    let offset = 0;
    while (offset < file.size) {
      const bytes = await file.slice(offset, offset + CHUNK).arrayBuffer();
      if (!uploads.getState()[id]) return;
      const { received, attachment } = await client.request({
        type: "UploadAttachment", attachmentId: id, name: file.name, size: file.size, offset,
        data: encodeBytes(new Uint8Array(bytes)),
      });
      if (!uploads.getState()[id]) return;
      if (received <= offset || received > file.size ||
          (received === file.size && (attachment?.id !== id || attachment.size !== file.size))) {
        throw new Error(t("file.invalidData"));
      }
      if (received === file.size) {
        cacheFile(hostId, id, file.size, Promise.resolve(file));
        forgetUpload(id);
        updateFile(hostId, key, id, attachment);
        return;
      }
      offset = received;
      uploads.setState({ [id]: { ...job, status: { progress: offset / file.size } } });
    }
  } catch (error) {
    const current = uploads.getState()[id];
    if (!current) return;
    const host = useApp.getState().hosts[hostId];
    const status = host?.connection.status;
    if (status === "reconnecting" || status === "connecting" || host?.relayTier === "ordinary") {
      uploads.setState({ [id]: { ...current, waiting: true } });
    } else {
      uploads.setState({ [id]: { ...current, status: { ...current.status, error: attachmentError(error) } } });
    }
  }
}

function meta(id: string, file: File): Attachment {
  return { id, name: file.name, mimeType: file.type || "application/octet-stream", size: file.size };
}

/** 同一个输入框里排在前面、要发送的内容逐字节相同的附件。名字不同也算，读不到的当作不同，比对期间被移除的不算。 */
async function findTwin(id: string, { hostId, key, file }: Upload): Promise<Attachment | undefined> {
  const attached = () => useApp.getState().hosts[hostId]?.inputs[key]?.attachments ?? [];
  const list = attached();
  const before = list.slice(0, list.findIndex((a) => a.id === id)).filter((a) => a.size === file.size);
  if (!before.length) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  for (const other of before) {
    const blob = await attachmentBlob(hostId, other).catch(() => undefined);
    const equal = blob && new Uint8Array(await blob.arrayBuffer()).every((byte, at) => byte === bytes[at]);
    if (equal && attached().some((a) => a.id === other.id)) return other;
  }
}

/** 内容和前面的附件重复时不再添加，返回那个附件。 */
async function prepare(id: string, job: Upload): Promise<Attachment | undefined> {
  const { file, key, hostId } = job;
  let head: ArrayBuffer;
  try {
    // 系统拖入的目录可能带有非零大小，但不能按文件读取。
    head = await file.slice(0, 12).arrayBuffer();
  } catch {
    if (!uploads.getState()[id]) return;
    forgetUpload(id);
    updateFile(hostId, key, id);
    toastError(file.name, t("file.unreadable"));
    return;
  }
  try {
    const prepared = await prepareImage(file, new Uint8Array(head));
    if (!uploads.getState()[id]) return;
    const next = { ...job, file: prepared };
    const twin = await findTwin(id, next);
    if (!uploads.getState()[id]) return;
    if (twin) {
      forgetUpload(id);
      updateFile(hostId, key, id);
      retryAttachment(key, twin.id);
      return twin;
    }
    if (prepared !== file) updateFile(hostId, key, id, meta(id, prepared));
    void upload(id, next);
  } catch {
    if (uploads.getState()[id]) uploads.setState({ [id]: { ...job, status: { progress: 0, error: t("file.convert") } } });
  }
}

/** 返回是否加上了至少一个，没加上的已提示原因。 */
export function attachFiles(key: string, files: File[]): boolean {
  const state = useApp.getState();
  const host = inputHost(state, key);
  if (!host) return false;
  const supported = canAttach(state, key);
  const input = host.inputs[key] ?? { text: "", mentions: [] };
  const attachments = [...(input.attachments ?? [])];
  const jobs: Record<string, Upload> = {};
  for (const file of files) {
    const reason = !supported ? t(host.relayTier === "ordinary" ? "attach.ordinary" : "client.upgrade")
      : !file.size || !file.name ? t("file.empty")
      : file.size > MAX_FILE ? t("file.large")
      : attachments.length >= MAX_ATTACHMENTS ? t("file.count") : undefined;
    if (reason) {
      toastError(file.name, reason);
      continue;
    }
    const id = crypto.randomUUID();
    attachments.push(meta(id, file));
    jobs[id] = { hostId: host.id, key, file, status: { progress: 0 } };
  }
  if (attachments.length === (input.attachments?.length ?? 0)) return false;
  uploads.setState(jobs);
  setInput(key, { ...input, attachments }, host.id);
  prepareAll(jobs);
  return true;
}

/** 把一段长文字加成 .txt 附件，返回是否加上。 */
export function attachText(key: string, text: string): boolean {
  const names = inputHost(useApp.getState(), key)?.inputs[key]?.attachments?.map(({ name }) => name) ?? [];
  let name = t("long.file", { number: "" });
  for (let n = 2; names.includes(name); n++) name = t("long.file", { number: ` ${n}` });
  return attachFiles(key, [new File([text], name, { type: "text/plain" })]);
}

/** 把输入框里的文字转成附件。引用靠正文里的 @ 保留，留在输入框里。 */
export function attachInput(key: string): void {
  const input = inputHost(useApp.getState(), key)?.inputs[key];
  if (!input || !attachText(key, input.text)) return;
  let text = "";
  const mentions = input.mentions.map(mention => {
    if (mention.card) return mention;
    const start = text.length;
    text += `@${mention.title} `;
    return { ...mention, start };
  });
  setInput(key, { text, mentions });
}

let preparing = Promise.resolve();

/** 逐个处理，避免同时持有多张大图的位图，连着粘贴两次也能认出重复。处理好的文件直接开始上传。 */
function prepareAll(jobs: Record<string, Upload>): void {
  preparing = preparing.then(async () => {
    const repeated: string[] = [];
    for (const [id, job] of Object.entries(jobs)) {
      const twin = uploads.getState()[id] && await prepare(id, job);
      if (twin) repeated.push(twin.name === job.file.name ? twin.name : t("file.sameAs", { name: job.file.name, other: twin.name }));
    }
    if (repeated.length) toastManager.add({ title: t("file.repeated"), description: joinList(repeated) });
  });
}

export function removeAttachment(key: string, id: string): void {
  const host = inputHost(useApp.getState(), key);
  if (!host?.inputs[key]?.attachments?.some((a) => a.id === id)) return;
  forgetUpload(id);
  cache.delete(cacheKey(host.id, id));
  updateFile(host.id, key, id);
}

export function retryAttachment(key: string, id: string): void {
  const job = uploads.getState()[id];
  const state = useApp.getState();
  if (!job?.status.error || job.key !== key || job.hostId !== inputHost(state, key)?.id || !canAttach(state, key)) return;
  const next = { ...job, status: { progress: 0 } };
  uploads.setState({ [id]: next });
  prepareAll({ [id]: next });
}

export function resumeUploads(hostId: string): void {
  for (const [id, job] of Object.entries(uploads.getState())) {
    if (job.hostId === hostId && job.waiting) void upload(id, { ...job, waiting: false });
  }
}

export function clearAttachments(hostId: string): void {
  for (const [id, job] of Object.entries(uploads.getState())) if (job.hostId === hostId) forgetUpload(id);
  for (const key of cache.keys()) if (key.startsWith(hostId + ":")) cache.delete(key);
}

// 已传完的图片和历史读取共用有限的内存缓存；预览和保存同时请求时只读一次。
const cache = new Map<string, { size: number; blob: Promise<Blob> }>();
const cacheKey = (hostId: string, id: string) => hostId + ":" + id;

function cacheFile(hostId: string, id: string, size: number, blob: Promise<Blob>) {
  const key = cacheKey(hostId, id);
  cache.set(key, { size, blob });
  let total = 0;
  for (const entry of cache.values()) total += entry.size;
  for (const [old, entry] of cache) {
    if (total <= 64 * 1024 * 1024 && cache.size <= 32) break;
    cache.delete(old);
    total -= entry.size;
  }
  void blob.catch(() => {
    if (cache.get(key)?.blob === blob) cache.delete(key);
  });
  return blob;
}

async function read(hostId: string, attachment: Attachment): Promise<Blob> {
  const client = clientFor(hostId);
  const parts: BlobPart[] = [];
  let offset = 0;
  do {
    const data = await client.request({ type: "ReadAttachment", attachmentId: attachment.id, offset });
    const bytes = decodeBytes(data.data);
    if (data.offset !== offset || data.attachment.id !== attachment.id || data.attachment.size !== attachment.size ||
        (!bytes.length && offset < attachment.size) || offset + bytes.length > attachment.size) {
      throw new Error(t("file.invalidData"));
    }
    parts.push(bytes);
    offset += bytes.length;
  } while (offset < attachment.size);
  return new Blob(parts, { type: attachment.mimeType });
}

export function attachmentBlob(hostId: string, attachment: InputAttachment): Promise<Blob> {
  const job = uploads.getState()[attachment.id];
  if (job?.hostId === hostId) return Promise.resolve(job.file);
  return cache.get(cacheKey(hostId, attachment.id))?.blob ?? cacheFile(hostId, attachment.id, attachment.size, read(hostId, attachment));
}

interface Preview { url?: string; error?: string }

export function useAttachmentUrl(hostId: string, attachment: PreviewImage, enabled = true): Preview {
  const [preview, setPreview] = useState<Preview & { key: string }>();
  const { id, name, mimeType, size } = attachment;
  const key = cacheKey(hostId, id);
  const online = useApp((state) => state.hosts[hostId]?.connection.status === "open");
  const pendingFile = uploads((state) => state[id]?.hostId === hostId ? state[id].file : undefined);
  const file = attachment.source ?? pendingFile;
  // enabled 只控制是否发起读取。刚选的文件和已经缓存的图片不必等上传完成或电脑上线。
  useEffect(() => {
    const local = file ?? cache.get(key)?.blob;
    if (!local && (!enabled || !online)) return;
    let active = true;
    let url: string | undefined;
    const source = local ? Promise.resolve(local) : attachmentBlob(hostId, { id, name, mimeType, size });
    void source.then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setPreview({ key, url });
    }, (error) => {
      if (active) setPreview({ key, error: attachmentError(error) });
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [enabled, online, file, hostId, key, id, name, mimeType, size]);
  if (!file && !cache.has(key) && !enabled) return {};
  if (!online && !file && !cache.has(key)) return { error: t("client.notConnected") };
  if (preview?.key !== key) return {};
  return preview.url ? { url: preview.url } : { error: preview.error };
}

export async function saveAttachment(hostId: string, attachment: PreviewImage): Promise<void> {
  try {
    const blob = attachment.source ?? await attachmentBlob(hostId, attachment);
    // Electron 对没有指定保存路径的下载弹出系统保存窗口。
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = attachment.name;
    try {
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
    }
  } catch (error) {
    toastError(attachment.name, attachmentError(error));
  }
}
