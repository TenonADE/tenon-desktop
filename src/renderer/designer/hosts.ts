// 设计版的演示电脑：按 useDemo 选的档位准备数据，并给所有模拟 daemon（包括后来添加的）叠加异常情况。
import {
  delegationItemStatus, type Command, type CommandResult, type LogStatus, type Message, type Runtime, type Session, type ToolItem,
} from "@tenonade/protocol";
import { LOCAL_HOST } from "../../shared/bridge";
import { toastManager } from "../components/ui/toast";
import { commandError, itemsOf, MockDaemon } from "../lib/mock/mock-daemon";
import { createDemoDaemon, createDemoHosts, demoRemote } from "../lib/mock/scenario";
import { setPage } from "../state/actions";
import { useShell } from "../state/shell";
import { updateHost } from "../state/store";
import { useDemo, useDesignUpdate } from "./demo";
import { addCredit, applyEdits, handlePanel, installPlugins, isPanelCommand } from "./panels/host";
import { keepUnknownFields, readSessionImage } from "./session-images";
import { beginState, intercept, runState } from "./states/kit/run";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SLOW_MS = 2500;
/** 这些命令只读取或探测，“操作失败”时照常。 */
const READS = /^(Get|List|Read|Search|Preview|Inspect|Summarize|Subscribe|Unsubscribe|Suggest|Check|RefreshRuntime|RefreshQuota)/;

// —— 叠加情况 ——

let local: MockDaemon | undefined;
const daemons = new Set<MockDaemon>();
/** 被改成未登录的助手原样，关掉开关时还原。 */
const signedOut = new Map<MockDaemon, Map<string, Runtime>>();
const logs = new WeakMap<MockDaemon, LogStatus>();

function signOut(daemon: MockDaemon, on: boolean): void {
  if (on) {
    for (const runtime of [...daemon.runtimes]) daemon.setRuntime(runtime);
  } else {
    const saved = [...(signedOut.get(daemon)?.values() ?? [])];
    signedOut.delete(daemon);
    for (const runtime of saved) daemon.setRuntime(runtime);
  }
}

function join(daemon: MockDaemon): void {
  daemons.add(daemon);
  installPlugins(daemon);
  const { offline, loggedOut } = useDemo.getState();
  if (loggedOut) signOut(daemon, true);
  // 握手处理完再断开。
  if (offline && daemon !== local) queueMicrotask(() => daemon.setOnline(false));
}

function cancelDelegation(daemon: MockDaemon, { sessionId, delegationId }: Extract<Command, { type: "CancelDelegation" }>): CommandResult {
  const card = itemsOf(daemon.sessions.get(sessionId)?.log ?? []).find((item) => item.type === "delegation" && item.delegation.id === delegationId);
  if (card?.type !== "delegation") throw commandError("NotFound", "没有这项交办");
  const delegation = { ...card.delegation, state: "cancelled" as const };
  daemon.append(sessionId, { type: "ItemUpdated", item: { ...card, delegation, status: delegationItemStatus("cancelled") } });
  const child = daemon.sessions.get(delegation.childSessionId ?? "");
  if (child?.activeTurn) {
    child.activeTurn.abort.abort();
    daemon.endTurn(child.session.id, child.activeTurn.id, "cancelled", "用户停止");
  }
  return { type: "Ok" };
}

let patched = false;
/** 改原型，后来配对添加的电脑同样生效。 */
function patch(): void {
  if (patched) return;
  patched = true;
  keepUnknownFields();
  const proto = MockDaemon.prototype;
  const { setRuntime } = proto;
  const handle = proto["handle"];
  const receive = proto["receive"];
  const append = proto.append;

  proto.append = function (this: MockDaemon, sessionId, event) {
    const result = append.call(this, sessionId, event);
    applyEdits(this, sessionId, result);
    return result;
  };

  proto.setRuntime = function (this: MockDaemon, runtime: Runtime): Runtime {
    if (!useDemo.getState().loggedOut || (runtime.discoveryStatus ?? "ready") !== "ready") return setRuntime.call(this, runtime);
    const saved = signedOut.get(this) ?? new Map<string, Runtime>();
    signedOut.set(this, saved.set(runtime.id, runtime));
    // 协议要求未登录的助手不带模型和额度。
    const { quota: _q, defaultModelId: _m, ...rest } = runtime;
    return setRuntime.call(this, { ...rest, models: [], discoveryStatus: "not-logged-in" });
  };

  proto["handle"] = function (this: MockDaemon, connection, command) {
    return intercept(this, command, () => demoHandle.call(this, connection, command));
  };
  const demoHandle = function (this: MockDaemon, ...[connection, command]: Parameters<typeof handle>): ReturnType<typeof handle> {
    if (useDemo.getState().failing && !READS.test(command.type) && !isPanelCommand(command.type)) throw commandError("DemoFailure", "演示：操作失败");
    const panel = handlePanel(this, this === local, connection, command);
    if (panel) return panel;
    // 协议补上 ReadSessionImage 后并进下面的 switch。
    if ((command.type as string) === "ReadSessionImage") return readSessionImage(this, command);
    switch (command.type) {
      case "GetLogStatus":
      case "SetTestLogging":
      case "ClearLogs": {
        const status: LogStatus = { ...(logs.get(this) ?? { type: "LogStatus", testEnabled: false, sizeBytes: 3_400_000, writeStopped: false }) };
        if (command.type === "SetTestLogging") {
          status.testEnabled = command.enabled;
          status.testExpiresAt = command.enabled ? Date.now() + 2 * 60 * MINUTE : undefined;
        }
        if (command.type === "ClearLogs") status.sizeBytes = 0;
        logs.set(this, status);
        return status;
      }
      case "CancelDelegation":
        return cancelDelegation(this, command);
      // 其他电脑的场景没有登记重新探测。
      case "RefreshRuntime":
        if (!this["options"].commands?.RefreshRuntime) return this.runtime(command.runtimeId);
    }
    return handle.call(this, connection, command);
  };

  proto["receive"] = function (this: MockDaemon, connection, message: Message) {
    if (message.type === "Hello") {
      const features = this["options"].features;
      if (features) features.logManagement = true;
      // 其他电脑是旧版，图片显示成文字。
      if (features && this === local) Object.assign(features, { sessionImages: true });
      receive.call(this, connection, message);
      if (!daemons.has(this)) join(this);
    } else if (message.type === "Credit") {
      addCredit(message.streamId, message.credit);
      receive.call(this, connection, message);
    // 面板的网页分很多段读取，逐段慢下来会等太久。
    } else if (message.type === "Request" && useDemo.getState().slow && (message.command.type === "OpenPluginPanel" || !isPanelCommand(message.command.type))) {
      setTimeout(() => receive.call(this, connection, message), SLOW_MS);
    } else receive.call(this, connection, message);
  };
}

// —— 演示数据 ——

type Host = ReturnType<typeof createDemoHosts>[number];

interface Chat {
  title: string;
  at: number;
  projectId: string;
  runtimeId?: string;
  state?: "running" | "waiting" | "failed";
  reply?: string;
  extra?: Partial<Session>;
}

/** 一个只有一轮的对话。 */
function chat(d: MockDaemon, { title, at, projectId, runtimeId = "rt-claude", state, reply, extra }: Chat): string {
  const { id } = d.createSession(projectId, runtimeId, { title });
  d.startRun(id);
  const turnId = d.startTurn(id, title, undefined, false).turn.id;
  if (state === "waiting") {
    const command = "pnpm test";
    const tool: ToolItem = {
      type: "tool", id: d.id("tool"), turnId, status: "pending", kind: "execute", title: "运行测试",
      rawInput: { command }, locations: [], content: [], command, output: "",
    };
    d.append(id, { type: "ItemAdded", item: tool });
    void d.request(id, {
      type: "approval", id: d.id("ap"), turnId, parentItemId: tool.id, status: "pending", prompt: `运行 \`${command}\``, options: ["allowOnce", "deny"],
    }).then(() => {
      d.append(id, { type: "ItemUpdated", item: { ...tool, status: "completed" } });
      d.endTurn(id, turnId, "completed");
    });
  } else if (state !== "running") {
    d.append(id, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId, status: "completed", text: reply ?? "好了，已经处理完。" } });
    d.endTurn(id, turnId, state === "failed" ? "failed" : "completed", state === "failed" ? "命令退出码 1" : undefined);
  }
  stamp(d, id, at, extra);
  // 订阅时直接给快照，不逐条补推。对话多时启动快得多。
  d.compact(id, d.sessions.get(id)!.log.length);
  return id;
}

/** 补上时间等字段。演示对话没有真实时间。 */
function stamp(d: MockDaemon, id: string, updatedAt: number, extra?: Partial<Session>): void {
  const s = d.sessions.get(id)!;
  d.update(id, { ...s.session, ...extra, updatedAt });
}

/** 和 daemon 一样按时间排列，新的在后。 */
function sortByTime(d: MockDaemon): void {
  const sorted = [...d.sessions].sort(([, a], [, b]) => (a.session.updatedAt ?? 0) - (b.session.updatedAt ?? 0));
  d.sessions.clear();
  for (const [id, session] of sorted) d.sessions.set(id, session);
}

/** 全新安装：没有项目、对话、其他电脑和已授权设备，只有 Claude 和 Codex 可用。 */
function fresh(): Host[] {
  const daemon = createDemoDaemon(demoRemote("MacBook"), true);
  daemon.projects = [];
  daemon["trustedClients"] = [];
  daemon.runtimes.splice(daemon.runtimes.findIndex(({ id }) => id === "rt-claude-work"), 1);
  for (const [at, runtime] of daemon.runtimes.entries()) {
    if (runtime.id === "rt-claude" || runtime.id === "rt-codex") continue;
    const { cliVersion: _v, discoveryError: _e, ...rest } = runtime;
    daemon.runtimes[at] = { ...rest, models: [], discoveryStatus: "not-installed" };
  }
  return [{ id: LOCAL_HOST, name: "本机", daemon }];
}

/** 刚开始用：一个项目、三个简短对话。 */
function started(): Host[] {
  const hosts = fresh();
  const d = hosts[0]!.daemon;
  d.projects = [{ type: "Project", id: "p-blog", deviceId: "dev-local", name: "blog", path: "~/Developer/blog" }];
  const now = Date.now();
  chat(d, { title: "这个项目是做什么的？", at: now - DAY, projectId: "p-blog", reply: "这是一个静态博客：文章放在 `posts/` 下，用 `pnpm build` 生成页面。" });
  chat(d, { title: "本地预览打不开", at: now - 3 * 60 * MINUTE, projectId: "p-blog", runtimeId: "rt-codex", state: "failed", reply: "启动预览时端口被占用了，我先试一下另一个端口。" });

  const id = d.createSession("p-blog", "rt-claude", { title: "给文章加上阅读时长" }).id;
  d.startRun(id);
  const turnId = d.startTurn(id, "给每篇文章加上预计阅读时长", undefined, false).turn.id;
  const path = "~/Developer/blog/src/reading-time.ts";
  const code = "export const readingTime = (text: string) => Math.max(1, Math.ceil(text.length / 400));\n";
  const edit: ToolItem = {
    type: "tool", id: d.id("tool"), turnId, status: "completed", kind: "edit", title: "Edit", rawInput: { file_path: path }, locations: [{ path }],
    content: [{ type: "diff", path, hunks: [{ oldStart: 1, newStart: 1, oldText: "", newText: code }], additions: 1, deletions: 0, truncated: false }],
  };
  d.append(id, { type: "ItemAdded", item: edit });
  d.append(id, { type: "ItemAdded", item: {
    type: "agentMessage", id: d.id("msg"), turnId, status: "completed",
    text: `加好了，按每分钟约 400 字估算：\n\n\`\`\`ts\n${code}\`\`\`\n\n文章标题下面会显示“约 N 分钟”。`,
  } });
  d.endTurn(id, turnId, "completed");
  stamp(d, id, now - 10 * MINUTE);
  sortByTime(d);
  return hosts;
}

const PROJECT_NAMES = [
  "mobile-app", "design-system", "payment-service", "数据看板", "docs-site", "cli-tools", "image-pipeline", "客服机器人", "analytics", "playground",
  "enterprise-customer-onboarding-and-account-provisioning-service", "二零二六年度大促活动页面与后台配置系统（含灰度发布和数据回收脚本）",
];
const VERBS = ["修复", "重构", "排查", "补充", "优化", "核对", "整理", "升级", "Review ", "Debug "];
const OBJECTS = [
  "登录页", "支付回调", "搜索接口", "深色主题", "导出功能", "CI 配置", "README", "缓存策略", "websocket 重连", "the onboarding flow",
  "rate limiter", "图片上传", "权限校验", "日志格式", "单元测试",
];
const TAILS = [
  "", "", "", "的报错", "，顺便跑一遍测试", " before release",
  "：用户反馈在弱网环境下偶尔会重复提交两次订单，需要先复现，再确认是前端防抖失效还是接口缺少幂等校验，最后补一条回归测试",
];
const titleOf = (i: number) =>
  // 中文和英文之间留空格。
  `${VERBS[i % VERBS.length]!}${OBJECTS[(i * 7) % OBJECTS.length]!}${TAILS[(i * 3) % TAILS.length]!}`.replace(/([一-龥])(?=[A-Za-z])/g, "$1 ");

/** 日常使用：正式的演示数据，另外让一条回复带上图片。 */
function daily(): Host[] {
  const hosts = createDemoHosts();
  const d = hosts[0]!.daemon;
  const { session: { id }, log } = [...d.sessions.values()].find(({ session }) => session.title === "核对发布截图")!;
  const reply = itemsOf(log).findLast((item) => item.type === "agentMessage")!;
  d.append(id, { type: "ItemUpdated", item: { ...reply, text: "截图都是最新的，检查表已经补齐。首页和下载页是今天重新截的：\n\n![首页](docs/screens/首页.png) ![下载页](docs/screens/下载页.png)\n\n"
    + "下载量用的是官网上的图：\n\n![下载量](https://example.com/images/downloads.png)" } });
  return hosts;
}

/** 数据很多：在日常使用上加项目、对话、归档和另外两台电脑。 */
function many(): Host[] {
  const hosts = daily();
  const d = hosts[0]!.daemon;
  const now = Date.now();
  const ids = PROJECT_NAMES.map((name, i) => {
    const id = `p-many-${i}`;
    d.projects.push({ type: "Project", id, deviceId: "dev-local", name, path: `~/Developer/${name}` });
    return id;
  });
  // 时间铺在近 60 天，越近越密。
  const age = (i: number, total: number) => 5 * MINUTE + 60 * DAY * (i / total) ** 2;
  // 大部分记成看过，只留一部分未读。
  const readSeq: Record<string, number> = {};
  for (let i = 0; i < 150; i++) {
    const at = now - age(i, 150);
    const id = chat(d, {
      title: titleOf(i), at, projectId: ids[i % ids.length]!, runtimeId: i % 3 ? "rt-claude" : "rt-codex",
      state: i < 30 && i % 10 === 2 ? "running" : i < 30 && i % 10 === 5 ? "waiting" : i % 17 === 8 ? "failed" : undefined,
      extra: i % 29 === 3 ? { pinned: true, pin: { scope: "global", at } } : undefined,
    });
    if (i % 9) readSeq[id] = d.sessions.get(id)!.log.length;
  }
  updateHost(LOCAL_HOST, () => ({ readSeq }));
  for (let i = 0; i < 40; i++) {
    chat(d, { title: titleOf(i + 150), at: now - age(i + 1, 40), projectId: ids[i % ids.length]!, extra: { archived: true } });
  }
  sortByTime(d);
  // 连上以后才跑完的会显示未读。
  const later = [1, 4, 6].map((i) => chat(d, { title: `${titleOf(i + 40)}（刚跑完）`, at: now, projectId: ids[i]!, state: "running" }));
  setTimeout(() => {
    for (const id of later) {
      const turn = d.sessions.get(id)!.activeTurn;
      if (!turn) continue;
      d.append(id, { type: "ItemAdded", item: { type: "agentMessage", id: d.id("msg"), turnId: turn.id, status: "completed", text: "跑完了，结果没有问题。" } });
      d.endTurn(id, turn.id, "completed");
    }
  }, 3000);

  for (const name of ["studio", "build-server"]) {
    const daemon = demoRemote(name);
    let i = 0;
    for (const { session } of daemon.sessions.values()) stamp(daemon, session.id, now - ++i * DAY);
    for (let j = 0; j < 4; j++) chat(daemon, { title: titleOf(j + 60), at: now - (j + 1) * 90 * MINUTE, projectId: "p-tenon", runtimeId: "rt-codex" });
    sortByTime(daemon);
    hosts.push({ id: name, name, daemon });
  }
  return hosts;
}

let unwatch: (() => void) | undefined;
let checked = false;

/** 启动后查一次设计版更新，有新版时提示；查不到时不打扰。 */
function checkOnStart(): void {
  if (checked) return;
  checked = true;
  globalThis.window?.tenonDesign?.check().then((update) => {
    if (!update) return;
    useDesignUpdate.setState({ update });
    toastManager.add({
      title: `设计版 ${update.build} 可以更新了`, description: update.notes, timeout: 0,
      actionProps: {
        children: "去看看",
        onClick: () => {
          useShell.setState({ settings: "designer", settingsDetail: undefined });
          setPage("settings");
        },
      },
    });
  }, () => {});
}

export function designHosts(): Host[] {
  patch();
  if (!beginState()) checkOnStart();
  daemons.clear();
  signedOut.clear();
  const hosts = { fresh, started, daily, many }[useDemo.getState().mode]();
  local = hosts[0]!.daemon;
  for (const { daemon } of hosts) join(daemon);
  // 启动时就离线的，连接前就不可用。
  if (useDemo.getState().offline) for (const { daemon } of hosts.slice(1)) daemon.setOnline(false);
  unwatch?.();
  unwatch = useDemo.subscribe((next, prev) => {
    for (const daemon of daemons) {
      if (next.offline !== prev.offline && daemon !== local) daemon.setOnline(!next.offline);
      if (next.loggedOut !== prev.loggedOut) signOut(daemon, next.loggedOut);
    }
  });
  runState(hosts);
  return hosts;
}
