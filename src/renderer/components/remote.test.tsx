// 远端 Run 相关界面的静态渲染测试：镜像会话标题、按机器分段、交接入口、新会话的远端选择和唤醒轮 token。
import type { RemoteRuntime, Runtime, Session, UserMessageItem } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { emptySlice, type SessionSlice } from "@/state/session-reducer";
import { createHost, useApp, type AppState, type HostState } from "@/state/store";
import { Composer } from "./composer";
import { MirrorPill } from "./mirror-pill";
import { RemoteAssistants } from "./settings/remote-assistants";
import { Where } from "./thread/request-dock";
import { SessionHandoff } from "./settings/session-controls";
import { DelegatedFrom } from "./thread/delegation-entries";
import { TopicProposal, TopicResult } from "./thread/topic-entries";
import { MessageEntry } from "./thread/message-entry";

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
const remote = { peerId: PEER, workspaceProvider: "remote-hand" };
const runtime: Runtime = {
  type: "Runtime", id: "mbp:codex:default", deviceId: "MacBook", harness: "codex", accountId: "default", models: [],
  capabilities: {
    resume: true, steer: true, sessionMcp: true, disableBuiltinTools: false, nativeRemoteExec: false, permissionRequest: true,
    subSessions: true, usageReport: true, reasoning: false, plan: false, planMode: true, subagents: true, fork: false,
    contextCompaction: false, imageInput: false, permissionModes: ["auto"],
  },
};
const local: Runtime = { ...runtime, id: "a:claude:personal", deviceId: "a", harness: "claude", accountId: "personal" };
const remoteRuntimes: RemoteRuntime[] = [{ peerId: PEER, runtime, workspaceProviders: ["remote-hand"], access: "full" }];
const mirror: Session = {
  type: "Session", id: "s", projectId: "p", runtimeId: runtime.id, kind: "main", readOnly: false, canDelegate: true, config: {}, remote,
};
const slice = (patch: Partial<SessionSlice>): SessionSlice => ({ ...emptySlice("s"), session: mirror, ...patch });
const online = { connection: { status: "open" as const }, runtimes: [local], remoteRuntimes };
const message: UserMessageItem = { type: "userMessage", id: "u", turnId: "t2", status: "completed", text: "补测试" };

describe("镜像会话", () => {
  it("标题处标明在哪台电脑上运行，Runtime 按远端目录取名", () => {
    seed({ ...online, selectedId: "s", sessions: { s: slice({ runStarted: true, runPeers: { run: PEER } }) } });
    expect(renderToStaticMarkup(<MirrorPill sessionId="s" />)).toContain("在 MacBook 上运行 · 镜像");
    expect(renderToStaticMarkup(<Composer />)).toContain(">Codex</span>");
  });

  it("交回本机后不再标明；普通会话也不标", () => {
    seed({ ...online, selectedId: "s", sessions: { s: slice({ runStarted: true, session: { ...mirror, remote: undefined }, runPeers: { run: PEER } }) } });
    expect(renderToStaticMarkup(<MirrorPill sessionId="s" />)).toBe("");
    seed({ sessions: { s: slice({ session: { ...mirror, remote: undefined } }) } });
    expect(renderToStaticMarkup(<MirrorPill sessionId="s" />)).toBe("");
  });

  it("换了机器的那一轮前标出这一段在哪跑", () => {
    seed({ ...online, sessions: { s: slice({ placeChanges: { t2: PEER, t3: null } }) } });
    expect(renderToStaticMarkup(<MessageEntry item={message} sessionId="s" />)).toContain("以下在 MacBook 上运行");
    expect(renderToStaticMarkup(<MessageEntry item={{ ...message, origin: { kind: "session", sessionId: "s" } }} sessionId="s" />)).toContain("以下在 MacBook 上运行");
    expect(renderToStaticMarkup(<MessageEntry item={{ ...message, turnId: "t3" }} sessionId="s" />)).toContain("以下回到本机运行");
    expect(renderToStaticMarkup(<MessageEntry item={{ ...message, turnId: "t4" }} sessionId="s" />)).not.toContain("以下");
  });

  it("交接显示当前所在；轮次进行中不能交接", () => {
    seed({ ...online, features: { ...initial.hosts.local.features, remoteRun: true }, sessions: { s: slice({ runStarted: true, runPeers: { run: PEER } }) } });
    const html = renderToStaticMarkup(<SessionHandoff sessionId="s" />);
    expect(html).toContain("当前 Codex · 在 MacBook 上运行（镜像）");
    expect(html).toContain("选择目标");
    seed({ sessions: { s: slice({ activeTurnId: "t" }) } });
    expect(renderToStaticMarkup(<SessionHandoff sessionId="s" />)).toContain("这一轮结束后才能换助手继续");
  });
});

describe("用其他电脑上的助手", () => {
  const direct: Session = { ...mirror, remote: { peerId: PEER } };
  const features = { ...initial.hosts.local.features, remoteRun: true };
  const catalog: RemoteRuntime[] = [{ ...remoteRuntimes[0]!, remoteExecution: true, remoteExecutionEnabled: true }];

  it("标明在哪台电脑上运行，不提镜像", () => {
    seed({ ...online, features, remoteRuntimes: catalog, selectedId: "s", sessions: { s: slice({ session: direct, runStarted: true, runPeers: { run: PEER } }) } });
    for (const html of [renderToStaticMarkup(<MirrorPill sessionId="s" />), renderToStaticMarkup(<SessionHandoff sessionId="s" />)]) {
      expect(html).toContain("在 MacBook 上运行");
      expect(html).not.toContain("镜像");
    }
  });

  it("输入框和审批写项目所在的电脑，镜像写运行助手的那台", () => {
    const at = (session: Session) => {
      seed({ ...online, name: "studio", features, remoteRuntimes: catalog, selectedId: "s", sessions: { s: slice({ session }) } });
      return [renderToStaticMarkup(<Composer />).match(/aria-label="电脑：([^"]+)"/)?.[1], renderToStaticMarkup(<Where sessionId="s" />).match(/在 (\S+) 上执行/)?.[1]];
    };
    expect(at(direct)).toEqual(["studio", "studio"]);
    expect(at(mirror)).toEqual(["MacBook", "MacBook"]);
  });

  it("新会话不要求项目；那台电脑上没登录或离线时说明原因", () => {
    const draft = { hostId: "local", projectId: null, runtimeId: runtime.id, remote: { peerId: PEER } };
    seed({ ...online, features, remoteRuntimes: catalog, draft });
    const html = renderToStaticMarkup(<Composer />);
    expect(html).toContain("Codex · MacBook");
    expect(html).not.toContain("先选一个项目");
    seed({ remoteRuntimes: [{ ...catalog[0]!, runtime: { ...runtime, discoveryStatus: "not-logged-in" } }] });
    expect(renderToStaticMarkup(<Composer />)).toContain("MacBook 上的 Codex 现在用不了（未登录）");
    seed({ remoteRuntimes: [], remoteRuntimesLoaded: true, peers: [{ type: "PeerTarget", peerId: PEER, deviceId: "MacBook", name: "MacBook", state: "offline", outboundEnabled: true }] });
    expect(renderToStaticMarkup(<Composer />)).toContain("MacBook 离线了，或不再提供选好的助手");
  });

  it("设置里按电脑列出支持的助手；离线、权限不够说明原因，在别的电脑上只能看", () => {
    const peer = { type: "PeerTarget" as const, peerId: PEER, deviceId: "MacBook", name: "MacBook", state: "online" as const, outboundEnabled: true };
    const render = (patch: Partial<HostState>) => {
      seed({ ...online, features, peers: [peer], remoteRuntimes: catalog, ...patch });
      return renderToStaticMarkup(<RemoteAssistants host={{ ...useApp.getInitialState().hosts.local, ...patch }} />);
    };
    const on = render({});
    expect(on).toContain("Codex");
    expect(on).toContain('checked=""');
    expect(on).not.toContain('disabled=""');
    expect(render({ remoteRuntimes })).toBe("");
    const collaborate = render({ remoteRuntimes: [{ ...catalog[0]!, access: "collaborate", remoteExecutionEnabled: false }] });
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

describe("新会话", () => {
  it("选中其他电脑上的 Runtime 时按机器显示并标明镜像", () => {
    seed({ ...online, features: { ...initial.hosts.local.features, remoteRun: true }, draft: { hostId: "local", projectId: "p", runtimeId: runtime.id, remote } });
    expect(renderToStaticMarkup(<Composer />)).toContain("Codex · MacBook · 镜像");
    seed({ draft: { hostId: "local", projectId: "p", runtimeId: local.id } });
    expect(renderToStaticMarkup(<Composer />)).not.toContain("镜像");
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
      [{ kind: "delegation", delegationId: "d" }, "派出的任务请求批准"],
      [{ kind: "session", sessionId: "parent" }, "来自其他对话"],
      [{ kind: "session", sessionId: "s" }, "来自“未命名对话”"],
    ] as const) {
      const html = render(origin);
      expect(html).toContain(label);
      expect(html).toContain("补测试");
      expect(html).not.toContain("bg-mine");
    }
  });

  it("派出的任务首句、带 replyFrom 的消息和子助手任务显示为来源卡，用户后续消息仍是自己的气泡", () => {
    const parent = { ...mirror, id: "p", title: "并行跑基准" };
    const first: UserMessageItem = { ...message, id: "u1", text: "跑一遍基准" };
    const second: UserMessageItem = { ...message, id: "u2", text: "顺便看下内存" };

    // delegatedFrom：第一句画成来源卡（保留交办标题和跳转），顶部胶囊不重复显示；用户自己说的第二句仍是气泡。
    seed({
      sessions: {
        p: slice({ session: parent }),
        s: slice({ session: { ...mirror, delegatedFrom: { sessionId: "p", delegationId: "d1" } }, items: [first, second] }),
      },
    });
    expect(renderToStaticMarkup(<DelegatedFrom sessionId="s" />)).toBe("");
    const delegatedFirst = renderToStaticMarkup(<MessageEntry item={first} sessionId="s" />);
    expect(delegatedFirst).toContain("来自「并行跑基准」的交办");
    expect(delegatedFirst).toContain("跑一遍基准");
    expect(delegatedFirst).not.toContain("bg-mine");
    const userFollowUp = renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />);
    expect(userFollowUp).toContain("bg-mine");
    expect(userFollowUp).toContain("顺便看下内存");

    // 还没收到首句时，顶部交办胶囊仍兜底显示。
    seed({
      sessions: {
        p: slice({ session: parent }),
        s: slice({ session: { ...mirror, delegatedFrom: { sessionId: "p", delegationId: "d1" } }, items: [] }),
      },
    });
    expect(renderToStaticMarkup(<DelegatedFrom sessionId="s" />)).toContain("来自「并行跑基准」的交办");

    // 跨电脑 delegatedFrom 写明发起电脑并保留点击回到发起对话的提示。
    seed({
      sessions: {
        s: slice({ session: { ...mirror, delegatedFrom: { sessionId: "remote-parent", delegationId: "d2", peerId: PEER, deviceId: "a-host" } }, items: [first] }),
      },
    });
    expect(renderToStaticMarkup(<MessageEntry item={first} sessionId="s" />)).toContain("来自 a-host 的交办，点击回到发起的对话");

    // 已知那台电脑上的对话时写明电脑和标题，后来补的话也一样；别的电脑上 ID 相同的不算。
    const from = { sessionId: "remote-parent", delegationId: "d2", peerId: PEER, deviceId: "a-host" };
    const more: UserMessageItem = { ...message, id: "u3", text: "再查一次", origin: { kind: "session", sessionId: "remote-parent", remote: true } };
    const render = (hostId: string) => {
      seed({
        sessions: {
          "remote-parent": slice({ hostId, session: { ...parent, id: "remote-parent" } }),
          s: slice({ session: { ...mirror, delegatedFrom: from }, items: [first, more] }),
        },
      });
      useApp.getInitialState().hosts[PEER] = createHost({ id: PEER, name: "MacBook" });
      return [first, more].map((item) => renderToStaticMarkup(<MessageEntry item={item} sessionId="s" />));
    };
    for (const html of render(PEER)) expect(html).toContain("来自 MacBook 上「并行跑基准」的交办");
    for (const html of render("other")) expect(html).toContain("来自 MacBook 的交办，点击回到发起的对话");

    // replyFrom（如话题首句或代回复）画成来源卡。
    const replied: UserMessageItem = { ...first, replyFrom: "p" };
    seed({ sessions: { p: slice({ session: parent }), s: slice({ items: [replied, second] }) } });
    const replyHtml = renderToStaticMarkup(<MessageEntry item={replied} sessionId="s" />);
    expect(replyHtml).toContain("来自“并行跑基准”");
    expect(replyHtml).not.toContain("bg-mine");
    expect(renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />)).toContain("bg-mine");

    // 只读子助手对话里全部由上级写出，不画成用户气泡。
    seed({
      sessions: {
        p: slice({ session: parent }),
        s: slice({ session: { ...mirror, readOnly: true, parentSessionId: "p" }, items: [first, second] }),
      },
    });
    expect(renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />)).toContain("来自“并行跑基准”");
    expect(renderToStaticMarkup(<MessageEntry item={second} sessionId="s" />)).not.toContain("bg-mine");
  });

  it("来源卡（交办首句与带 origin 的输入）都显示时间、附件、本机引用、远端引用和 data-reveal", () => {
    const parent = { ...mirror, id: "p", title: "并行跑基准" };
    const refSession = { ...mirror, id: "r1", title: "性能基线" };
    const startedAt = new Date(2026, 0, 1, 9, 5).getTime();
    const rich: UserMessageItem = {
      type: "userMessage", id: "u-rich", turnId: "t2", status: "completed", text: "对照附件检查回归",
      attachments: [{ id: "att-1", name: "report.txt", mimeType: "text/plain", size: 2048 }],
      references: ["r1"],
      remoteReferences: [{ peerId: PEER, sessionId: "remote-1", title: "远端基准" }],
    };

    const assertRich = (html: string) => {
      expect(html).toContain('data-reveal="u-rich"');
      expect(html).toContain("<time");
      expect(html).toContain("09:05");
      expect(html).toContain('aria-label="附件"');
      expect(html).toContain("report.txt");
      expect(html).toContain("@性能基线");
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
          session: { ...mirror, delegatedFrom: { sessionId: "p", delegationId: "d1" } },
          items: [rich],
          turnTimes: { t2: { startedAt } },
        }),
      },
    });
    useApp.getInitialState().hosts[PEER] = createHost({ id: PEER, name: "MacBook" });
    const delegatedHtml = renderToStaticMarkup(<MessageEntry item={rich} sessionId="s" />);
    expect(delegatedHtml).toContain("来自「并行跑基准」的交办");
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
