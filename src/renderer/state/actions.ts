// 界面动作：通过协议客户端发命令，把事件流接进 store。
import type { ApprovalDecision, ForkPoint, QuestionAnswer, Runtime, Session } from "@tenonade/protocol";
import type { HostInfo } from "../../shared/bridge";
import { toastError } from "../components/ui/toast";
import { ProtocolClient, RequestError } from "../lib/client";
import { updateFailureTask } from "../lib/update-task";
import type { MockDaemon } from "../lib/mock/mock-daemon";
import { createDemoDaemon } from "../lib/mock/scenario";
import { openPortTransport } from "../lib/port-transport";
import { emptySlice, reduceSession, sliceFromSnapshot } from "./session-reducer";
import { isScratch, loadReadSeq, markRead, updateSlice, useApp } from "./store";

let client: ProtocolClient | undefined;
let demo: MockDaemon | undefined;

export function errorText(error: unknown): string {
  if (error instanceof RequestError && error.error.type === "UnsupportedCapability") {
    return error.error.message ?? `Runtime 不支持 ${error.error.capability}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** 命令失败时的错误码，非协议错误返回 undefined。 */
export const errorCode = (error: unknown) =>
  error instanceof RequestError && error.error.type === "CommandError" ? error.error.code : undefined;

/** 启动协议客户端。mock 为 true 时连渲染层内的模拟 daemon。 */
export function startClient(mock: boolean, host: HostInfo | null): void {
  client?.stop();
  useApp.setState({ ...useApp.getInitialState(), mock, host, readSeq: loadReadSeq(host) });
  demo = mock ? createDemoDaemon() : undefined;
  client = new ProtocolClient({
    open: demo ? demo.open : (handlers) => openPortTransport(host?.id ?? null, handlers),
    onRuntimes: (update) => useApp.setState((state) => ({
      runtimes: update.type === "ListRuntimesResult" ? update.runtimes
        : state.runtimes.some((runtime) => runtime.id === update.runtime.id)
          ? state.runtimes.map((runtime) => runtime.id === update.runtime.id ? update.runtime : runtime)
          : [...state.runtimes, update.runtime],
    })),
    onStatus: (status, detail) => {
      useApp.setState({ connection: { status, ...(detail ? { detail } : {}) }, localPort: undefined });
      if (status === "open") {
        void refresh();
        if (!mock && !host) void refreshLanStatus();
      }
    },
  });
  client.start();
}

async function refreshLanStatus() {
  const c = must();
  try {
    const { enabled, port } = await c.request({ type: "GetLanStatus" });
    if (client === c && enabled) useApp.setState({ localPort: port });
  } catch (error) {
    if (client === c && useApp.getState().connection.status === "open") {
      toastError("查询局域网状态失败", errorText(error));
    }
  }
}

export function createPairingOffer() {
  return must().request({ type: "CreatePairingOffer" });
}

/** 只在模拟模式下用：让模拟 daemon 断线，检查横幅、重连和补推。 */
export function simulateDisconnect(): void {
  demo?.dropConnections();
}

function must(): ProtocolClient {
  if (!client) throw new Error("客户端未启动");
  return client;
}

function follow(id: string): void {
  const c = must();
  if (c.cursorOf(id) !== undefined) return;
  c.subscribe(
    id,
    {
      onEvent: (event) => {
        updateSlice(id, (slice) => reduceSession(slice, event));
        // 正在看的会话，新完成的回复直接算已读。
        if (event.type === "TurnEnded" && useApp.getState().selectedId === id) markRead(id);
      },
      onSnapshot: (snapshot) => updateSlice(id, () => sliceFromSnapshot(snapshot)),
    },
    useApp.getState().sessions[id]?.cursor ?? 0,
  );
}

/** 用命令返回的 Session 更新本地记录，例如无人值守开关。 */
function putSession(session: Session): void {
  updateSlice(session.id, (slice) => ({ ...slice, session }));
}

function addSession(session: Session): void {
  useApp.setState((state) => ({
    sessionOrder: state.sessionOrder.includes(session.id) ? state.sessionOrder : [session.id, ...state.sessionOrder],
    sessions: { ...state.sessions, [session.id]: { ...(state.sessions[session.id] ?? emptySlice(session.id)), session } },
  }));
  follow(session.id);
}

async function refresh(): Promise<void> {
  const c = must();
  try {
    const [projects, sessions] = await Promise.all([
      c.request({ type: "ListProjects" }),
      c.request({ type: "ListSessions" }),
      c.request({ type: "ListRuntimes", subscribe: true }),
    ]);
    if (c !== client) return;
    useApp.setState((state) => ({
      projects: projects.projects,
      sessionOrder: sessions.sessions.map((s) => s.id),
      draft: {
        projectId: state.draft.projectId ?? projects.projects.find((project) => !isScratch(project))?.id,
        runtimeId: state.draft.runtimeId ?? state.runtimes[0]?.id,
      },
    }));
    for (const session of sessions.sessions) addSession(session);
  } catch (error) {
    if (c === client) toastError("读取会话列表失败", errorText(error));
  }
}

export function selectSession(id: string | null): void {
  useApp.setState({ selectedId: id });
  if (id) markRead(id);
}

/** 跳到委派链接指向的会话。列表里还没有它时（例如连上后才派出的受托会话）先加入并订阅。 */
export function openSession(id: string): void {
  if (!useApp.getState().sessionOrder.includes(id)) {
    useApp.setState((state) => ({ sessionOrder: [id, ...state.sessionOrder] }));
    follow(id);
  }
  selectSession(id);
}

export function setDraft(draft: { projectId?: string; runtimeId?: string }): void {
  useApp.setState((state) => ({ draft: { ...state.draft, ...draft } }));
}

export async function sendMessage(text: string): Promise<void> {
  const c = must();
  let id = useApp.getState().selectedId;
  try {
    if (!id) {
      const { projectId, runtimeId } = useApp.getState().draft;
      if (!projectId || !runtimeId) throw new Error("先选择项目和 Runtime");
      const session = await c.request({ type: "CreateSession", projectId, runtimeId, title: text.slice(0, 40) });
      if (c !== client) return;
      addSession(session);
      selectSession(session.id);
      id = session.id;
    }
    const sessionId = id;
    updateSlice(sessionId, (slice) => ({ ...slice, sending: true }));
    await c.request({ type: "SendTurn", sessionId, text });
  } catch (error) {
    if (c !== client) return;
    if (id) updateSlice(id, (slice) => ({ ...slice, sending: false }));
    toastError("发送失败", errorText(error));
  }
}

export async function stopTurn(sessionId: string): Promise<void> {
  const turnId = useApp.getState().sessions[sessionId]?.activeTurnId;
  if (!turnId) return;
  try {
    await must().request({ type: "CancelTurn", sessionId, turnId });
  } catch (error) {
    toastError("停止失败", errorText(error));
  }
}

export async function decideApproval(sessionId: string, approvalId: string, decision: ApprovalDecision): Promise<void> {
  try {
    await must().request({ type: "DecideApproval", sessionId, approvalId, decision });
  } catch (error) {
    toastError("审批提交失败", errorText(error));
  }
}

export async function answerQuestion(sessionId: string, questionId: string, answer: QuestionAnswer): Promise<boolean> {
  try {
    await must().request({ type: "AnswerQuestion", sessionId, questionId, answer });
    return true;
  } catch (error) {
    toastError("回答提交失败", errorText(error));
    return false;
  }
}

export async function setUnattended(sessionId: string, enabled: boolean): Promise<void> {
  try {
    putSession(await must().request({ type: "SetUnattended", sessionId, enabled }));
  } catch (error) {
    toastError(enabled ? "开启无人值守失败" : "关闭无人值守失败", errorText(error));
  }
}

export function getSessionInjections(sessionId: string) {
  return must().request({ type: "GetSessionInjections", sessionId });
}

export function setDelegationTools(sessionId: string, enabled: boolean) {
  return must().request({ type: "SetDelegationTools", sessionId, enabled });
}

export async function loadGlobalDelegationTools(): Promise<void> {
  try {
    const { enabled } = await must().request({ type: "GetGlobalDelegationTools" });
    useApp.setState({ globalDelegationTools: enabled });
  } catch (error) {
    toastError("读取委派工具设置失败", errorText(error));
  }
}

export async function setGlobalDelegationTools(enabled: boolean): Promise<void> {
  try {
    const result = await must().request({ type: "SetGlobalDelegationTools", enabled });
    useApp.setState({ globalDelegationTools: result.enabled });
  } catch (error) {
    toastError("修改委派工具设置失败", errorText(error));
  }
}

export function setSettingsOpen(settingsOpen: boolean): void {
  useApp.setState({ settingsOpen });
  if (settingsOpen) void loadGlobalDelegationTools();
}

// 刷新类命令返回完整 Runtime，客户端已按收帧顺序写进目录；这里只把失败交给调用方显示。
export const refreshRuntime = (runtimeId: string) => must().request({ type: "RefreshRuntime", runtimeId });
export const refreshQuota = (runtimeId: string) => must().request({ type: "RefreshQuota", runtimeId });
export const checkRuntimeUpdate = (runtimeId: string) => must().request({ type: "CheckRuntimeUpdate", runtimeId });
export const updateRuntime = (runtimeId: string) => must().request({ type: "UpdateRuntime", runtimeId });

async function refreshProjects(c: ProtocolClient): Promise<void> {
  const { projects } = await c.request({ type: "ListProjects" });
  if (c === client) useApp.setState({ projects });
}

export async function forkSession(sessionId: string, at: ForkPoint): Promise<void> {
  const c = must();
  try {
    const session = await c.request({ type: "ForkSession", sessionId, at });
    if (c !== client) return;
    addSession(session);
    selectSession(session.id);
  } catch (error) {
    toastError("分叉失败", errorText(error));
  }
}

/** 新建无项目会话处理 CLI 更新失败：发出处理目标后打开它，不自动执行任何命令。 */
export async function handUpdateFailureToAgent(failed: Runtime, runtimeId: string, message: string): Promise<boolean> {
  const c = must();
  let sessionId: string | undefined;
  try {
    const session = await c.request({
      type: "CreateSession", runtimeId, delegationTools: false, title: `处理 ${failed.harness} CLI 更新失败`,
    });
    if (c !== client) return false;
    sessionId = session.id;
    addSession(session);
    await refreshProjects(c);
    selectSession(session.id);
    updateSlice(session.id, (slice) => ({ ...slice, sending: true }));
    await c.request({ type: "SendTurn", sessionId: session.id, text: updateFailureTask(failed, message) });
    return true;
  } catch (error) {
    if (c !== client) return false;
    if (sessionId) updateSlice(sessionId, (slice) => ({ ...slice, sending: false }));
    toastError("交给 agent 失败", errorText(error));
    return false;
  }
}
