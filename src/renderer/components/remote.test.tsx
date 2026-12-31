// 远端 Run 相关界面的静态渲染测试：会话标题、按机器分段、交接入口、新会话的远端选择和唤醒轮 token。
import type { RemoteRuntime, Runtime, Session, UserMessageItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { createHost, useApp, type AppState, type HostState } from "@/state/store";
import { Composer } from "./composer";
import { RemotePill } from "./remote-pill";
import { RemoteAssistants } from "./settings/remote-assistants";
import { Where } from "./thread/request-dock";
import { DelegatedFrom } from "./thread/delegation-entries";
import { TopicProposal, TopicResult } from "./thread/topic-entries";
import { MessageEntry } from "./thread/message-entry";
import { TurnEnd } from "./thread/turn-end";

const initial = { ...useApp.getInitialState() };
const seed = ({ sessions, selectedId, draft, ...host }: Partial<HostState> & Partial<Pick<AppState, "sessions" | "selectedId" | "draft">>) => {
  const state = useApp.getInitialState();
  const { hostId } = draft ?? state.draft;
  state.hosts = { ...state.hosts, [hostId]: { ...state.hosts.local, ...host, id: hostId } };
  if (sessions) state.sessions = sessions;
  if (selectedId !== undefined) state.selectedId = selectedId;
  if (draft) state.draft = draft;
};
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const PEER = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
const remote = { peerId: PEER };
const runtime: Runtime = {
  type: "Runtime", id: "mbp:codex:default", deviceId: "MacBook", harness: "codex", accountId: "default", models: [],
  capabilities: {
    resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
    subSessions: true, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: true, fork: false,
    contextCompaction: false, imageInput: false, permissionModes: ["auto"],
  },
};
const local: Runtime = { ...runtime, id: "a:claude:personal", deviceId: "a", harness: "claude", accountId: "personal" };
const remoteRuntimes: RemoteRuntime[] = [{ peerId: PEER, name: "MacBook", runtime, access: "full", remoteExecution: true, remoteExecutionEnabled: true }];
const session: Session = {
  type: "Session", id: "s", projectId: "p", runtimeId: runtime.id, kind: "main", readOnly: false, canDelegate: true, config: {}, remote,
};
const slice = (patch: Partial<SessionSlice>): SessionSlice => ({ ...emptySlice("s"), session, ...patch });
const online = { connection: { status: "open" as const }, runtimes: [local], remoteRuntimes };
const message: UserMessageItem = { type: "userMessage", id: "u", turnId: "t2", status: "completed", text: "补测试" };

it("权限按钮同时写明这一档和自动批准，不能选档的 Agent 也能开关自动批准", () => {
  const capabilities = { ...local.capabilities, permissionModes: ["approval-required" as const, "full-access" as const] };
  const show = (patch: Partial<Session>, runtimes = [{ ...local, capabilities }]) => {
    seed({ ...online, runtimes, selectedId: "s", sessions: { s: slice({ session: { ...session, remote: undefined, runtimeId: local.id, ...patch } }) } });
    return renderToStaticMarkup(<Composer />);
  };
  const config = { permissionMode: "full-access" as const };
  expect(show({ config })).toContain('aria-label="完全访问"');
  expect(show({ config, unattended: true })).toContain('aria-label="完全访问 · 自动批准"');
  expect(show({ unattended: true }, [{ ...local, capabilities: { ...capabilities, permissionModes: [] } }])).toContain('aria-label="权限 · 自动批准"');
});

describe("在其他电脑上运行的会话", () => {
  it("标题处标明在哪台电脑上运行，Runtime 按远端目录取名", () => {
    seed({ ...online, selectedId: "s", sessions: { s: slice({ runStarted: true, runPeers: { run: { peerId: PEER, runtimeId: runtime.id } } }) } });
    expect(renderToStaticMarkup(<RemotePill sessionId="s" />)).toContain("在 MacBook 上运行");
    expect(renderToStaticMarkup(<Composer />)).toContain(">Codex</span>");
  });

  it("交回本机后不再标明；普通会话也不标", () => {
    seed({ ...online, selectedId: "s", sessions: { s: slice({ runStarted: true, session: { ...session, remote: undefined }, runPeers: { run: { peerId: PEER, runtimeId: runtime.id } } }) } });
    expect(renderToStaticMarkup(<RemotePill sessionId="s" />)).toBe("");
    seed({ sessions: { s: slice({ session: { ...session, remote: undefined } }) } });
    expect(renderToStaticMarkup(<RemotePill sessionId="s" />)).toBe("");
  });

  it("换了机器的那一轮前标出这一段在哪跑", () => {
    seed({ ...online, sessions: { s: slice({ placeChanges: { t2: PEER, t3: null } }) } });
    expect(renderToStaticMarkup(<MessageEntry item={message} sessionId="s" />)).toContain("以下在 MacBook 上运行");
    expect(renderToStaticMarkup(<MessageEntry item={{ ...message, origin: { kind: "session", sessionId: "s" } }} sessionId="s" />)).toContain("以下在 MacBook 上运行");
    expect(renderToStaticMarkup(<MessageEntry item={{ ...message, turnId: "t3" }} sessionId="s" />)).toContain("以下回到本机运行");
    expect(renderToStaticMarkup(<MessageEntry item={{ ...message, turnId: "t4" }} sessionId="s" />)).not.toContain("以下");
  });
});

it("一轮因登录失效失败时，写明去运行它的电脑登录；在本机运行的不变", () => {
  const end = (remoteRun?: { peerId: string; runtimeId: string }) => renderToStaticMarkup(<TurnEnd sessionId="s" item={{
    type: "turnEnd", id: "e", turnId: "t", end: { status: "failed", error: { kind: "authentication_failed" }, ...(remoteRun && { remote: remoteRun }) },
  }} />);
  // 会话已换回本机的 Agent，旧的一轮仍写当时那台。
  seed({ ...online, sessions: { s: slice({ session: { ...session, remote: undefined, runtimeId: local.id } }) } });
  expect(end({ peerId: PEER, runtimeId: runtime.id })).toContain("登录已失效，请到 MacBook 上重新登录 Codex");
  expect(end()).toContain("登录已失效，请在终端重新登录");
});

describe("用其他电脑上的 Agent", () => {
  const features = { ...initial.hosts.local.features, remoteRun: true };

  it("输入框和审批写项目所在的电脑", () => {
    seed({ ...online, name: "studio", features, selectedId: "s", sessions: { s: slice({}) } });
    expect(renderToStaticMarkup(<Composer />)).toContain('aria-label="电脑：studio"');
    expect(renderToStaticMarkup(<Where sessionId="s" />)).toContain("在 studio 上执行");
  });

  it("新会话不要求项目；那台电脑上没登录或离线时说明原因", () => {
    const draft = { hostId: "local", projectId: null, runtimeId: runtime.id, remote: { peerId: PEER } };
    seed({ ...online, features, draft });
    expect(renderToStaticMarkup(<Composer />)).toContain("Codex · MacBook");
    seed({ remoteRuntimes: [{ ...remoteRuntimes[0]!, runtime: { ...runtime, discoveryStatus: "not-logged-in" } }] });
    expect(renderToStaticMarkup(<Composer />)).toContain("请到 MacBook 上登录 Codex");
    seed({ remoteRuntimes: [{ ...remoteRuntimes[0]!, runtime: { ...runtime, discoveryStatus: "not-installed" } }] });
    expect(renderToStaticMarkup(<Composer />)).toContain("请到 MacBook 上安装并登录 Codex");
    seed({ remoteRuntimes: [{ ...remoteRuntimes[0]!, runtime: { ...runtime, discoveryStatus: "failed" } }] });
    expect(renderToStaticMarkup(<Composer />)).not.toContain("登录 Codex");
    seed({ remoteRuntimes: [], remoteRuntimesLoaded: true, peers: [{ type: "PeerTarget", peerId: PEER, deviceId: "MacBook", name: "MacBook", state: "offline", outboundEnabled: true }] });
    expect(renderToStaticMarkup(<Composer />)).toContain("MacBook 离线了，或不再提供选好的 Agent");
  });

  it("设置里按电脑列出支持的 Agent；离线、权限不够说明原因，在别的电脑上只能看", () => {
    const peer = { type: "PeerTarget" as const, peerId: PEER, deviceId: "MacBook", name: "MacBook", state: "online" as const, outboundEnabled: true };
    const render = (patch: Partial<HostState>) => {
      seed({ ...online, features, peers: [peer], ...patch });
      return renderToStaticMarkup(<RemoteAssistants host={{ ...useApp.getInitialState().hosts.local, ...patch }} />);
    };
    const on = render({});
    expect(on).toContain("Codex");
    expect(on).toContain('checked=""');
    expect(on).not.toContain('disabled=""');
    expect(render({ remoteRuntimes: [{ ...remoteRuntimes[0]!, remoteExecution: false }] })).toBe("");
    const collaborate = render({ remoteRuntimes: [{ ...remoteRuntimes[0]!, access: "collaborate", remoteExecutionEnabled: false }] });
    expect(collaborate).toContain("要对方给完全权限才能用");
    expect(collaborate).toContain('disabled=""');
    const offline = render({ peers: [{ ...peer, state: "offline" }], remoteRuntimes: [] });
    expect(offline).toContain("MacBook");
    expect(offline).toContain("离线");
    const elsewhere = render({ id: "b", name: "studio" });
    expect(elsewhere).toContain('disabled=""');
    expect(elsewhere).toContain("只能在 studio 上修改");
  });
});

describe("唤醒轮", () => {
  it("已建话题保留打开入口，仅首句明确未发出时可重发", () => {
    seed({ ...online, sessions: { s: slice({}) } });
    const render = (firstMessageStatus?: "failed" | "unconfirmed") => renderToStaticMarkup(
      <TopicProposal sessionId="s" item={{ type: "topicProposal", id: "p", turnId: "t", status: "completed",
        topics: [{ id: "a", title: "发布", message: "确认时间", toDecide: "何时发布", topicSessionId: "child", firstMessageStatus }] }} />,
    );
    expect(render("failed")).toContain("话题已建好，第一句没发出去");
    expect(render("failed")).toContain("重发");
    expect(render("unconfirmed")).toContain("不确定第一句有没有送到");
    expect(render("unconfirmed")).not.toContain("重发");
    expect(render()).toContain("已开始");
    expect(render()).not.toContain("重发");
  });

  it("主对话没有交回回执时不承诺继续投递", () => {
    const item = { type: "topicResult", id: "r", status: "completed", topicSessionId: "topic", mainSessionId: "s",
      revision: 1, conclusion: "采用甲", recordPath: "/record", noEvidenceReason: "无" } as const;
    seed({ sessions: { s: slice({ items: [item] }) } });
    expect(renderToStaticMarkup(<TopicResult sessionId="s" item={item} />)).toContain("主对话尚未确认收到");
    expect(renderToStaticMarkup(<TopicResult sessionId="s" item={{ ...item, deliveredToTurnId: "t" }} />)).toContain("主对话已收到");
  });

  it("同一轮里按消息来源显示插件、子任务审批和其他会话，用户仍有自己的气泡", () => {
    const render = (origin?: UserMessageItem["origin"]) => {
      const item = { ...message, id: "later", origin };
      seed({ sessions: { s: slice({ items: [message, item] }) } });
      return renderToStaticMarkup(<MessageEntry item={item} sessionId="s" />);
    };
    expect(render()).toContain("bg-mine");
    for (const [origin, label] of [
      [{ kind: "plugin", pluginId: "probe" }, "插件 probe"],
      [{ kind: "delegation", delegationId: "d" }, "委派的任务请求批准"],
      [{ kind: "session", sessionId: "parent" }, "来自其他对话"],
      [{ kind: "session", sessionId: "s" }, "来自“未命名对话”"],
    ] as const) {
      const html = render(origin);
      expect(html).toContain(label);
      expect(html).toContain("补测试");
      expect(html).not.toContain("bg-mine");
    }
  });

  it("派出的任务首句、带 replyFrom 的消息和子 Agent 任务显示为来源卡，用户后续消息仍是自己的气泡", () => {
    const parent = { ...session, id: "p", title: "并行跑基准" };
    const first: UserMessageItem = { ...message, id: "u1", text: "跑一遍基准" };
    const second: UserMessageItem = { ...message, id: "u2", text: "顺便看下内存" };

    // delegatedFrom：第一句画成来源卡（保留交办标题和跳转），顶部胶囊不重复显示；用户自己说的第二句仍是气泡。
    seed({
      sessions: {
        p: slice({ session: parent }),
        s: slice({ session: { ...session, delegatedFrom: { sessionId: "p", delegationId: "d1" } }, items: [first, second] }),
      },
    });
    expect(renderToStaticMarkup(<DelegatedFrom sessionId="s" />)).toBe("");
    const delegatedFirst = renderToStaticMarkup(<MessageEntry item={first} sessionId="s" />);
    expect(delegatedFirst).toContain("来自“并行跑基准”的委派");
    expect(delegatedFirst).toContain("跑一遍基准");
    expect(delegatedFirst).not.toContain("bg-mine");
    const userFollowUp = renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />);
    expect(userFollowUp).toContain("bg-mine");
    expect(userFollowUp).toContain("顺便看下内存");

    // 还没收到首句时，顶部交办胶囊仍兜底显示。
    seed({
      sessions: {
        p: slice({ session: parent }),
        s: slice({ session: { ...session, delegatedFrom: { sessionId: "p", delegationId: "d1" } }, items: [] }),
      },
    });
    expect(renderToStaticMarkup(<DelegatedFrom sessionId="s" />)).toContain("来自“并行跑基准”的委派");

    // 跨电脑 delegatedFrom 写明发起电脑并保留点击回到发起对话的提示。
    seed({
      sessions: {
        s: slice({ session: { ...session, delegatedFrom: { sessionId: "remote-parent", delegationId: "d2", peerId: PEER, deviceId: "a-host" } }, items: [first] }),
      },
    });
    expect(renderToStaticMarkup(<MessageEntry item={first} sessionId="s" />)).toContain("来自 a-host 的委派，点击回到发起的对话");

    // 已知那台电脑上的对话时写明电脑和标题，后来补的话也一样；别的电脑上 ID 相同的不算。
    const from = { sessionId: "remote-parent", delegationId: "d2", peerId: PEER, deviceId: "a-host" };
    const more: UserMessageItem = { ...message, id: "u3", text: "再查一次", origin: { kind: "session", sessionId: "remote-parent", remote: true } };
    const render = (hostId: string) => {
      seed({
        sessions: {
          "remote-parent": slice({ hostId, session: { ...parent, id: "remote-parent" } }),
          s: slice({ session: { ...session, delegatedFrom: from }, items: [first, more] }),
        },
      });
      useApp.getInitialState().hosts[PEER] = createHost({ id: PEER, name: "MacBook" });
      return [first, more].map((item) => renderToStaticMarkup(<MessageEntry item={item} sessionId="s" />));
    };
    for (const html of render(PEER)) expect(html).toContain("来自 MacBook 上“并行跑基准”的委派");
    for (const html of render("other")) expect(html).toContain("来自 MacBook 的委派，点击回到发起的对话");

    // replyFrom（如话题首句或代回复）画成来源卡。
    const replied: UserMessageItem = { ...first, replyFrom: "p" };
    seed({ sessions: { p: slice({ session: parent }), s: slice({ items: [replied, second] }) } });
    const replyHtml = renderToStaticMarkup(<MessageEntry item={replied} sessionId="s" />);
    expect(replyHtml).toContain("来自“并行跑基准”");
    expect(replyHtml).not.toContain("bg-mine");
    expect(renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />)).toContain("bg-mine");

    // 只读子 Agent 对话里全部由上级写出，不画成用户气泡。
    seed({
      sessions: {
        p: slice({ session: parent }),
        s: slice({ session: { ...session, readOnly: true, parentSessionId: "p" }, items: [first, second] }),
      },
    });
    expect(renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />)).toContain("来自“并行跑基准”");
    expect(renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />)).not.toContain("bg-mine");
  });

  it("来源卡（交办首句与带 origin 的输入）都显示时间、附件、本机引用、远端引用和 data-reveal", () => {
    const parent = { ...session, id: "p", title: "并行跑基准" };
    const refSession = { ...session, id: "r1", title: "性能基线已改名" };
    const startedAt = new Date(2026, 0, 1, 9, 5).getTime();
    const rich: UserMessageItem = {
      type: "userMessage", id: "u-rich", turnId: "t2", status: "completed", text: "对照附件检查回归",
      attachments: [{ id: "att-1", name: "report.txt", mimeType: "text/plain", size: 2048 }],
      references: ["r1"], referenceTitles: { r1: "性能基线" },
      remoteReferences: [{ peerId: PEER, sessionId: "remote-1", title: "远端基准" }],
    };

    const assertRich = (html: string) => {
      expect(html).toContain('data-reveal="u-rich"');
      expect(html).toContain("<time");
      expect(html).toContain("09:05");
      expect(html).toContain('aria-label="附件"');
      expect(html).toContain("report.txt");
      expect(html).toContain("@性能基线");
      expect(html).not.toContain("@性能基线已改名");
      expect(html).toContain("@远端基准 · MacBook");
      expect(html).toContain("对照附件检查回归");
      expect(html).not.toContain("bg-mine");
    };

    seed({
      ...online,
      sessions: {
        p: slice({ session: parent }),
        r1: slice({ session: refSession }),
        s: slice({
          session: { ...session, delegatedFrom: { sessionId: "p", delegationId: "d1" } },
          items: [rich],
          turnTimes: { t2: { startedAt } },
        }),
      },
    });
    useApp.getInitialState().hosts[PEER] = createHost({ id: PEER, name: "MacBook" });
    const delegatedHtml = renderToStaticMarkup(<MessageEntry item={rich} sessionId="s" />);
    expect(delegatedHtml).toContain("来自“并行跑基准”的委派");
    assertRich(delegatedHtml);

    const injected: UserMessageItem = { ...rich, origin: { kind: "session", sessionId: "p" } };
    seed({
      ...online,
      sessions: {
        p: slice({ session: parent }),
        r1: slice({ session: refSession }),
        s: slice({ items: [injected], turnTimes: { t2: { startedAt } } }),
      },
    });
    useApp.getInitialState().hosts[PEER] = createHost({ id: PEER, name: "MacBook" });
    const chatInputHtml = renderToStaticMarkup(<MessageEntry item={injected} sessionId="s" />);
    expect(chatInputHtml).toContain("来自“并行跑基准”");
    assertRich(chatInputHtml);
  });

  it("显示本轮 token；从快照恢复、没有逐帧用量时不显示", () => {
    const wake = { ...message, turnId: "w" };
    seed({
      ...online,
      sessions: { s: slice({ items: [wake], pluginTurns: { w: { pluginId: "super-agent", runId: "run", base: { inputTokens: 12_000, outputTokens: 800 }, tokens: { inputTokens: 3400, outputTokens: 150 } } } }) },
    });
    expect(renderToStaticMarkup(<MessageEntry item={wake} sessionId="s" />)).toContain("这一轮输入 3.4k · 输出 150 token");
    seed({ sessions: { s: slice({ items: [wake], pluginTurns: { w: { pluginId: "super-agent", runId: "run" } } }) } });
    expect(renderToStaticMarkup(<MessageEntry item={wake} sessionId="s" />)).not.toContain("本轮");
  });
});
