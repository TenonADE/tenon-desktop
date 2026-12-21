// 插件相关界面的静态渲染测试。服务端渲染读取 store 的初始状态，所以用 seed 改写初始状态，测完还原。
import type { ApprovalItem, PluginInfo, PluginManifest, Session, UserMessageItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { useApp, type AppState } from "@/state/store";
import { Composer } from "./composer";
import { SessionPlugins } from "./settings/session-settings";
import { Contributions, PluginPanel } from "./settings/plugin-panel";
import { ApprovalCard } from "./thread/approval-card";
import { MessageEntry } from "./thread/message-entry";

const initial = { ...useApp.getInitialState() };
const seed = (patch: Partial<AppState>) => Object.assign(useApp.getInitialState(), patch);
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const superAgent: PluginManifest = {
  id: "super-agent", name: "Super agent", version: "0.1.0", api: 1, entry: "dist/main.mjs",
  contributes: {
    approvalReview: true,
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
    for (const text of ["审批判断", "向绑定会话发消息", "会话工具 approve", "代用户允许一次该审批。", "视图「注意力队列」", "崩溃后不自动重启"]) {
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
  const controls = ["从目录安装", "重试", "移除", 'aria-label="启用"', 'aria-label="跨机通道"'];

  it("本机可以安装、启停、重试、移除和开跨机通道", () => {
    seed({ ...online, host: null, plugins: [installed, remoteHand] });
    const html = renderToStaticMarkup(<PluginPanel />);
    for (const text of controls) expect(html).toContain(text);
  });

  it("连远端主机时只读：列表和状态照常，没有安装、启停、重试、跨机开关和移除", () => {
    seed({ ...online, host: { id: "b-host", name: "B" }, plugins: [installed, remoteHand] });
    const html = renderToStaticMarkup(<PluginPanel />);
    expect(html).toContain("插件只能在该主机本机上安装和启停");
    for (const text of ["Super agent", "运行中", "Remote hand", "失败", "进程退出", "跨机通道已关闭"]) expect(html).toContain(text);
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

  it("已绑定的 super agent 类插件显示代批开关，默认关闭", () => {
    seed({ ...online, sessions: { s: slice({ session: { ...session, plugins: [{ pluginId: "super-agent", autoApprove: false }] } }) } });
    const html = renderToStaticMarkup(<SessionPlugins sessionId="s" onChanged={() => {}} />);
    const toggle = html.match(/<input[^>]*aria-label="代批"[^>]*>/)?.[0];
    expect(toggle).toBeDefined();
    expect(toggle).not.toContain("checked");
    expect(toggle).not.toContain("disabled");
  });
});

describe("审批卡", () => {
  it("没有插件判断时只等人", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalCard item={approval} sessionId="s" />);
    expect(html).toContain("等待你审批");
    expect(html).not.toContain("判断中");
  });

  it("插件判断中仍可作答", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalCard item={{ ...approval, reviewingPlugin: "super-agent" }} sessionId="s" />);
    expect(html).toContain("Super agent 判断中");
    expect(html).toContain("本次允许");
    expect(html).toContain("拒绝");
  });

  it("由插件代批时显示插件和原因", () => {
    seed(online);
    const html = renderToStaticMarkup(<ApprovalCard sessionId="s" item={{
      ...approval, status: "answered", decision: "allowOnce", decidedBy: "plugin",
      decidedByPlugin: { pluginId: "super-agent", reason: "只读测试配置，在任务范围内。" },
    }} />);
    expect(html).toContain("由 Super agent 代批");
    expect(html).toContain("只读测试配置，在任务范围内。");
    expect(html).not.toContain("判断中");
  });
});

describe("插件唤醒轮", () => {
  const message: UserMessageItem = { type: "userMessage", id: "u", turnId: "wake", status: "completed", text: "请判断审批 a1。" };

  it("显示为插件唤醒，不画成用户气泡", () => {
    seed({ ...online, sessions: { s: slice({ pluginTurns: { wake: { pluginId: "super-agent", runId: "run" } } }) } });
    const html = renderToStaticMarkup(<MessageEntry item={message} sessionId="s" />);
    expect(html).toContain("Super agent 唤醒");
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
