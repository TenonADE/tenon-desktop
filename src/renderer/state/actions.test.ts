// 界面动作连模拟 daemon（演示场景，已协商 remoteRun）：新会话和交接带上所选的远端目标。
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  archiveSession, handoff, listArchived, loadAgentApproval, newDraft, openSession, renameSession, restoreSession, sendInput, setAgentApproval, setDraft, setPage, setPinned, startClient, stopTurn,
} from "./actions";
import { setInput } from "./outbox";
import { currentPeer } from "./session-reducer";
import { useApp } from "./store";

const MACBOOK = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
const onMacbook = { peerId: MACBOOK, workspaceProvider: "remote-hand" };

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
}

beforeAll(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
  startClient(true, null);
  await until(() => useApp.getState().remoteRuntimes.length > 0 && useApp.getState().sessionOrder.length > 0);
});
afterAll(() => vi.unstubAllGlobals());

describe("远端 Run 的界面动作", () => {
  it("选中其他电脑上的 Runtime 后，新会话带 remote 并在那台电脑上运行", async () => {
    setDraft({ projectId: "p-tenon", runtimeId: "MacBook:codex:personal", remote: onMacbook });
    setInput("$draft", { text: "在 MacBook 上补测试", mentions: [] });
    await sendInput("$draft");
    const id = useApp.getState().selectedId!;
    expect(useApp.getState().sessions[id]?.session).toMatchObject({ runtimeId: "MacBook:codex:personal", remote: onMacbook });
    await until(() => useApp.getState().sessions[id]?.activeTurnId !== undefined);
    expect(currentPeer(useApp.getState().sessions[id]!)).toBe(MACBOOK);
    await stopTurn(id);
  });

  it("交接回本机不带 remote，交到其他电脑带 remote", async () => {
    const { sessions } = useApp.getState();
    const id = Object.values(sessions).find((slice) => slice.session?.title === "镜像：修复登录页暗色样式")!.id;
    expect(currentPeer(sessions[id]!)).toBe(MACBOOK);
    expect(await handoff(id, "rt-codex")).toBe(true);
    await until(() => useApp.getState().sessions[id]?.session?.runtimeId === "rt-codex");
    expect(currentPeer(useApp.getState().sessions[id]!)).toBeUndefined();
    expect(await handoff(id, "MacBook:claude:personal", onMacbook)).toBe(true);
    await until(() => useApp.getState().sessions[id]?.session?.runtimeId === "MacBook:claude:personal");
    expect(currentPeer(useApp.getState().sessions[id]!)).toBe(MACBOOK);
  });
});

describe("agent 审批开关", () => {
  it("读到默认值，修改一项时带上另一项的当前值", async () => {
    await loadAgentApproval();
    expect(useApp.getState().agentApproval).toEqual({ sessions: false, superAgent: true, readOnly: false });
    await setAgentApproval({ sessions: true });
    expect(useApp.getState().agentApproval).toEqual({ sessions: true, superAgent: true, readOnly: false });
    await setAgentApproval({ superAgent: false });
    expect(useApp.getState().agentApproval).toEqual({ sessions: true, superAgent: false, readOnly: false });
  });
});

describe("插件页和设置页", () => {
  it("停在独立页面时任务结束不算已读，回到任务才算", async () => {
    newDraft();
    setDraft({ projectId: "p-tenon", runtimeId: "rt-codex", remote: undefined });
    setInput("$draft", { text: "跑一遍测试", mentions: [] });
    await sendInput("$draft");
    const id = useApp.getState().selectedId!;
    await until(() => useApp.getState().sessions[id]?.activeTurnId !== undefined);
    setPage("settings");
    await stopTurn(id);
    await until(() => useApp.getState().sessions[id]?.activeTurnId === undefined);
    const read = () => (useApp.getState().readSeq[id] ?? 0) >= useApp.getState().sessions[id]!.cursor;
    expect(read()).toBe(false);
    setPage(undefined);
    expect(useApp.getState().selectedId).toBe(id);
    expect(read()).toBe(true);
  });
});

describe("新任务的插件绑定", () => {
  it("清掉所有协调插件的绑定，保留其他插件", () => {
    const { plugins } = useApp.getState();
    const agent = plugins.find((plugin) => plugin.manifest.id === "super-agent")!;
    useApp.setState({ plugins: [...plugins, { ...agent, manifest: { ...agent.manifest, id: "other-agent" } }] });
    useApp.setState((state) => ({ draft: { ...state.draft, plugins: [{ pluginId: "other-agent" }, { pluginId: "probe" }] } }));
    newDraft();
    expect(useApp.getState().draft.plugins).toEqual([{ pluginId: "probe" }]);
    newDraft(true);
    expect(useApp.getState().draft.plugins).toMatchObject([{ pluginId: "super-agent" }]);
    useApp.setState({ plugins });
  });
});

describe("任务整理", () => {
  const find = (title: string) => Object.values(useApp.getState().sessions).find((slice) => slice.session?.title === title)!;

  it("改名和置顶反映到本地；归档后从列表消失并回首页，打开它不会塞回列表，恢复后回来", async () => {
    const { id } = find("登录改成验证码方式");
    const listed = () => useApp.getState().sessionOrder.includes(id);
    await renameSession(id, "登录改版");
    await setPinned(id, true);
    await until(() => useApp.getState().sessions[id]?.session?.title === "登录改版" && !!useApp.getState().sessions[id]?.session?.pinned);

    await until(() => useApp.getState().sessions[id]?.activeTurnId === undefined);
    openSession(id);
    await archiveSession(id);
    expect(useApp.getState().selectedId).toBeNull();
    await until(() => !listed());
    expect((await listArchived()).map((session) => session.id)).toContain(id);

    openSession(id);
    expect([useApp.getState().selectedId, listed()]).toEqual([id, false]);
    expect(await restoreSession(id)).toBe(true);
    await until(listed);
  });
});
