// 输入框草稿和待发队列：放在 store 里，按电脑分开存进 localStorage，重启后恢复。
import type { SendTurn, SessionConfig, SteerTurn } from "@tenonade/protocol";
import { pendingBatch } from "../lib/row-status";
import type { BatchDraft } from "../lib/question-batch";
import type { InputAttachment } from "./attachments";
import { draftHost, sessionHost, updateHost, uploads, useApp, writeStored, type AppState, type Draft } from "./store";

export interface Mention {
  id: string;
  title: string;
  /** 草稿里选中的 @ 在正文中的起点。旧草稿没有位置。 */
  start?: number;
  /** 在另一台电脑上的任务，只能读取。 */
  peerId?: string;
  /** 是搭档，id 和 title 是它的 ID 和名字。 */
  partner?: true;
  /** 工作台条目所在的电脑，旧草稿省略时与输入框同机。 */
  deviceId?: string;
  resource?: "todo" | "artifact";
  /** 从工作台打开的卡片独立于正文，只有待办卡片会启动任务。 */
  card?: true;
}

/** 排队时去掉开头空白、放回草稿时在前面插入文字，都要移动引用。 */
export function shiftMentions(mentions: Mention[], offset: number) {
  return offset ? mentions.map(m => m.start === undefined ? m : { ...m, start: m.start + offset }) : mentions;
}

export interface Input {
  text: string;
  mentions: Mention[];
  attachments?: InputAttachment[];
  answers?: BatchDraft;
  /** 仅新任务。归属电脑由 inputs 的存储键确定。 */
  target?: Pick<Draft, "projectId" | "runtimeId" | "remote" | "config" | "unattended" | "worktree">;
}

export const DRAFT = "$draft";
export const DRAFT_HOST = "tenon:draft-host";

export interface Queued extends Input {
  /** 也是请求 ID：断线后用它重发同一条命令，daemon 不会执行两次。 */
  id: string;
  /** 已发出、还没确认结果的命令。 */
  sent?: SendTurn | SteerTurn;
  /** 直接发送的一条，被拒绝时退回输入框。 */
  direct?: boolean;
  /** 从哪条回复的卡片发出。正在发时由卡片显示进度，没被收下就留在队列里。 */
  card?: string;
  /** 写这句话时看到的原生问题或统一提问卡。不带回答的话发出后会跳过它，之后才出现的卡则要等用户处理。 */
  skips?: string;
  /** 提交时完整的模型、选项和权限，发出时原样使用，只对当时的 Agent 有效。直接发送且没改过时没有。 */
  next?: { runtimeId: string; config: SessionConfig };
}

export interface Outbox {
  items: Queued[];
  /** 上一轮失败或被停止后停住，等用户决定。 */
  paused?: boolean;
}

/** 还没建成的任务和话题的输入框，键以 $ 开头。 */
export const isDraftKey = (key: string) => key.startsWith("$");

export const inputHost = (state: AppState, key: string) =>
  isDraftKey(key) ? draftHost(state) : sessionHost(state, key);

export const startsTodo = (m: Mention) => m.card && m.resource === "todo";

export function hasInput({ text, mentions, attachments }: Input) {
  if (text.trim()) return true;
  if (mentions.some(m => m.card && m.resource === "artifact")) return false;
  return !!attachments?.length || mentions.some(startsTodo);
}

let timer: ReturnType<typeof setTimeout> | undefined;
const dirty = new Set<string>();

/** 输入时每 400ms 最多写一次，发送、移除电脑和关窗口时立即写。 */
export function flushInputs(): void {
  clearTimeout(timer);
  timer = undefined;
  for (const id of dirty) {
    const host = useApp.getState().hosts[id];
    if (!host) continue;
    const inputs = { ...host.inputs };
    for (const [key, { attachments, ...input }] of Object.entries(inputs)) {
      if (!attachments) continue;
      const uploaded = attachments.filter((file) => !uploads.getState()[file.id]);
      if (uploaded.length) inputs[key] = { ...input, attachments: uploaded };
      else if (input.text || input.mentions.length || input.answers) inputs[key] = input;
      else delete inputs[key];
    }
    writeStored("inputs", id, inputs);
    if (inputs[DRAFT] && useApp.getState().draft.hostId === id) localStorage.setItem(DRAFT_HOST, id);
  }
  dirty.clear();
}

export function setInput(key: string, input: Input, hostId?: string): void {
  const state = useApp.getState();
  const host = hostId ? state.hosts[hostId] : inputHost(state, key);
  if (!host) return;
  const { [key]: _, ...rest } = host.inputs;
  // 输入法和引用选择器只改文字。显式传空数组才清空附件，显式传 undefined 才清空提问卡的回答。
  const attachments = input.attachments ?? host.inputs[key]?.attachments;
  const answers = "answers" in input ? input.answers : host.inputs[key]?.answers;
  const next: Input = { text: input.text, mentions: input.mentions, ...(attachments?.length && { attachments }), ...(answers && { answers }) };
  if (key === DRAFT) {
    // 异步上传收尾时用户可能已经切到了另一台电脑或新话题。
    const draft = state.draft.topic?.before ?? state.draft;
    const { projectId, runtimeId, remote, config, unattended, worktree } = draft;
    next.target = host.id === draft.hostId ? { projectId, runtimeId, remote, config, unattended, worktree } : host.inputs[key]?.target;
  }
  updateHost(host.id, { inputs: next.text || next.mentions.length || next.attachments || answers ? { ...rest, [key]: next } : rest });
  dirty.add(host.id);
  timer ??= setTimeout(flushInputs, 400);
}

/** 把一段话放回输入框。已经在写别的时接在前面，两边都不丢。已在填另一张提问卡时，不用退回的回答覆盖它。 */
export function restoreInput(key: string, { text, mentions, attachments, answers }: Input): void {
  const current = inputHost(useApp.getState(), key)?.inputs[key];
  setInput(key, current ? {
    text: [text, current.text].filter(Boolean).join("\n"),
    mentions: [...mentions, ...shiftMentions(current.mentions, text ? text.length + 1 : 0)
      .filter(mention => !mentions.some(item => item.resource === mention.resource && item.deviceId === mention.deviceId && item.id === mention.id))],
    attachments: [...(attachments ?? []), ...(current.attachments ?? [])],
    answers: current.answers ?? answers,
  } : { text, mentions, attachments, answers });
  flushInputs();
}

/** 只改提问卡的回答，输入框里写的话不动。 */
export const setAnswers = (key: string, answers: BatchDraft | undefined): void =>
  setInput(key, { text: "", mentions: [], ...inputHost(useApp.getState(), key)?.inputs[key], answers });

/** 队列关系到会不会漏发、重发，每次改动立即写。 */
export function updateOutbox(id: string, change: (box: Outbox) => Outbox): void {
  const host = sessionHost(useApp.getState(), id);
  if (!host) return;
  const { [id]: box = { items: [] }, ...rest } = host.outbox;
  const next = change(box);
  const outbox = next.items.length ? { ...rest, [id]: next } : rest;
  writeStored("outbox", host.id, outbox);
  updateHost(host.id, { outbox });
}

export const removeQueued = (id: string, itemId: string) =>
  updateOutbox(id, (box) => ({ ...box, items: box.items.filter((item) => item.id !== itemId) }));

/** 还等着用户处理的提问卡。这张卡的回答已经交出去、在排队或等确认时不算。 */
export function askedBatch(state: AppState, id: string): string | undefined {
  const slice = state.sessions[id];
  return slice && pendingBatch(slice, sessionHost(state, id)?.outbox[id]);
}

/** 发出的一条排到其他已发出的后面、还在等的前面。插话没成转为排队时，它仍是下一条。 */
export function placeSent(items: Queued[], sent: Queued): Queued[] {
  const others = items.filter((item) => item.id !== sent.id);
  const at = others.findLastIndex((item) => item.sent) + 1;
  return others.toSpliced(at, 0, sent);
}
