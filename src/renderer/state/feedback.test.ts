import type { FeedbackSubmission } from "@tenonade/protocol/feedback";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DesktopBridge, FeedbackResult } from "../../shared/bridge";
import { addFiles, logTail, logText, openFeedback, removeFile, retryFiles, skipFiles, submitFeedback, useFeedback } from "./feedback";
import { createHost, useApp } from "./store";

const client = { platform: "macos" as const, version: "0.2.0", os: "macOS 27" };
const pack = (text: string) => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
const log = async (text: string) => new Uint8Array(await (await pack(text)).arrayBuffer());
const sent: { id: string; body: FeedbackSubmission }[] = [];
const uploaded: string[] = [];
let answers: FeedbackResult[] = [];
let fileAnswers: FeedbackResult[] = [];
const compressVideo = vi.fn<DesktopBridge["compressVideo"]>();
const { getState } = useFeedback;

beforeEach(() => {
  sent.length = 0;
  uploaded.length = 0;
  answers = [];
  fileAnswers = [];
  compressVideo.mockReset();
  vi.stubGlobal("window", { tenon: {
    platform: "darwin",
    feedbackClient: async () => client,
    feedbackLogs: async (daemon: boolean) => ({ desktop: await log("桌面\n"), ...(daemon && { daemon: await log("后台\n") }) }),
    sendFeedback: async (id: string, body: FeedbackSubmission) => {
      sent.push({ id, body });
      return answers.shift() ?? { ok: true };
    },
    sendFeedbackFile: async (_id: string, fileId: string) => {
      uploaded.push(fileId);
      return fileAnswers.shift() ?? { ok: true };
    },
    compressVideo, cancelCompress: async () => {},
  } satisfies Partial<DesktopBridge> });
});
afterEach(() => {
  useFeedback.setState(useFeedback.getInitialState(), true);
  useApp.setState(useApp.getInitialState(), true);
  vi.unstubAllGlobals();
});

const video = (size: number, name = "录屏.mov") => {
  const file = new File(["\0\0\0\x14ftypqt  "], name, { type: "video/quicktime" });
  return Object.defineProperty(file, "size", { value: size });
};
const names = ({ body }: (typeof sent)[number]) => body.files!.map(({ name }) => name);
const settled = () => vi.waitFor(() => expect(getState().files.every(({ progress }) => progress === undefined)).toBe(true));
const open = async (text: string) => {
  openFeedback();
  useFeedback.setState({ text });
  await vi.waitFor(() => expect(getState().logs).toBeDefined());
};

it("主流程：先发文字和清单，再逐个传附件和两份日志，成功后清空", async () => {
  await open(" 打不开设置 ");
  addFiles([video(20)]);
  await settled();
  await submitFeedback();
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toMatchObject({ text: "打不开设置", client, context: { page: "home", connection: "local connecting" } });
  expect(names(sent[0]!)).toEqual(["录屏.mov", "desktop.jsonl.gz", "daemon.jsonl.gz"]);
  expect(uploaded).toEqual(sent[0]!.body.files!.map(({ id }) => id));
  expect(getState()).toMatchObject({ done: true, text: "", files: [], open: true });
});

it("取消“附带日志”就不带", async () => {
  await open("建议");
  useFeedback.setState({ withLogs: false });
  await submitFeedback();
  expect(sent[0]!.body.files).toEqual([]);
});

it("失败时草稿保留，关掉再打开还在；内容没变或只去掉附件时沿用同一个 ID", async () => {
  await open("连不上");
  addFiles([video(20)]);
  await settled();
  answers = Array.from({ length: 5 }, () => ({ ok: false, reason: "network" }));
  await submitFeedback();
  expect(getState()).toMatchObject({ text: "连不上", error: "network", sending: undefined });
  expect(getState().files).toHaveLength(1);
  useFeedback.setState({ open: false });
  openFeedback();
  await submitFeedback();
  await submitFeedback(true);
  // 改了文字就是新的内容，不能被当成上一条丢掉。
  useFeedback.setState({ text: "还是连不上" });
  await submitFeedback();
  // 换了 ID 之后内容没变，再试仍是同一条。
  await submitFeedback();
  const [first, second, third, fourth, fifth] = sent;
  expect(second).toEqual(first);
  expect(third).toEqual({ id: first!.id, body: { ...first!.body, files: [] } });
  expect(fourth!.id).not.toBe(first!.id);
  expect(names(fourth!)).toEqual(names(first!));
  // 上一条可能已经收到，服务端不接受用过的附件 ID。
  const used = new Set(first!.body.files!.map(({ id }) => id));
  expect(fourth!.body.files!.some(({ id }) => used.has(id))).toBe(false);
  expect(fifth).toEqual(fourth);
  expect(uploaded).toEqual([]);
});

it("文字已收到但附件没传完时如实说明，只重传剩下的", async () => {
  await open("有截图");
  addFiles([video(20)]);
  await settled();
  fileAnswers = [{ ok: false, reason: "full" }, { ok: true }, { ok: false, reason: "network" }];
  await submitFeedback();
  const [, , daemon] = uploaded;
  expect(getState().done).toBeUndefined();
  expect(getState().partial).toMatchObject({ id: sent[0]!.id, reason: "network", unsent: [{ name: "录屏.mov" }, { id: daemon }] });
  uploaded.length = 0;
  fileAnswers = [{ ok: true }, { ok: false, reason: "failed" }];
  await retryFiles();
  expect(uploaded).toHaveLength(2);
  expect(getState().partial!.unsent).toHaveLength(1);
  expect(sent).toHaveLength(1);
  skipFiles();
  expect(getState().done).toBe(true);
  expect(getState().partial).toBeUndefined();
});

it("超过上限的录屏先压缩，压完仍超限或格式不支持时说明原因，移除后不再提示", async () => {
  await open("录屏");
  const big = 60 * 1024 * 1024;
  compressVideo.mockImplementationOnce(async (id, _file, progress) => {
    progress(40);
    expect(getState().files.find((item) => item.id === id)).toMatchObject({ kind: "video", progress: 0.4 });
    return new Uint8Array(10);
  });
  addFiles([video(big)]);
  await settled();
  expect(getState().files.map(({ file }) => [file.name, file.size])).toEqual([["录屏.m4v", 10]]);

  compressVideo.mockResolvedValueOnce("large");
  addFiles([video(big)]);
  await vi.waitFor(() => expect(getState().notice).toBe("“录屏.mov”压缩后仍超过 50 MB，请剪短后再添加。"));
  addFiles([new File(["GIF89a"], "a.gif", { type: "image/gif" })]);
  await vi.waitFor(() => expect(getState().notice).toContain("“a.gif”不能添加"));
  expect(getState().files).toHaveLength(1);

  let finish!: (result: "failed") => void;
  compressVideo.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  addFiles([video(big)]);
  await vi.waitFor(() => expect(compressVideo).toHaveBeenCalledTimes(3));
  removeFile(getState().files[1]!.id);
  finish("failed");
  await Promise.resolve();
  expect(getState().notice).toBeUndefined();
});

it("从错误卡打开时带上错误码，日志默认来自那台电脑，离线或版本旧时说明取不到", async () => {
  const mac = createHost({ id: "mac", name: "MacBook" });
  const session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {} } as const;
  useApp.setState(({ hosts, sessions }) => ({
    hosts: { ...hosts, mac: { ...mac, connection: { status: "reconnecting" }, runtimes: [{ id: "r", harness: "codex" } as never] } },
    sessions: { ...sessions, s: { hostId: "mac", session } as never }, selectedId: "s",
  }));
  openFeedback({ sessionId: "s", code: "transport" });
  await vi.waitFor(() => expect(getState().logs).toMatchObject({ missing: "offline", files: [{ source: "desktop" }] }));
  expect(getState()).toMatchObject({ logHost: "mac", context: { page: "session", errorCode: "transport", connection: "reconnecting", harness: "codex" } });
  useApp.setState(({ hosts }) => ({ hosts: { ...hosts, mac: { ...hosts.mac!, connection: { status: "open" } } } }));
  openFeedback({ sessionId: "s", code: "transport" });
  await vi.waitFor(() => expect(getState().logs).toMatchObject({ missing: "old" }));
});

it("预览只取最后一段的整行，另存为包含全部", async () => {
  const text = Array.from({ length: 5000 }, (_, id) => JSON.stringify({ id, msg: "Connection" })).join("\n") + "\n";
  const files = [{ id: "a", source: "desktop" as const, blob: await pack(text) }, { id: "b", source: "daemon" as const, blob: await pack("短\n") }];
  const tail = await logTail(files[0]!);
  expect(tail.length).toBeLessThan(65 * 1024);
  expect(tail.startsWith('{"id":')).toBe(true);
  expect(text.endsWith(tail)).toBe(true);
  expect(await logTail(files[1]!)).toBe("短\n");
  expect(await (await logText(files)).text()).toBe(`===== desktop =====\n${text}===== daemon =====\n短\n`);
});
