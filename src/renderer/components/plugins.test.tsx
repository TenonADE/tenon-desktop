// 插件相关界面的静态渲染测试。服务端渲染读取 store 的初始状态，所以用 seed 改写初始状态，测完还原。
import type { ApprovalItem, PluginActivityItem, PluginInfo, PluginManifest, Session, UserMessageItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { useApp, type AppState } from "@/state/store";
import { Composer } from "./composer";
import { SessionPlugins } from "./settings/session-settings";
import { Contributions, PluginPanel } from "./settings/plugin-panel";
import { ApprovalCard } from "./thread/approval-card";
import { MessageEntry } from "./thread/message-entry";
import { PluginActivityRow } from "./thread/misc-entries";

const initial = { ...useApp.getInitialState() };
const seed = (patch: Partial<AppState>) => Object.assign(useApp.getInitialState(), patch);
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const superAgent: PluginManifest = {
  id: "super-agent", name: "Super agent", version: "0.1.0", api: 1, entry: "dist/main.mjs",
  contributes: {
    coordinator: true,
    sessionMessages: true,
    session: { tools: [{ name: "approve", description: "代用户允许一次该审批。", inputSchema: { type: "object" } }] },
    view: { title: "注意力队列" },
  },
};
const installed: PluginInfo = { type: "PluginInfo", manifest: superAgent, enabled: true, peer: false, status: "running" };
const session: Session = {
  type: "Session", id: "s", projectId: "p", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {},
};
const slice = (patch: Partial<SessionSlice>): SessionSlice => ({ ...emptySlice("s"), session, runStarted: true, ...patch });
const online = { connection: { status: "open" as const }, plugins: [installed] };

const approval: ApprovalItem = {
  type: "approval", id: "a1", turnId: "t1", parentItemId: "tool1", status: "pending",
  prompt: "允许本次读取 config.json 吗？", options: ["allowOnce", "deny"],
};

describe("安装预览", () => {
  it("列出清单的全部贡献", () => {
    const html = renderToStaticMarkup(<Contributions manifest={superAgent} />);
    for (const text of ["协调角色", "向绑定任务发消息", "任务工具 approve", "代用户允许一次该审批。", "视图「注意力队列」", "崩溃后不自动重启"]) {
      expect(html).toContain(text);
    }
  });
});

describe("插件入口", () => {
  it("未协商 plugins 时新会话不显示插件选择，协商后显示", () => {
    seed({ plugins: [installed], features: { ...initial.features, plugins: false } });
    expect(renderToStaticMarkup(<Composer />)).not.toContain(">插件<");
    seed({ features: { ...initial.features, plugins: true } });
    expect(renderToStaticMarkup(<Composer />)).toContain(">插件<");
  });
});

describe("插件页", () => {
  const remoteHand: PluginInfo = {
    type: "PluginInfo", enabled: true, peer: false, status: "failed", error: "进程退出",
    manifest: { ...superAgent, id: "remote-hand", name: "Remote hand", contributes: { peer: true } },
  };
  const controls = ["从目录安装", "重试", "移除", 'aria-label="启用"', 'aria-label="跨电脑通道"'];

  it("本机可以安装、启停、重试、移除和开跨电脑通道", () => {
    seed({ ...online, host: null, plugins: [installed, remoteHand] });
    const html = renderToStaticMarkup(<PluginPanel />);
    for (const text of controls) expect(html).toContain(text);
  });

  it("连远端主机时只读：列表和状态照常，没有安装、启停、重试、跨机开关和移除", () => {
    seed({ ...online, host: { id: "b-host", name: "B" }, plugins: [installed, remoteHand] });
    const html = renderToStaticMarkup(<PluginPanel />);
    expect(html).toContain("插件只能在该电脑上安装和启停");
    for (const text of ["Super agent", "运行中", "Remote hand", "失败", "进程退出", "跨电脑通道已关闭"]) expect(html).toContain(text);
    for (const text of controls) expect(html).not.toContain(text);
  });
});

describe("会话绑定", () => {
  it("轮次进行中不能修改绑定", () => {
    seed({ ...online, sessions: { s: slice({ activeTurnId: "t1", session: { ...session, plugins: [] } }) } });
    const html = renderToStaticMarkup(<SessionPlugins sessionId="s" onChanged={() => {}} />);
    expect(html).toContain("这一轮结束后才能修改");
    expect(html).toMatch(/aria-label="绑定 Super agent"[^>]*disabled/);
  });

  it("绑定只有开关，没有代批选项", () => {
    seed({ ...online, sessions: { s: slice({ session: { ...session, plugins: [{ pluginId: "super-agent" }] } }) } });
    const html = renderToStaticMarkup(<SessionPlugins sessionId="s" onChanged={() => {}} />);
    expect(html).toMatch(/aria-label="绑定 Super agent"[^>]*checked/);
    expect(html).not.toContain("代批");
  });

  const provider: PluginInfo = {
    type: "PluginInfo", enabled: true, peer: true, status: "running",
    manifest: { ...superAgent, id: "remote-hand", name: "Remote hand", contributes: { workspaceProvider: true, peer: true } },
  };

  it("不列出工作区提供者；镜像会话只读说明工作区由它提供，没有解绑按钮", () => {
    const remote = { peerId: "peer-b", workspaceProvider: "remote-hand" };
    seed({ ...online, plugins: [installed, provider], sessions: { s: slice({ session: { ...session, remote } }) } });
    const html = renderToStaticMarkup(<SessionPlugins sessionId="s" onChanged={() => {}} />);
    expect(html).toContain('aria-label="绑定 Super agent"');
    expect(html).not.toContain("绑定 Remote hand");
    expect(html).toContain("工作区由 Remote hand 提供");
    expect(html).not.toContain("解绑");
  });

  it("本机会话不显示工作区来源，也不列出工作区提供者", () => {
    seed({ ...online, plugins: [installed, provider], sessions: { s: slice({}) } });
    const html = renderToStaticMarkup(<SessionPlugins sessionId="s" onChanged={() => {}} />);
    expect(html).not.toContain("工作区由");
    expect(html).not.toContain("Remote hand");
  });
});

describe("审批卡", () => {
  const parent = { s: slice({}), root: { ...slice({}), id: "root", session: { ...session, id: "root", title: "Super agent 协调" } } };

  it("没有上级判断时只等人", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalCard item={approval} sessionId="s" />);
    expect(html).toContain("等待你审批");
    expect(html).not.toContain("判断");
  });

  it("上级会话判断中仍可作答", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalCard item={{ ...approval, reviewingSession: "root" }} sessionId="s" />);
    expect(html).toContain("上级任务正在判断");
    expect(html).toContain("本次允许");
    expect(html).toContain("拒绝");
  });

  it("上级交还（escalate）后清除判断中标记，照常待人处理", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalCard item={approval} sessionId="s" />);
    expect(html).toContain("等待你审批");
    expect(html).toContain("本次允许");
    expect(html).not.toContain("正在判断");
  });

  it("由上级批准时显示上级会话标题和原因，其他会话的审批不受影响", () => {
    seed({ ...online, sessions: parent });
    const html = renderToStaticMarkup(<ApprovalCard sessionId="s" item={{
      ...approval, status: "answered", decision: "allowOnce", decidedBy: "agent",
      decidedByAgent: { sessionId: "root", reason: "只读测试配置，在任务范围内。" },
    }} />);
    expect(html).toMatch(/<button[^>]*>由 Super agent 协调 批准<\/button>/);
    expect(html).toContain("只读测试配置，在任务范围内。");
    expect(html).not.toContain("判断");
  });

  it("上级会话不在列表里时用通用名称", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalCard sessionId="s" item={{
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
    seed(online);
    const html = renderToStaticMarkup(<PluginActivityRow item={activity} />);
    expect(html).toContain("Super agent · 轮次结束前 · 进行中 · 正在写回");
  });

  it("没有进度文字时只到状态；插件未安装时显示插件 ID", () => {
    seed({ plugins: [] });
    const html = renderToStaticMarkup(<PluginActivityRow item={{ ...activity, phase: "prepare", status: "failed", message: undefined }} />);
    expect(html).toContain("super-agent · 准备工作区 · 失败");
    expect(html).not.toContain("· 失败 ·");
  });
});

describe("插件唤醒轮", () => {
  const message: UserMessageItem = { type: "userMessage", id: "u", turnId: "wake", status: "completed", text: "请判断审批 a1。" };

  it("显示为插件唤醒，不画成用户气泡", () => {
    seed({ ...online, sessions: { s: slice({ pluginTurns: { wake: { pluginId: "super-agent", runId: "run" } } }) } });
    const html = renderToStaticMarkup(<MessageEntry item={message} sessionId="s" />);
    expect(html).toContain("由插件 Super agent 唤醒");
    expect(html).toContain("请判断审批 a1。");
    expect(html).not.toContain("rounded-xl bg-hover");
  });

  it("用户输入照常是气泡", () => {
    seed({ ...online, sessions: { s: slice({}) } });
    const html = renderToStaticMarkup(<MessageEntry item={message} sessionId="s" />);
    expect(html).not.toContain("唤醒");
    expect(html).toContain("rounded-xl bg-hover");
  });
});
