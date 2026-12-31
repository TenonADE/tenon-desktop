import type { Session, SessionItem, ToolItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { useApp } from "@/state/store";
import { ThreadContext } from "./scope";
import { StepsRow, ToolIcon } from "./steps";
import { TurnEnd } from "./turn-end";
import { DEFAULT_PREFERENCE, TOOL_ICON_STYLES, type ThemePreference } from "../../../shared/theme";

let themeState: ThemePreference = { ...DEFAULT_PREFERENCE };
vi.mock("@/theme", () => ({
  useTheme: (select: (state: ThemePreference) => unknown) => select(themeState),
}));
let more = false;
vi.mock("./scope", async load => ({
  ...await load<typeof import("./scope")>(), useExpanded: (id: string) => [!id.endsWith("/list") || more, () => {}],
}));

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
  themeState = { ...DEFAULT_PREFERENCE };
  more = false;
});

const uuid = "55ec870d-481a-4351-b63f-011feb8bc3de";
function show(name: string, rawInput: ToolItem["rawInput"], result: unknown, items: SessionItem[] = []) {
  const tool: ToolItem = {
    type: "tool", title: name.startsWith("mcp__") ? name : "tenon / " + name, id: "tool", turnId: "t", kind: "other", status: "completed",
    locations: [], rawInput, content: [{ type: "markdown", text: JSON.stringify(result) }],
  };
  const state = useApp.getInitialState();
  const session: Session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main",
    canDelegate: true, readOnly: false, config: {}, title: "主对话" };
  state.hosts = { local: { ...state.hosts.local!, relayTier: "ordinary" } };
  state.sessions = {
    s: { ...emptySlice("s"), session, items: [tool, ...items] },
    child: { ...emptySlice("child"), session: { ...session, id: "child", title: "检查构建" } },
  };
  const html = renderToStaticMarkup(
    <ThreadContext value={{ sessionId: "s", liveTurns: [], hold() {} }}>
      <StepsRow item={{ type: "steps", id: "steps", steps: [tool] }} />
    </ThreadContext>,
  );
  expect(html).not.toContain(uuid);
  return html.replace(/<[^>]*>/g, "");
}

it("基础中继下读对话只显示标题和关键词，找不到对话也不显示编号或原文", () => {
  const reply = { items: [{ text: "对话原文" }] };
  expect(show("read_session", { sessionId: "child", query: "编译" }, reply)).toContain("检查构建 · “编译”");
  expect(show("read_session", { sessionId: uuid }, reply)).not.toContain("对话原文");
  expect(show("read_history", {}, { sessionId: "s", messages: [{ text: "历史" }] })).toContain("主对话");
  expect(show("session_reference", { sessionId: "child", text: "通过了" }, { type: "Turn" })).toContain("通过了");
});

it("对话列表显示本地标题和归档状态，其他 MCP 仍显示基础中继输入与原始输出", () => {
  expect(show("list_sessions", {}, { sessions: [{ id: "child", archived: true }] })).toContain("检查构建已归档");
  const other = show("mcp__other__list_sessions", { query: "关键字" }, { sessions: [] });
  expect(other).toContain("关键字");
  expect(other).toContain("sessions");
});

it("按当前对话的委派条目找标题，委派树显示状态，发消息显示正文", () => {
  const delegation = { type: "Delegation", id: uuid, parentSessionId: "s", childSessionId: "remote", state: "running",
    rootSessionId: "s", depth: 1, deviceId: uuid, runtimeId: "r", projectId: "p", revision: 0 } as const;
  const card: SessionItem = { type: "delegation", id: "card", delegation, status: "running", notification: "after_turn", task: "检查日志\n只读" };
  expect(show("get_delegation_tree", {}, { delegations: [delegation] }, [card])).toContain("检查日志进行中");
  expect(show("send_message", { delegationId: uuid, text: "先查错误" }, { type: "Ok" }, [card])).toContain("检查日志先查错误");
});

it("列表先显示五条，展开后显示全部，任务和电脑的 UUID 不显示", () => {
  const tasks = Array.from({ length: 7 }, (_, i) => ({ taskId: uuid, title: "事项" + i, closed: i > 4 }));
  const rows = () => show("task", { op: "list" }, { type: "PluginToolResult", text: JSON.stringify({ tasks }) });
  expect(rows()).toContain("事项4未结束还有 2 条");
  expect(rows()).not.toContain("事项5");
  more = true;
  expect(rows()).toContain("事项6已结束");
  expect(show("list_runtimes", {}, { targets: [{ deviceId: uuid, peerId: uuid, runtime: { harness: "codex" } }] })).toContain("Codex");
});

it("本轮已经有话题结论卡时不再展开提交，其他轮的卡片不影响这一步", () => {
  const card = { type: "topicResult", id: "c", turnId: "t", topicSessionId: "s", mainSessionId: "m",
    status: "completed", revision: 1, conclusion: "可以合并", recordPath: "notes.md" } as const;
  const submit = (item: SessionItem) => show("submit_topic", { conclusion: card.conclusion }, { type: "Ok" }, [item]);
  expect(submit(card)).not.toContain("可以合并");
  expect(submit({ ...card, turnId: "previous" })).toContain("可以合并");
});

it("单文件工作树步骤显示打开按钮并保留原路径，删除、多文件和项目外不显示", () => {
  const state = useApp.getInitialState();
  const session: Session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main",
    canDelegate: true, readOnly: false, config: {}, workspace: { path: "/repo" } };
  state.hosts = { local: { ...state.hosts.local!, plugins: [{
    type: "PluginInfo", enabled: true, status: "idle",
    manifest: { id: "files", name: "Files", version: "0.1.0", api: 1, entry: "main.mjs", activation: "onDemand",
      contributes: { panels: [{ id: "files", title: "Files", icon: "folder", kind: "web", entry: "ui/index.html" }],
        openers: [{ accepts: ["file"], panel: "files" }] } },
  }] } };
  state.sessions = { s: { ...emptySlice("s"), hostId: "local", session } };
  state.selectedId = "s";
  const render = (kind: ToolItem["kind"], ...paths: string[]) => {
    const step: ToolItem = { type: "tool", id: "step", turnId: "t", title: kind, kind, status: "completed",
      rawInput: null, content: [], locations: paths.map(path => ({ path })) };
    return renderToStaticMarkup(
      <ThreadContext value={{ sessionId: "s", liveTurns: [], hold() {} }}>
        <StepsRow item={{ type: "steps", id: "steps", steps: [step] }} />
      </ThreadContext>,
    );
  };
  const path = "/repo-tasks/fix/desktop/src/a.ts";
  const open = 'aria-label="在文件面板打开"';
  const html = render("edit", path);
  expect(html).toContain(open);
  expect(html).toContain(`title="${path}"`);
  expect(html.replace(/<[^>]*>/g, "")).toContain("desktop/src/a.ts");
  expect(html).not.toContain("<a ");
  expect(render("read", "/repo/a.ts", "/repo/b.ts")).not.toContain(open);
  expect(render("delete", "/repo/a.ts")).not.toContain(open);
  expect(render("read", "/etc/hosts")).not.toContain(open);
});

it("命令输出、Diff、正文块、MCP 原始输入和错误详情复用 ScrollBox 滚动容器", () => {
  const state = useApp.getInitialState();
  const session: Session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main",
    canDelegate: true, readOnly: false, config: {}, title: "主对话" };
  state.hosts = { local: { ...state.hosts.local!, relayTier: "ordinary" } };
  state.sessions = { s: { ...emptySlice("s"), session } };
  const steps: ToolItem[] = [
    { type: "tool", id: "run", turnId: "t", kind: "execute", title: "bash", status: "completed", command: "ls -la", output: "README.md", locations: [], rawInput: null, content: [] },
    { type: "tool", id: "edit", turnId: "t", kind: "edit", title: "edit", status: "completed", locations: [], rawInput: null, content: [{ type: "diff", path: "a.ts", oldText: "1", newText: "2", hunks: [], additions: 1, deletions: 1, truncated: false }] },
    { type: "tool", id: "mcp", turnId: "t", kind: "other", title: "mcp__ext__fetch", status: "completed", locations: [], rawInput: { url: "https://example.com" }, content: [{ type: "markdown", text: "正文" }] },
  ];
  const html = renderToStaticMarkup(
    <ThreadContext value={{ sessionId: "s", liveTurns: [], hold() {} }}>
      <StepsRow item={{ type: "steps", id: "steps", steps }} />
    </ThreadContext>,
  );
  // 命令、输出、Diff、MCP 原始输入、MCP 正文 共 5 处均使用 tn-scroll-box 且限高 240px。
  expect(html.match(/tn-scroll-box/g)).toHaveLength(5);
  expect(html.match(/max-h-\[240px\]/g)).toHaveLength(5);

  const errHtml = renderToStaticMarkup(
    <TurnEnd sessionId="s" item={{ type: "turnEnd", id: "end:t", turnId: "t", end: { status: "failed", reason: "连接超时详情" } }} />,
  );
  expect(errHtml).toContain("tn-scroll-box");
  expect(errHtml).toContain("max-h-40");
});

it("过程行按过程样式切换图标+文字与纯图标，5 种工具图标预设均能渲染且失败保持红标", () => {
  const state = useApp.getInitialState();
  const session: Session = { type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main",
    canDelegate: true, readOnly: false, config: {}, title: "主对话" };
  state.sessions = { s: { ...emptySlice("s"), session } };
  const steps: ToolItem[] = [
    { type: "tool", id: "e1", turnId: "t", kind: "edit", title: "edit", status: "completed", locations: [{ path: "a.ts" }], rawInput: null,
      content: [{ type: "diff", path: "a.ts", oldText: "1", newText: "2", hunks: [], additions: 5, deletions: 2, truncated: false }] },
    { type: "tool", id: "e2", turnId: "t", kind: "edit", title: "edit", status: "completed", locations: [{ path: "b.ts" }], rawInput: null,
      content: [{ type: "diff", path: "b.ts", oldText: "1", newText: "2", hunks: [], additions: 3, deletions: 1, truncated: false }] },
    { type: "tool", id: "x1", turnId: "t", kind: "execute", title: "bash", status: "failed", locations: [], rawInput: null, content: [] },
    { type: "tool", id: "x2", turnId: "t", kind: "execute", title: "bash", status: "completed", locations: [], rawInput: null, content: [] },
  ];
  const renderSteps = () => renderToStaticMarkup(
    <ThreadContext value={{ sessionId: "s", liveTurns: [], hold() {} }}>
      <StepsRow item={{ type: "steps", id: "steps", steps }} />
    </ThreadContext>,
  );

  // 默认图标 + 文字：显示摘要文字、增减行数与失败数，不再画旧胶囊。
  const textHtml = renderSteps();
  expect(textHtml).toContain("编辑了 a.ts、b.ts");
  expect(textHtml).toContain("运行了 2 条命令");
  expect(textHtml).toContain("+8");
  expect(textHtml).toContain("−3");
  expect(textHtml).toContain("1 项失败");
  expect(textHtml).not.toContain("bg-field px-2");

  // 纯图标模式：显示 ×次数 与增减行数，摘要文字仅保留给读屏。
  themeState = { ...DEFAULT_PREFERENCE, stepStyle: "icons", toolIcons: "color-duotone" };
  const iconsHtml = renderSteps();
  expect(iconsHtml).toContain("×</span>2");
  expect(iconsHtml).toContain("1 项失败");
  expect(iconsHtml).toContain('data-tool-style="color-duotone"');

  // 5 种工具图标预设都能渲染，失败态始终使用 tool-fail。
  for (const preset of TOOL_ICON_STYLES) {
    const html = renderToStaticMarkup(<ToolIcon kind="execute" preset={preset} />);
    expect(html).toContain(`data-tool-style="${preset}"`);
    const failHtml = renderToStaticMarkup(<ToolIcon kind="execute" preset={preset} failed />);
    expect(failHtml).toContain("text-tool-fail");
  }
  expect(renderToStaticMarkup(<ToolIcon kind="execute" preset="color-halo" />)).toContain("bg-current/15");
  expect(renderToStaticMarkup(<ToolIcon kind="execute" preset="gray-solid" />)).toContain("<mask");
});
