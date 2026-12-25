// 插件相关界面的静态渲染测试。服务端渲染读取 store 的初始状态，所以用 seed 改写初始状态，测完还原。
import type { ApprovalItem, PluginActivityItem, PluginInfo, PluginManifest, QuestionItem, Session, ToolItem, UserMessageItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { viewKey } from "@/state/connections";
import { useShell } from "@/state/shell";
import { pageId, useApp, type AppState, type HostState } from "@/state/store";
import { Composer } from "./composer";
import { pluginPages, PluginPageView } from "./panels/plugin-page";
import { SessionPlugins, usePluginBindings } from "./settings/session-controls";
import { Contributions } from "./plugins/contributions";
import { PluginDetail } from "./plugins/detail";
import { PluginsPage } from "./plugins/list";
import { ApprovalRow } from "./thread/approval-card";
import { TurnEnd } from "@/components/thread/turn-end";
import { TurnStatus } from "./thread/turn-status";
import { MessageEntry, ReplyEntry } from "./thread/message-entry";
import { PluginActivityRow } from "./thread/misc-entries";
import { QuestionCard } from "./thread/question-card";
import { DispatchedDock } from "./thread/dispatched-dock";
import { RequestDock } from "./thread/request-dock";

// 主题模块加载时就要 document，这里的测试没有页面。
vi.mock("@/theme", () => ({}));
// 标题栏按窗口宽度决定侧栏放不放得下。
vi.stubGlobal("window", { innerWidth: 1280 });

const Bindings = () => <SessionPlugins sessionId="s" bindings={usePluginBindings("s", () => {})} />;

const initial = { ...useApp.getInitialState(), requestId: undefined };
const seed = ({ sessions, selectedId, draft, ...host }: Partial<HostState> & Partial<Pick<AppState, "sessions" | "selectedId" | "draft">>) => {
  const state = useApp.getInitialState();
  const { hostId } = draft ?? state.draft;
  state.hosts = { ...state.hosts, [hostId]: { ...state.hosts.local, ...host, id: hostId } };
  if (sessions) state.sessions = sessions;
  if (selectedId !== undefined) state.selectedId = selectedId;
  if (draft) state.draft = draft;
};
/** 插件页选中了哪台电脑。 */
const pickPluginsHost = (hostId: string) => { useShell.getInitialState().pageHosts = { plugins: hostId }; };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
  useShell.getInitialState().pageHosts = {};
});

const host = (id: string) => useApp.getInitialState().hosts[id]!;

const superAgent: PluginManifest = {
  id: "super-agent", name: "Domo", version: "0.1.0", api: 1, entry: "dist/main.mjs",
  contributes: {
    coordinator: true,
    sessionMessages: true,
    session: { tools: [{ name: "approve", description: "代用户允许一次该审批。", inputSchema: { type: "object" } }] },
    panels: [{ id: "queue", title: { zh: "注意力队列", en: "Attention queue" }, icon: "inbox", kind: "native" }],
  },
};
const installed: PluginInfo = { type: "PluginInfo", manifest: superAgent, enabled: true, peer: false, status: "running" };
const memory: PluginInfo = {
  type: "PluginInfo", builtin: true, autoBind: false, enabled: true, peer: false, status: "running",
  manifest: { ...superAgent, id: "memory", name: "Memory", contributes: {} },
};
const session: Session = {
  type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {},
};
const slice = (patch: Partial<SessionSlice>): SessionSlice => ({ ...emptySlice("s"), session, runStarted: true, ...patch });
const online = { connection: { status: "open" as const }, plugins: [installed] };

const approval: ApprovalItem = {
  type: "approval", id: "a1", turnId: "t1", parentItemId: "tool1", status: "pending",
  prompt: "允许本次读取 config.json 吗？", options: ["allowOnce", "deny"],
};

it.each(["cancelled", "completed"] as const)("中断后末条回复为 %s，只显示一次用时", status => {
  const message = { type: "agentMessage", id: "m", turnId: "t", text: "部分回复", status } as const;
  seed({ ...online, sessions: { s: slice({ items: [message], latestTurn: { id: "t", runId: "r" },
    turnEnds: { t: { status: "cancelled" } }, turnTimes: { t: { startedAt: 1000, endedAt: 4000 } } }) } });
  const html = renderToStaticMarkup(<>
    <ReplyEntry item={{ type: "reply", id: "m", message }} />
    <TurnEnd sessionId="s" item={{ type: "turnEnd", id: "end:t", turnId: "t", reply: message, end: { status: "cancelled" } }} />
    <TurnStatus sessionId="s" />
  </>);
  expect(html).toContain("已中断");
  expect(html.match(/3\s*秒/g)).toHaveLength(1);
});

it("引用未添加的电脑不暴露公钥", () => {
  const peerId = "A".repeat(43);
  seed({ ...online, sessions: { s: slice({}) } });
  const html = renderToStaticMarkup(<MessageEntry sessionId="s" item={{ type: "userMessage", id: "u", turnId: "t", status: "completed", text: "看一下",
    remoteReferences: [{ peerId, sessionId: "other", title: "构建" }] }} />);
  expect(html).toContain("@构建 · 另一台电脑");
  expect(html).not.toContain(peerId.slice(0, 8));
});

describe("插件整页", () => {
  it("显示页面所属电脑上的内容，与当前任务在哪台电脑无关", () => {
    const page: PluginInfo = { ...installed, manifest: { ...superAgent, contributes: { pages: [{ id: "board", title: "看板", icon: "table", kind: "native" }] } } };
    const features = { ...initial.hosts.local.features, plugins: true, pluginPanels: true };
    const board = (title: string) => ({ [viewKey({ pluginId: "super-agent", viewId: "board" })]: { content: { type: "list" as const, items: [{ id: "1", title }] } } });
    seed({ ...online, features, plugins: [page], pluginViews: board("本机的内容") });
    const { local } = useApp.getInitialState().hosts;
    useApp.getInitialState().hosts = { local, "b-host": { ...local, id: "b-host", pluginViews: board("另一台的内容") } };
    const html = renderToStaticMarkup(<PluginPageView page={pageId("b-host", "super-agent", "board")} />);
    expect(html).toContain("另一台的内容");
    expect(html).not.toContain("本机的内容");
  });

  it("几台电脑都有的只列一个：先用选过的，其次第一台在线的，只看勾选显示的电脑", () => {
    const page: PluginInfo = { ...installed, manifest: { ...superAgent, contributes: { pages: [{ id: "board", title: "看板", icon: "table", kind: "native" }] } } };
    seed({ ...online, plugins: [page] });
    const { local } = useApp.getInitialState().hosts;
    const offline = { status: "reconnecting" as const };
    const hosts = { local: { ...local, connection: offline }, b: { ...local, id: "b" }, c: { ...local, id: "c", plugins: [{ ...page, enabled: false }] } };
    const pages = (shown: string[], picked = {}) => pluginPages({ ...useApp.getInitialState(), hosts }, shown, picked);
    expect(pages(["local", "b", "c"])).toEqual([pageId("b", "super-agent", "board")]);
    expect(pages(["local", "b"], { "super-agent/board": "local" })).toEqual([pageId("local", "super-agent", "board")]);
    expect(pages(["local", "c"], { "super-agent/board": "b" })).toEqual([pageId("local", "super-agent", "board")]);
    expect(pages(["c"])).toEqual([]);
  });
});

describe("安装预览", () => {
  it("列出清单的全部贡献", () => {
    const html = renderToStaticMarkup(<Contributions manifest={superAgent} />);
    for (const text of ["协调其他任务", "给任务发消息", "给助手的工具 approve", "代用户允许一次该审批。", "面板「注意力队列」", "出错退出后不会自动重启"]) {
      expect(html).toContain(text);
    }
  });
});

describe("插件入口", () => {
  it("未协商 plugins 时新会话不显示插件选择，协商后显示", () => {
    seed({ plugins: [memory], features: { ...initial.hosts.local.features, plugins: false } });
    expect(renderToStaticMarkup(<Composer />)).not.toContain(">插件<");
    seed({ features: { ...initial.hosts.local.features, plugins: true } });
    expect(renderToStaticMarkup(<Composer />)).toContain(">插件<");
  });
});

describe("插件页", () => {
  const remoteHand: PluginInfo = {
    type: "PluginInfo", enabled: true, peer: false, status: "failed", error: "进程退出",
    manifest: { ...superAgent, id: "remote-hand", name: "Remote hand", contributes: { peer: true } },
  };
  const controls = ["从目录安装", "重试", "移除", 'aria-label="启用"', 'aria-label="跨电脑通道"'];

  it("本机可以安装、启停；详情里可以重试、移除和开跨电脑通道", () => {
    seed({ ...online, plugins: [installed, remoteHand] });
    const list = renderToStaticMarkup(<PluginsPage />);
    for (const text of ["从目录安装", 'aria-label="启用"']) expect(list).toContain(text);
    expect(list).toContain("查看 Remote hand 的详情");
    const detail = renderToStaticMarkup(<PluginDetail plugin={remoteHand} host={host("local")} onBack={() => {}} />);
    for (const text of ["重试", "移除", 'aria-label="启用"', 'aria-label="跨电脑通道"', "进程退出"]) expect(detail).toContain(text);
    // 三个内置插件各有一句用途，其他插件不显示这一行。
    expect(renderToStaticMarkup(<PluginDetail plugin={installed} host={host("local")} onBack={() => {}} />)).toContain("拆任务、派给助手");
    expect(detail).toContain("命令仍在本机执行");
    const other: PluginInfo = { ...remoteHand, manifest: { ...remoteHand.manifest, id: "other", name: "Other" } };
    expect(renderToStaticMarkup(<PluginDetail plugin={other} host={host("local")} onBack={() => {}} />)).not.toContain("用途");
  });

  it("连远端主机时只读：列表和状态照常，没有安装、启停、重试、跨机开关和移除", () => {
    seed({ ...online, draft: { hostId: "b-host" }, name: "B", plugins: [installed, remoteHand], features: { ...initial.hosts.local.features, plugins: true } });
    pickPluginsHost("b-host");
    const list = renderToStaticMarkup(<PluginsPage />);
    expect(list).toContain("插件只能在该电脑上安装和启停");
    for (const text of ["Domo", "运行中", "Remote hand", "失败"]) expect(list).toContain(text);
    const detail = renderToStaticMarkup(<PluginDetail plugin={remoteHand} host={host("b-host")} onBack={() => {}} />);
    expect(detail).toContain("进程退出");
    expect(detail).toContain("跨电脑通道已关闭");
    for (const text of controls) expect(list + detail).not.toContain(text);
  });
});

describe("内置插件开关", () => {
  const builtinPlugins = { ...initial.hosts.local.features, plugins: true, builtinPlugins: true };
  const detail = (plugin: PluginInfo, hostId = "local") => renderToStaticMarkup(<PluginDetail plugin={plugin} host={host(hostId)} onBack={() => {}} />);

  it("有 autoBind 字段时可以改为对所有任务生效，插件停用时不能改", () => {
    seed({ ...online, features: builtinPlugins });
    expect(detail(memory)).toContain("新建 Domo 时会自动打开");
    expect(detail(memory)).not.toMatch(/aria-label="对所有任务生效"[^>]*(checked|disabled)/);
    expect(detail({ ...memory, autoBind: true })).toMatch(/aria-label="对所有任务生效"[^>]*checked/);
    expect(detail({ ...memory, enabled: false })).toMatch(/aria-label="对所有任务生效"[^>]*disabled/);
    expect(detail(installed)).not.toContain("对所有任务生效");
  });

  it("连远端主机时只能启停内置插件，不能安装、移除和启停其他插件", () => {
    seed({ ...online, draft: { hostId: "b-host" }, name: "B", plugins: [memory, installed], features: builtinPlugins });
    pickPluginsHost("b-host");
    const list = renderToStaticMarkup(<PluginsPage />);
    expect(list.match(/aria-label="启用"/g)).toHaveLength(1);
    expect(list).toContain("可以在这里启用或停用 B 的内置插件");
    expect(list).not.toContain("从目录安装");
    expect(detail(memory, "b-host")).toContain('aria-label="启用"');
    expect(detail(memory, "b-host")).not.toContain("移除");
    expect(detail(installed, "b-host")).not.toContain('aria-label="启用"');
  });

  it("任务设置里，记忆可以单独打开；对所有任务生效时只说明", () => {
    const plugins = [{ pluginId: "super-agent" }, { pluginId: "memory" }];
    seed({ ...online, plugins: [installed, memory], sessions: { s: slice({ session: { ...session, plugins } }) } });
    expect(renderToStaticMarkup(<Bindings />)).toMatch(/aria-label="使用 Memory"[^>]*checked/);
    seed({ plugins: [installed, { ...memory, autoBind: true }] });
    const html = renderToStaticMarkup(<Bindings />);
    expect(html).not.toContain("使用 Memory");
    expect(html).toContain("Memory 已对所有任务生效");
  });
});

describe("会话绑定", () => {
  it("轮次进行中不能修改绑定", () => {
    seed({ ...online, plugins: [memory], sessions: { s: slice({ activeTurnId: "t1", session: { ...session, plugins: [] } }) } });
    const html = renderToStaticMarkup(<Bindings />);
    expect(html).toContain("这一轮结束后才能修改");
    expect(html).toMatch(/aria-label="使用 Memory"[^>]*disabled/);
  });

  it("绑定只有开关，没有代批选项；总管只能新建，不在这里绑定", () => {
    seed({ ...online, plugins: [installed, memory], sessions: { s: slice({ session: { ...session, plugins: [{ pluginId: "memory" }] } }) } });
    const html = renderToStaticMarkup(<Bindings />);
    expect(html).toMatch(/aria-label="使用 Memory"[^>]*checked/);
    expect(html).not.toContain("代批");
    expect(html).not.toContain("使用 Domo");
  });

  const provider: PluginInfo = {
    type: "PluginInfo", enabled: true, peer: true, status: "running",
    manifest: { ...superAgent, id: "remote-hand", name: "Remote hand", contributes: { workspaceProvider: true, peer: true } },
  };

  it("不列出工作区提供者；镜像会话只读说明工作区由它提供，没有解绑按钮", () => {
    const remote = { peerId: "peer-b", workspaceProvider: "remote-hand" };
    seed({ ...online, plugins: [memory, provider], sessions: { s: slice({ session: { ...session, remote } }) } });
    const html = renderToStaticMarkup(<Bindings />);
    expect(html).toContain('aria-label="使用 Memory"');
    expect(html).not.toContain("使用 Remote hand");
    expect(html).toContain("工作区由 Remote hand 提供");
    expect(html).not.toContain("解绑");
  });

  it("本机会话不显示工作区来源，也不列出工作区提供者", () => {
    seed({ ...online, plugins: [memory, provider], sessions: { s: slice({}) } });
    const html = renderToStaticMarkup(<Bindings />);
    expect(html).not.toContain("工作区由");
    expect(html).not.toContain("Remote hand");
  });
});

describe("审批", () => {
  const read: ToolItem = {
    type: "tool", id: "tool1", turnId: "t1", status: "pending", kind: "read", title: "读取测试配置", rawInput: null,
    locations: [{ path: "/repo/config.json" }], content: [],
  };
  const waiting = (item: ApprovalItem) => ({ s: slice({ items: [read, item], index: { tool1: 0, a1: 1 }, pendingRequests: ["a1"] }) });
  const composer = { current: null };
  const dock = (item: ApprovalItem) => {
    seed({ ...online, projects: [{ type: "Project", id: "p", deviceId: "d", name: "demo", path: "/repo" }], sessions: waiting(item) });
    return renderToStaticMarkup(<RequestDock sessionId="s" composer={composer} />);
  };

  it("没有上级判断时只等人，写明在哪台电脑的哪个项目里执行，只列出给定的选项", () => {
    const html = dock(approval);
    for (const text of ["等待你审批", "允许本次读取 config.json 吗？", "在 本机 上的 demo 里执行", "本次允许", "拒绝"]) expect(html).toContain(text);
    expect(html).not.toContain("判断");
    expect(html).not.toContain("本会话允许");
  });

  it("上级会话判断中仍可作答，交还后标记清除", () => {
    const html = dock({ ...approval, reviewingSession: "root" });
    for (const text of ["上级任务正在判断", "本次允许", "拒绝"]) expect(html).toContain(text);
    expect(dock(approval)).not.toContain("正在判断");
  });

  it("用委派 ID 也能选中要授权的那一项", () => {
    const ask = (id: string) => ({ type: "delegation" as const, id: "card-" + id, status: "pending" as const, task: "任务 " + id, notification: "none" as const,
      delegation: { type: "Delegation" as const, id, rootSessionId: "s", parentSessionId: "s", depth: 1, deviceId: "d", runtimeId: "r", projectId: "p",
        state: "queued" as const, revision: 0, permissionRequest: { parentMode: "auto" as const, requestedMode: "full-access" as const, harness: "pi" } } });
    seed({ ...online, sessions: { s: slice({ items: [ask("d1"), ask("d2")], index: { "card-d1": 0, "card-d2": 1 }, pendingRequests: ["card-d1", "card-d2"] }) } });
    // 静态渲染读的是初始状态。
    Object.assign(useApp.getInitialState(), { requestId: "d2" });
    expect(renderToStaticMarkup(<RequestDock sessionId="s" composer={composer} />)).toContain("第 2 件，共 2 件");
  });

  it("改动取审批自带的，没有时取工具里的；新文件单独标明", () => {
    const diff = (path: string, more = {}) => ({ type: "diff" as const, path, additions: 1, deletions: 0, truncated: false,
      hunks: [{ oldStart: 1, newStart: 1, oldText: "", newText: "x\n" }], ...more });
    const html = dock({ ...approval, diffs: [diff("/repo/a.ts"), diff("/repo/b.ts", { oldText: "" })] });
    expect(html.match(/新文件/g)).toHaveLength(1);
    expect(html).toMatch(/b\.ts.*新文件/);
    const state = waiting(approval);
    seed({ ...online, sessions: { s: { ...state.s, items: [{ ...read, content: [diff("/repo/c.ts")] }, approval] } } });
    expect(renderToStaticMarkup(<RequestDock sessionId="s" composer={composer} />)).toContain("c.ts");
  });

  it("说明总是允许会记住什么、对哪里生效；没给出范围时不猜，没给出规则时不显示", () => {
    const options: ApprovalItem["options"] = ["allowOnce", "allowAlways", "deny"];
    const rules = [{ type: "commandPrefix" as const, value: "npm test" }, { type: "host" as const, value: "a.dev" }];
    const html = dock({ ...approval, options, grant: { decision: "allowAlways", scope: "project", rules } });
    expect(html).toContain("选“总是允许”后不再询问：以「npm test」开头的命令、访问 a.dev。</p><p>对这个项目的所有任务有效。</p>");
    expect(dock({ ...approval, options, grant: { decision: "allowAlways", rules: [rules[0]!] } })).toMatch(/以「npm test」开头的命令。<\/p><\/div>/);
    expect(dock({ ...approval, options: ["allowOnce", "allowSession"], grant: { decision: "allowSession", scope: "session", rules: [],
      acceptEdits: true, directories: ["/data"] } })).toContain("选“本任务允许”后不再询问：修改文件、访问文件夹 /data。</p><p>只在这个任务里有效。</p>");
    expect(dock({ ...approval, options })).not.toContain("不再询问");
  });

  it("异步回答未获确认时显示答案和送达状态", () => {
    const item: QuestionItem = { type: "question", id: "q", turnId: "t", parentItemId: "tool", prompt: "?", options: [],
      multiSelect: false, allowFreeText: true, secret: false, status: "expired", submission: { answer: { selected: [], text: "蓝色" } } };
    const html = renderToStaticMarkup(<QuestionCard item={item} />);
    expect(html).toContain("不确定助手有没有收到这个回答");
    expect(html).toContain("蓝色");
    expect(html).not.toContain("已回答");
    expect(renderToStaticMarkup(<QuestionCard item={{ ...item, status: "pending" }} />)).toContain("已提交，等助手确认收到");
  });

  it("只在别的设备上作答时写明设备", () => {
    const peerIdentity = { type: "PeerIdentity" as const, peerId: "A", deviceId: "here", name: "Mac" };
    const answered = { ...approval, status: "answered" as const, decision: "allowOnce" as const, decidedBy: "user" as const };
    seed({ ...online, peerIdentity, sessions: waiting(answered) });
    const row = (answeredOn?: ApprovalItem["answeredOn"]) => renderToStaticMarkup(<ApprovalRow sessionId="s" item={{ ...answered, answeredOn }} />);
    expect(row({ deviceId: "b", name: "jasontan" })).toContain("已在 jasontan 上允许（本次）");
    expect(row({ name: "iPad" })).toContain("已在 iPad 上允许（本次）");
    for (const html of [row({ deviceId: "here", name: "Mac" }), row()]) expect(html).toContain("已允许（本次）");
    const question: QuestionItem = { type: "question", id: "q", turnId: "t1", parentItemId: "tool1", status: "answered", prompt: "?", options: [],
      multiSelect: false, allowFreeText: true, secret: false, answer: { selected: [], text: "ok" }, answeredOn: { deviceId: "b", name: "jasontan" } };
    expect(renderToStaticMarkup(<QuestionCard item={question} />)).toContain("已在 jasontan 上回答");
  });

  it("多件待处理时显示第几件，断线时整块禁用", () => {
    const second = { ...approval, id: "a2", prompt: "第二件" };
    const sessions = { s: slice({ items: [read, approval, second], index: { tool1: 0, a1: 1, a2: 2 }, pendingRequests: ["a1", "a2"] }) };
    seed({ ...online, sessions });
    const html = renderToStaticMarkup(<RequestDock sessionId="s" composer={composer} />);
    for (const text of ["第 1 件，共 2 件", "上一件", "下一件"]) expect(html).toContain(text);
    expect(html).toMatch(/<div hidden=""[^>]*>.*第二件/);
    expect(html).not.toContain("<fieldset disabled");
    seed({ ...online, sessions, connection: { status: "reconnecting" } as never });
    expect(renderToStaticMarkup(<RequestDock sessionId="s" composer={composer} />)).toContain('<fieldset disabled=""');
  });

  it("待处理时消息流里只留一行，不重复按钮", () => {
    seed({ ...online, sessions: waiting(approval) });
    const html = renderToStaticMarkup(<ApprovalRow item={approval} sessionId="s" />);
    expect(html).toContain("等你确认");
    expect(html).not.toContain("<button");
  });

  it("处理后写明允许了什么；由上级批准时显示上级会话标题和原因", () => {
    const root = { ...slice({}), id: "root", session: { ...session, id: "root", title: "Domo 协调" } };
    const answered = { ...approval, status: "answered" as const, decision: "allowOnce" as const };
    seed({ ...online, projects: [{ type: "Project", id: "p", deviceId: "d", name: "demo", path: "/repo" }], sessions: { ...waiting(answered), root } });
    const mine = renderToStaticMarkup(<ApprovalRow sessionId="s" item={answered} />);
    expect(mine).toContain("已允许（本次）");
    expect(mine).toMatch(/>config\.json</);
    const html = renderToStaticMarkup(<ApprovalRow sessionId="s" item={{
      ...answered, decidedBy: "agent", decidedByAgent: { sessionId: "root", reason: "只读测试配置，在任务范围内。" },
    }} />);
    expect(html).toMatch(/<button[^>]*>由 Domo 协调 批准<\/button>/);
    expect(html).toContain("只读测试配置，在任务范围内。");
  });

  it("上级会话不在列表里时用通用名称", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalRow sessionId="s" item={{
      ...approval, status: "answered", decision: "allowOnce", decidedBy: "agent", decidedByAgent: { sessionId: "gone", reason: "在范围内。" },
    }} />);
    expect(html).toContain("由 上级任务 批准");
  });
});

describe("插件活动", () => {
  const activity: PluginActivityItem = {
    type: "pluginActivity", id: "p1", turnId: "t1", pluginId: "super-agent", phase: "turnEnding", status: "running", message: "正在写回",
  };

  it("一行显示插件名、阶段、状态和最新进度", () => {
    seed({ ...online, sessions: { s: slice({}) } });
    const html = renderToStaticMarkup(<PluginActivityRow sessionId="s" item={activity} />);
    expect(html).toContain("Domo · 这一轮结束时 · 进行中 · 正在写回");
  });

  it("没有进度文字时只到状态；插件未安装时显示插件 ID", () => {
    seed({ plugins: [], sessions: { s: slice({}) } });
    const html = renderToStaticMarkup(<PluginActivityRow sessionId="s" item={{ ...activity, phase: "prepare", status: "failed", message: undefined }} />);
    expect(html).toContain("super-agent · 准备工作文件夹 · 失败");
    expect(html).not.toContain("· 失败 ·");
  });
});

describe("插件唤醒轮", () => {
  const message: UserMessageItem = { type: "userMessage", id: "u", turnId: "wake", status: "completed", text: "请判断审批 a1。" };

  it("显示为插件唤醒，不画成用户气泡", () => {
    seed({ ...online, sessions: { s: slice({ items: [message], pluginTurns: { wake: { pluginId: "super-agent", runId: "run" } } }) } });
    const html = renderToStaticMarkup(<MessageEntry item={message} sessionId="s" />);
    expect(html).toContain("由插件 Domo 唤醒");
    expect(html).toContain("请判断审批 a1。");
    expect(html).not.toContain("bg-mine");
  });

  it("用户输入照常是气泡", () => {
    seed({ ...online, sessions: { s: slice({}) } });
    const html = renderToStaticMarkup(<MessageEntry item={message} sessionId="s" />);
    expect(html).not.toContain("唤醒");
    expect(html).toContain("bg-mine");
  });
});

describe("Domo 派出的任务等你处理", () => {
  const boss: Session = { ...session, id: "boss", title: "Domo", plugins: [{ pluginId: "super-agent" }] };
  const from = (sessionId: string) => ({ delegatedFrom: { sessionId, delegationId: "d" } });
  const question: QuestionItem = {
    type: "question", id: "q", turnId: "t1", parentItemId: "tool1", status: "pending", prompt: "先发哪版？", options: [], multiSelect: false, allowFreeText: true, secret: false,
  };
  const ask = (item: ApprovalItem | QuestionItem) => ({ items: [item], index: { [item.id]: 0 }, pendingRequests: [item.id] });
  const show = (tasks: Record<string, Partial<Session> & { slice?: Partial<SessionSlice> }>) => {
    seed({ ...online, sessions: {
      boss: { ...slice({ session: boss }), id: "boss" },
      ...Object.fromEntries(Object.entries(tasks).map(([id, { slice: patch, ...extra }]) => [id, { ...slice({ session: { ...session, id, title: "任务 " + id, ...extra }, ...patch }), id }])),
    } as AppState["sessions"] });
    useApp.getInitialState().sessionOrder = ["boss", ...Object.keys(tasks)];
    return renderToStaticMarkup(<DispatchedDock agentId="boss" />);
  };

  it("批准直接在卡片上处理，隔几层派出的也算，不写快捷键", () => {
    const html = show({ a: from("boss"), b: { ...from("a"), slice: ask(approval) } });
    expect(html).toContain("任务 b");
    expect(html).toContain("本次允许");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("去处理");
  });

  it("提问去那个任务里答，几件时写第几件", () => {
    const html = show({ a: { ...from("boss"), slice: ask(question) }, b: { ...from("boss"), slice: ask(approval) } });
    for (const text of ["等你回答", "先发哪版？", "去处理", "第 1 件，共 2 件"]) expect(html).toContain(text);
  });

  it("没有要处理的、不是它派出的和自己的审批都不显示", () => {
    expect(show({ a: from("boss"), b: { slice: ask(approval) }, topic: { topicOf: "boss", slice: ask(approval) } })).toBe("");
    expect(show({ a: { ...from("boss"), slice: ask({ ...approval, reviewingSession: "boss" }) } })).toBe("");
  });
});
