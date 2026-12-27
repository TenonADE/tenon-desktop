// 对话里要用户看或处理的卡片：确认区、计划、交办、话题、交接提示、概览，以及 Domo 的任务卡和任务面板。
import {
  delegationItemStatus, type ApprovalItem, type Delegation, type DelegationItem, type DelegationReceipt, type DelegationState, type McpForm, type PlanItem,
  type PluginViewItem, type QuestionBatchItem, type QuestionItem, type RemoteTarget, type TopicProposalItem,
} from "@tenonade/protocol";
import { setExpanded } from "../../components/thread/scope";
import { commandError, itemsOf, type MockDaemon } from "../../lib/mock/mock-daemon";
import { MACBOOK } from "../../lib/mock/scenario";
import { exportQuestions } from "../../lib/mock/topics-demo";
import { newTopic, pickHandoff } from "../../state/actions";
import { togglePanels } from "../../state/layout";
import { useApp } from "../../state/store";
import { peers } from "./computers";
import { pressOn } from "./kit/dom";
import type { Stage } from "./kit/stage";
import { Talk } from "./kit/talk";
import type { DesignState, StateGroup } from "./kit/types";
import { ago, diff, edit, helper, nameOrigin, sessionOf, shown, took, withSetup } from "./thread";

const ROOT = "~/Developer/tenon";

type Shown = Parameters<typeof shown>[2];

/** 审批卡和交办卡里有收起的折叠区，click 会当成关着的弹窗而找不到，按文字直接点。 */
const pressText = async ({ until }: Stage, name: string) =>
  pressOn(await until(() => [...document.querySelectorAll("button")].find((node) => node.textContent!.trim().startsWith(name) && !node.matches(":disabled")), `按钮 ${name}`), 0);

const idOf = (local: MockDaemon, title: string) => sessionOf(local, title).session.id;

// —— 交办卡片 ——

interface Handed extends Omit<Partial<DelegationItem>, "delegation"> {
  delegation?: Partial<Delegation>;
  /** 那个任务自己的对话里发生了什么。 */
  run?: (it: Talk) => void;
}

/** 一张交办卡片，返回它的 id。交给本机的真的建一个对话，点得开。 */
function hand(it: Talk, task: string, state: DelegationState, { delegation: fields = {}, run, ...item }: Handed = {}): string {
  const { daemon, id: parent } = it;
  const id = daemon.id("dl");
  let child: string | undefined;
  if (state !== "queued" && !fields.targetPeerId) {
    child = daemon.createSession("p-tenon", "rt-codex", { title: task, titleSource: "delegation", delegatedFrom: { sessionId: parent, delegationId: id } }).id;
    const work = new Talk(daemon, child);
    work.ask(task, ago(80));
    if (run) run(work);
    else if (state === "completed" || state === "failed" || state === "cancelled") work.end(state, item.reason);
  }
  return it.add({
    type: "delegation", status: delegationItemStatus(state), task, notification: "after_turn", ...item,
    delegation: {
      type: "Delegation", id, rootSessionId: parent, parentSessionId: parent, ...(child && { childSessionId: child }), depth: 1, deviceId: "dev-local",
      runtimeId: "rt-codex", projectId: "p-tenon", state, permissionMode: "auto", revision: item.receipt ? 1 : 0, ...fields,
    },
  });
}

/** 交给另一台电脑。没添加过的电脑查不到 Agent 的名字，写在 ID 里。 */
const to = (name: string, peerId: string): Partial<Delegation> => ({
  targetPeerId: peerId, deviceId: name, childSessionId: "away-" + name, parentDeviceId: "dev-local", rootDeviceId: "dev-local",
  runtimeId: peerId === MACBOOK ? "rt-codex" : `${name}:codex:work`,
});
const away = to("MacBook", MACBOOK);
/** 演示用的电脑身份。 */
const peerOf = (letter: string) => letter.repeat(42) + "A";

const receipt = (text: string, extra: Partial<DelegationReceipt> = {}): DelegationReceipt =>
  ({ turnId: "t1", revision: 1, status: "completed", text, deliveredToTurnId: "t2", ...extra });

/** 派出几件事的对话，这一轮已经结束。 */
const handing = (fill: (it: Talk) => void, options?: Shown) => shown("把发布前的检查分下去", (it) => {
  it.say("分给别的 Agent 做，结果会交回这里。");
  fill(it);
  it.end();
}, options);
/** 卡片下面的“任务详情”已经展开。 */
const unfolded = (it: Talk, card: string) => setExpanded(it.id, card + "/details", true);

const FULL_REPLY = "## 检查过程\n\n1. 装上 0.9，建 20 个任务，改了主题和快捷键。\n2. 覆盖安装新版。\n3. 逐个打开核对：任务、设置和附件都在。\n\n0.8 的安装包已经找不到了，没有测。升级时窗口会停 5 秒左右，没有任何提示。";
const upgrade = (it: Talk) => hand(it, "检查从 0.9 升级是否丢数据", "completed", { receipt: receipt(FULL_REPLY, { summary: {
  submitted: true, outcome: "partial", text: "升级后任务和设置都在。0.8 及更早的版本没有测，手上没有旧安装包。",
  openIssues: ["0.8 升级没有验证", "升级时没有进度提示"], decision: "先发内测版，还是直接发正式版？",
} }) });

// —— 话题 ——

const SITE = "Domo：官网改版";
const CHIEF = "Domo：筹备新版发布";

/** 新建一个 Domo，用户刚交代过一句。 */
function chief(local: MockDaemon): Talk {
  const it = new Talk(local, local.createAgent("rt-claude", ["p-tenon"], { title: CHIEF, updatedAt: Date.now() }).id);
  it.ask("新版下周发，把发布前的事安排一下", ago(300));
  return it;
}

/** Domo 提议的第一个话题已经建好，第一句没有顺利送到。 */
const proposed = (firstMessageStatus: "failed" | "unconfirmed", key: "topic.firstFailed" | "topic.firstUnconfirmed"): Pick<DesignState, "setup" | "open"> => ({
  setup({ local }) {
    const { session, log } = sessionOf(local, SITE);
    const card = itemsOf(log).find((item): item is TopicProposalItem => item.type === "topicProposal")!;
    const topic = local.createSession(session.projectId, session.runtimeId, { topicOf: session.id, canDelegate: false, title: card.topics[0].title });
    local.startRun(topic.id);
    const topics = card.topics.map((item, at) => at ? item : { ...item, topicSessionId: topic.id, firstMessageStatus }) as TopicProposalItem["topics"];
    local.append(session.id, { type: "ItemUpdated", item: { ...card, topics } });
  },
  async open({ chat, see, t }) {
    await chat(SITE);
    await see(t(key));
  },
});

/** 主对话停在话题的一次交回上。 */
const returned = (revision: number): DesignState["open"] => async ({ local, chat, sleep }) => {
  await chat(SITE);
  await sleep(500);
  const main = idOf(local, SITE);
  const card = itemsOf(local.sessions.get(main)!.log).find((item) => item.type === "topicResult" && item.revision === revision)!;
  setExpanded(main, card.id, true);
  useApp.setState({ reveal: { sessionId: main, find: (item) => item.id === card.id } });
  await sleep(1200);
};

/** 话题交回一份结论，回到主对话看。 */
const concluded = (conclusion: string, openIssues: [string, string], delivered: boolean): Pick<DesignState, "setup" | "open"> => ({
  setup({ local }) {
    const main = chief(local);
    main.say("安装包先放给多少人要先聊清楚，我开了一个话题。");
    main.end();
    const { projectId, runtimeId } = local.sessions.get(main.id)!.session;
    const topic = new Talk(local, local.createSession(projectId, runtimeId, { topicOf: main.id, canDelegate: false, title: "安装包先放给多少人" }).id);
    topic.ask("安装包要不要一次全放出去？", ago(120));
    const card = local.submitTopic(topic.id, topic.turnId, { conclusion, noEvidenceReason: "演示", openIssues }, delivered);
    setExpanded(main.id, card.id, true);
    topic.end();
  },
  open: ({ chat }) => chat(CHIEF),
});
const LONG_CONCLUSION = `**官网和安装包分开发**，官网先上线，观察一天再发安装包。

### 顺序

1. 官网周二上午发，出问题可以一键撤回。
2. 安装包周三先放给 **5%** 的用户。
3. 24 小时没有新增崩溃，再放到 50%，周五全量。

### 为什么不一起发

安装包发出去以后撤不回来，只能再发一个版本；官网可以随时退回上一版。过去三次发布的崩溃都在第一天出现，所以留一天观察就够了。

### 要先做的事

- 下载页写明新版本分批推送，暂时没收到的用户不用着急。
- 崩溃率超过 0.5% 时自动停止推送，并通知值班的人。`;

// —— 换 Agent ——

const finished = (options?: Shown) => shown("整理发布检查表", (it) => {
  it.say("检查表列好了：测试、构建、截图和更新日志。测试和构建已经通过。");
  it.end();
}, options);
/** 在输入框的菜单里选了另一个 Agent，还没发送。 */
const pick = (runtimeId = "rt-codex", remote?: RemoteTarget) => pickHandoff(useApp.getState().selectedId!, { runtimeId, remote });
const previewing: DesignState["open"] = async ({ click, find, t }) => {
  pick();
  await click("button", t("handoff.preview"));
  await find("dialog", t("handoff.previewTitle"));
};

// —— 概览 ——

/** 右侧放得下概览卡片的窗口。 */
const WIDE: DesignState["size"] = [1480, 860];
const opened = (title: string, see?: string): DesignState["open"] => async (stage) => {
  await stage.chat(title);
  await stage.find("complementary", stage.t("overview.title"));
  if (see) await stage.see(see);
};

// —— Domo 派出的任务 ——

/** Domo 派出几件事，每件停在 run 写的地方，任务面板上写着要你决定的 need。 */
const dispatched = (tasks: Record<string, { need: string; state?: DelegationState; run: (it: Talk) => void }>, see: (t: Stage["t"]) => string): Pick<DesignState, "setup" | "open"> => ({
  setup({ local }) {
    const main = chief(local);
    main.say("分成几件派出去了，要你点头的会放在下面。");
    for (const [task, { state = "awaiting_input", need, run }] of Object.entries(tasks)) hand(main, task, state, { run, ...(state === "failed" && { reason: need }) });
    main.end();
    board(local, main.id, { needs: Object.entries(tasks).map(([detail, { need: title }]) => ({ title, detail, ...HERE, ...minutes(1) })) });
  },
  async open(stage) {
    await stage.chat(CHIEF);
    await stage.see(see(stage.t));
  },
});

type Task = Omit<PluginViewItem, "id">;
const minutes = (count: number) => ({ updatedAt: Date.now() - count * 60_000 });
const HERE = { place: { projectId: "p-tenon", runtimeId: "rt-codex" } };
const THERE = { place: { peerId: MACBOOK, projectId: "p-tenon", runtimeId: "rt-codex" } };
const RUNNING = { status: "进行中", tone: "running" } as const;
const DONE = { status: "完成", tone: "success" } as const;

/** Domo 的任务面板，三组依次是等你决定、进行中、已结束。link 为假时行点不开。 */
function board(local: MockDaemon, sessionId: string, groups: Partial<Record<"needs" | "tasks" | "finished", Task[]>>, link = true): void {
  const items = Object.entries(groups).flatMap(([group, tasks]) => tasks.map((task, at) => ({
    id: `${group}-${at}`, group, ...(group === "needs" && { tone: "waiting" as const }), ...(link && { link: { type: "session" as const, sessionId } }), ...task,
  })));
  const { needs = [] } = groups;
  local.setPluginView("super-agent", "board", {
    type: "list", items, groups: items.length ? ["needs", "tasks", "finished"].map((id) => ({ id, title: id })) : undefined, ...(needs.length && { badge: String(needs.length) }),
  }, sessionId);
}
/** 打开 Domo，右侧是它的任务面板。show 为假时把面板收起来。 */
const boarded = (groups: Parameters<typeof board>[2], see: (t: Stage["t"]) => string, { link = true, show = true } = {}): Pick<DesignState, "setup" | "open"> => ({
  setup({ local }) {
    const main = chief(local);
    main.say("好的，有进展我会告诉你。");
    main.end();
    board(local, main.id, groups, link);
  },
  async open(stage) {
    await stage.chat(CHIEF);
    if (show) await stage.panel("super-agent");
    else togglePanels();
    await stage.see(see(stage.t));
  },
});
const NEED: Task = { title: "先发内测版，还是直接发正式版？", detail: "检查从 0.9 升级", ...HERE, ...minutes(5) };
const FINISHED: Task[] = [
  { title: "整理更新日志", detail: "按版本合并了 14 条。", ...DONE, ...HERE, ...minutes(200) },
  { title: "检查旧版兼容", status: "已取消", ...THERE, ...minutes(1500) },
];

// —— 确认区 ——

const ENVIRONMENTS: QuestionItem["options"] = [{ id: "staging", label: "预发" }, { id: "production", label: "正式" }];

/** 停在一条命令的审批上。 */
const approving = (title: string, command: string, item: Partial<ApprovalItem>, options?: Shown) => shown(title, (it) => {
  it.say("准备好了，下一步要你先点头。");
  it.approve({ tool: { command }, prompt: "这一步会改动线上的数据，确认后再运行", options: ["allowOnce", "allowSession", "deny"], ...item });
}, options);
const migrating = approving("把用户表迁到新结构", "pnpm migrate --env production", {});

/** 停在一个问题上。 */
const asking = (prompt: string, options: QuestionItem["options"], item: Partial<QuestionItem> = {}, more?: Shown) => shown("把新版本发出去", (it) => {
  it.say("构建和测试都通过了，发布前要你定一件事。");
  it.question(prompt, options, item);
}, more);
const environment = asking("先发到哪个环境？", ENVIRONMENTS);

/** 停在外接服务发来的表单或网址上。 */
const eliciting = (prompt: string, elicitation: QuestionItem["elicitation"], more?: Shown) => shown("导出十二月的报告", (it) => {
  it.say("数据已经整理好，导出前要你确认。");
  it.question(prompt, [{ id: "accept", label: "提交" }, { id: "decline", label: "拒绝" }], { allowFreeText: false, elicitation });
}, more);
const REPORT: McpForm = {
  type: "form", serverName: "reports", fields: {
    title: { kind: "string", label: "标题", required: true, minLength: 1, maxLength: 12 },
    count: { kind: "integer", label: "份数", required: true, minimum: 1, maximum: 5 },
    scale: { kind: "number", label: "缩放", minimum: 0.5, maximum: 2, description: "0.5 到 2，不填就按原大小" },
    share: { kind: "boolean", label: "分享给团队", required: true },
    format: { kind: "select", label: "格式", options: [{ id: "pdf", label: "PDF" }, { id: "excel", label: "Excel" }] },
    parts: { kind: "multiSelect", label: "内容", minItems: 1, maxItems: 2, options: [{ id: "summary", label: "摘要" }, { id: "data", label: "明细" }, { id: "chart", label: "图表" }] },
  },
};

/** 等用户授权才能派出的任务。 */
const authorizing = (options?: Shown) => shown("给安装包签名并公证", (it) => {
  it.say("签名要用钥匙串里的证书，我交给 Codex 单独做。");
  hand(it, "给安装包签名并公证，完成后汇报结果", "queued", { delegation: { permissionRequest: { harness: "codex", parentMode: "auto", requestedMode: "full-access" } } });
}, options);

const BATCH = "客户列表的导出怎么做";
/** 在别的设备上答完了那张提问卡。 */
function settle(local: MockDaemon): void {
  const { session, log } = sessionOf(local, BATCH);
  const card = itemsOf(log).find((item): item is QuestionBatchItem => item.type === "questionBatch")!;
  local.append(session.id, { type: "ItemUpdated", item: { ...card, status: "answered", results: [{ option: 2 }, { option: 0 }, { option: 0 }] } });
}
/** 提问卡里自己写了一句，还没发出。 */
const drafted = (finish: DesignState["open"]) => ({
  setup: ({ talk }: Stage) => void talk(BATCH, (it) => {
    it.ask(BATCH, ago(95));
    it.say("先定下面几件事。");
    it.daemon.askQuestions(it.id, it.turnId, exportQuestions);
    it.end();
  }, { ask: null }),
  async open(stage: Stage) {
    await stage.chat(BATCH);
    await stage.fill(stage.t("batch.ownOf", { question: exportQuestions[0].question }), "先做 CSV，下个月再加 Excel");
    await finish!(stage);
  },
});

// —— 计划 ——

const STEPS = ["核对现有用例", "补上断线重连的用例", "跑全部测试", "更新说明文档", "整理提交"];
const steps = (done: number): PlanItem["steps"] => STEPS.map((text, at) => ({ text, status: at < done ? "completed" : at === done ? "running" : "pending" }));

/** 一份计划，做完了两步。fill 写后面发生了什么。 */
const planned = (fill: (it: Talk) => void, options?: Shown) => shown("给断线重连补上测试", (it) => {
  it.add({ type: "plan", status: "running", steps: steps(2) });
  it.say("用例补好了，现在跑全部测试。");
  fill(it);
}, options);
const running = (it: Talk) => void it.tool({ command: "pnpm test", status: "running", startedAt: Date.now() - 12_000 });

export default [
  {
    title: "对话 · 确认区",
    states: [
      {
        id: "thread-approval-pending", title: "等待你审批", look: "输入框上方的卡片：命令、在哪执行、允许和拒绝",
        ...migrating,
      },
      {
        id: "thread-approval-pending-details", title: "审批展开详情", look: "卡片里多一块工具名称和原始参数",
        ...approving("把用户表迁到新结构", "pnpm migrate --env production", {}, { then: (stage) => pressText(stage, stage.t("approval.details")) }),
      },
      {
        id: "thread-approval-pending-all", title: "审批：四个按钮", look: "本次、本对话、总是允许和拒绝都在",
        ...approving("升级命令行工具", "brew upgrade codex", { prompt: "会改动这台电脑上装的工具", options: ["allowOnce", "allowSession", "allowAlways", "deny"] }, { projectId: "p-scratch-demo" }),
      },
      {
        id: "thread-approval-diff-grant", title: "审批改文件", look: "卡片里能看到每个文件的改动，写明以后不再询问什么",
        ...shown("把请求超时改成 30 秒", (it) => {
          const files = [
            diff(`${ROOT}/config.json`, '  "timeout": 10,\n', '  "timeout": 30,\n'),
            { ...diff(`${ROOT}/docs/timeout.md`, "", "# 超时\n默认 30 秒，可以在配置里改。\n"), oldText: "" },
          ];
          it.approve({
            tool: { kind: "edit", title: "Edit", locations: files.map(({ path }) => ({ path })) }, prompt: "修改超时，并补一份说明", diffs: files,
            options: ["allowOnce", "allowSession", "deny"], grant: { decision: "allowSession", scope: "session", rules: [], acceptEdits: true },
          });
        }),
      },
      {
        id: "thread-approval-diff-grant-project", title: "审批：对项目一直允许", look: "写明以什么开头的命令不再询问，对这个项目有效",
        ...approving("跑一遍配置的测试", "pnpm test config", {
          prompt: "确认新的超时没有影响现有用例", options: ["allowOnce", "allowAlways", "deny"],
          grant: { decision: "allowAlways", scope: "project", rules: [{ type: "commandPrefix", value: "pnpm test" }] },
        }),
      },
      {
        id: "thread-approval-diff-grant-user", title: "审批：对全部项目允许", look: "写明会记住的网站、工具和文件夹，对全部项目有效",
        ...approving("下载最新的图标", "curl -O https://example.com/icons.zip", {
          prompt: "从网站下载图标，放进共享文件夹", options: ["allowOnce", "allowAlways", "deny"],
          grant: { decision: "allowAlways", scope: "user", rules: [{ type: "host", value: "example.com" }, { type: "tool", value: "WebFetch" }], directories: ["~/Pictures/icons"] },
        }),
      },
      {
        id: "thread-approval-mcp", title: "外接服务请求审批", look: "标题后面灰字写着来自哪个服务",
        ...shown("把漏掉的用例记成任务", (it) => {
          it.say("漏了一条断线重连的用例，我在 GitHub 上记一条。");
          it.approve({
            tool: { kind: "other", title: "mcp__github__create_issue", rawInput: { repo: "example/tenon", title: "补一条断线重连的用例" } },
            prompt: "在 GitHub 上新建一条任务：补一条断线重连的用例", options: ["allowOnce", "allowSession", "deny"], mcpServerName: "github",
          });
        }),
      },
      {
        id: "thread-approval-reviewing", title: "上级对话正在判断", look: "标题后面转圈，写着你仍可直接作答",
        ...approving("运行数据库迁移脚本", "pnpm migrate", { reviewingSession: "root" }, { session: { delegatedFrom: { sessionId: "root", delegationId: "dl-migrate" } } }),
      },
      {
        id: "thread-request-paging", title: "同时多件待处理", look: "标题右侧写第几件，可以前后翻",
        ...shown("发布前检查", (it) => {
          it.approve({ tool: { command: "pnpm test" } });
          it.approve({ tool: { command: "pnpm build" } });
          it.question("发到哪个环境？", ENVIRONMENTS);
        }, { then: ({ find, t }) => find("button", t("steps.nextRequest")) }),
      },
      {
        id: "thread-request-disabled", title: "离线时不能审批", look: "电脑断线后，卡片上的按钮全部变灰",
        setup: nameOrigin,
        async open({ chat, host, link, see, until, t }) {
          await chat("受托：真机安装测试");
          await see(t("approval.allowOnce"));
          link(host(), "unreachable");
          await until(() => document.querySelector("fieldset:disabled"), "按钮变灰");
        },
      },
      {
        id: "thread-request-fail-toast", title: "审批没有提交成功", look: "右上提示审批提交失败和原因，卡片还在",
        ...withSetup({ setup: migrating.setup, async open(stage) {
          await migrating.open!(stage);
          await pressText(stage, stage.t("approval.allowOnce"));
          await stage.see(stage.t("error.approval"));
        } }, ({ on }) => on("DecideApproval", { fail: "Internal", message: "后台服务没有响应" })),
      },
      {
        id: "thread-request-fail-toast-answer", title: "回答没有提交成功", look: "右上提示回答提交失败和原因，卡片还在",
        ...withSetup({ setup: environment.setup, async open(stage) {
          await environment.open!(stage);
          await stage.click("button", "预发");
          await stage.click("button", stage.t("common.submit"));
          await stage.see(stage.t("error.answer"));
        } }, ({ on }) => on("AnswerQuestion", { fail: "Internal", message: "后台服务没有响应" })),
      },
      {
        id: "thread-delegation-authorize", title: "派任务需要授权", look: "写明现在的权限和任务需要的权限，三个按钮",
        ...authorizing({ see: (t) => t("approval.allowSession") }),
      },
      {
        id: "thread-delegation-authorize-disabled", title: "旧版电脑不能授权", look: "授权的三个按钮都是灰的",
        ...withSetup(authorizing({ mac: true, see: (t) => t("approval.allowSession") }), ({ host }) => { host()["options"].features!.sessionCollaboration = false; }),
      },
      {
        id: "thread-question-pending", title: "Agent 提问", look: "选项按钮加输入框，还没选时不能提交",
        ...environment,
      },
      {
        id: "thread-question-pending-multi", title: "可以选几项的提问", look: "选中的按钮打勾变蓝，可以提交",
        ...asking("发布说明里要写哪些内容？", [{ id: "new", label: "新功能" }, { id: "fix", label: "修复的问题" }, { id: "known", label: "已知问题" }, { id: "thanks", label: "致谢" }], { multiSelect: true }, {
          async then({ click }) {
            await click("button", "新功能");
            await click("button", "修复的问题");
          },
        }),
      },
      {
        id: "thread-question-pending-direct", title: "点一下就提交的提问", look: "只有选项按钮，没有输入框和提交按钮",
        ...asking("现在就发吗？", [{ id: "now", label: "现在发" }, { id: "later", label: "明早再发" }], { allowFreeText: false }),
      },
      {
        id: "thread-question-described", title: "选项带说明的提问", look: "选项竖排，每项下面有说明，选中的打勾",
        ...asking("先发到哪里？", [
          { id: "beta", label: "先发内测版", description: "只有内测用户收到，出了问题影响小，要多等两天。" },
          { id: "final", label: "直接发正式版", description: "所有人马上能更新。安装包发出后撤不回来，只能再发一版。" },
          { id: "part", label: "正式版，先放 5% 的用户", description: "一天没有新增崩溃再放到全部。" },
        ], {}, { then: ({ click }) => click("button", "正式版，先放 5% 的用户") }),
      },
      {
        id: "thread-question-secret", title: "要填口令的提问", look: "密码框里写着输入内容不会显示在记录里",
        ...asking("输入证书的临时口令", [], { secret: true }),
      },
      {
        id: "thread-mcp-form", title: "外接服务的表单", look: "几种字段：文字、数字、是否、单选和多选",
        ...eliciting("选择导出参数", REPORT, { see: () => "缩放" }),
      },
      {
        id: "thread-mcp-form-invalid", title: "表单填错了", look: "提交后，填错和没填的字段下面有红字",
        ...eliciting("选择导出参数", REPORT, { async then({ fill, click, see, t }) {
          await fill("标题", "二零二六年十二月份的完整销售报告");
          await fill("份数", "9");
          await fill("缩放", "0.1");
          for (const part of ["摘要", "明细", "图表"]) await click("button", part);
          await click("button", t("elicitation.accept"));
          await see(t("form.required"));
        } }),
      },
      {
        id: "thread-mcp-url", title: "外接服务要打开网页", look: "写明将打开哪个网站和完整网址，确认后才打开",
        ...eliciting("到报告网站上完成导出", { type: "url", serverName: "reports", url: "https://reports.example.com/export/confirm?month=2026-12" }, { see: (t) => t("elicitation.willOpen") }),
      },
      {
        id: "thread-batch-conflict", title: "问题已在别处回答", look: "右上提示已在别处回答，自己写的话留在输入框里",
        ...drafted(async ({ local, see, t }) => {
          settle(local);
          await see(t("batch.answeredElsewhere"));
        }),
      },
      {
        id: "thread-batch-conflict-taken", title: "回答没有发出", look: "右上提示已在别处处理，写的话放回输入框",
        ...withSetup(drafted(async ({ click, see, t }) => {
          await click("button", t("batch.send", { count: 1 }));
          await see(t("batch.taken"));
          await see(t("batch.answered"));
        }), ({ local, on }) => on("SendTurn", () => {
          setTimeout(() => settle(local), 300);
          throw commandError("NotPending", "已在别处处理");
        })),
      },
    ],
  },
  {
    title: "对话 · 计划",
    states: [
      {
        id: "thread-plan-running", title: "计划进行中", look: "步骤清单和标题栏的胶囊，写着做完几步、正在做什么",
        ...planned(running),
      },
      {
        id: "thread-plan-running-open", title: "点开标题栏的计划", look: "胶囊下面弹出全部步骤",
        ...planned(running, { async then({ click, find, t }) {
          await click("button", /^计划，已完成/);
          await find("dialog", t("plan.title"));
        } }),
      },
      {
        id: "thread-plan-failed", title: "计划停在出错的一步", look: "停住的那步是红叉，胶囊写着失败",
        ...planned((it) => {
          it.tool({ command: "pnpm test", status: "failed", output: "Tests  2 failed\n", exitCode: 1 });
          it.end("failed", "Agent 进程意外退出（代码 1）");
        }),
      },
      {
        id: "thread-plan-failed-interrupted", title: "计划被中断", look: "停住的那步是禁止图标，胶囊写着已中断",
        ...planned((it) => {
          it.tool({ command: "pnpm test", status: "cancelled" });
          it.end("cancelled");
        }),
      },
      {
        id: "thread-plan-stale", title: "断线时计划未同步", look: "正在做的那步变成时钟，胶囊写着未同步",
        ...planned(running, { mac: true, async then({ host, link, see, sleep, t }) {
          await see(STEPS[4]!);
          link(host(), "unreachable");
          await see(t("chatLink.stale"));
          await sleep(300);
        } }),
      },
      {
        id: "thread-plan-document", title: "Agent 提交的完整方案", look: "计划下面多一张卡，写着整份方案",
        ...shown("先出一份导出功能的方案", (it) => {
          it.add({ type: "plan", steps: [], text: "## 导出客户列表\n\n先做 CSV，数据多时放到后台生成。\n\n1. 接口加一个导出入口，只有管理员能用。\n2. 超过 5 万行时后台生成，好了发通知。\n3. 文件保留 **7 天**，手机号遮住中间四位。\n\n| 部分 | 要改的地方 | 预计 |\n| --- | --- | --- |\n| 接口 | `api/export.ts` | 半天 |\n| 页面 | 客户列表的工具栏 | 半天 |\n| 通知 | 复用现有的消息中心 | 一小时 |" });
          it.say("方案在上面，没有问题我就开始做。");
          it.end();
        }),
      },
    ],
  },
  {
    title: "对话 · 交办卡片",
    states: [
      {
        id: "thread-dlg-running", title: "交办进行中", look: "三张卡分别交给 Agent、另一台电脑和搭档，都可以取消",
        ...handing((it) => {
          hand(it, "跑一遍基准测试，汇总各用例的耗时", "running");
          hand(it, "在真机上安装并跑一遍冒烟测试", "running", { delegation: away });
          hand(it, "审查重试逻辑的改动", "running", { delegation: { permissionMode: "approval-required", partner: { id: "pt-review", name: "代码审查" } } });
        }),
      },
      {
        id: "thread-dlg-waiting-states", title: "交办的几种中间状态", look: "三张卡依次是排队中、已接下、这一轮已结束",
        ...handing((it) => {
          hand(it, "核对官网下载页的链接", "queued");
          hand(it, "跑一遍基准测试，汇总各用例的耗时", "accepted");
          hand(it, "整理更新日志", "reported", { receipt: receipt("按版本合并了 14 条，还在核对最后两个版本。") });
        }),
      },
      {
        id: "thread-dlg-awaiting", title: "交办的任务等你处理", look: "橙字写着待审批、待回答各几件，到哪里处理",
        ...handing((it) => {
          const ref = (itemId: string, kind: string) => ({ deviceId: "MacBook", sessionId: "away-MacBook", itemId, turnId: "t1", kind, status: "pending" as const });
          hand(it, "在真机上安装并跑一遍冒烟测试", "awaiting_input", { delegation: away, pending: [ref("a1", "approval"), ref("a2", "approval"), ref("q1", "question")] });
          hand(it, "把用户表迁到新结构", "awaiting_input", { pending: [{ ...ref("a3", "approval"), deviceId: "dev-local" }] });
        }),
      },
      {
        id: "thread-dlg-completed", title: "交办完成", look: "绿字已完成，下面是结果，还没确认收到的多一个标签",
        ...handing((it) => {
          hand(it, "核对 README 的安装步骤", "completed", { receipt: receipt("安装步骤和现在的脚本一致，只有 Node 的版本号写旧了，已经改成 24。") });
          hand(it, "跑一遍基准测试，汇总各用例的耗时", "completed", { receipt: receipt("12 个用例都跑完了，最慢的是打开长对话，420 毫秒，比上一版快 80 毫秒。", { deliveredToTurnId: undefined }) });
        }),
      },
      {
        id: "thread-dlg-failed", title: "交办失败", look: "红字失败和原因，做了一部分的还写着结果",
        ...handing((it) => {
          hand(it, "给安装包签名并公证", "failed", { reason: "钥匙串里找不到签名证书" });
          hand(it, "核对官网下载页的链接", "failed", { reason: "额度用完了", receipt: receipt("前 8 个链接都能打开，后面 4 个还没核对。", { status: "failed" }) });
        }),
      },
      {
        id: "thread-dlg-cancelled", title: "交办已取消", look: "一张已取消，一张已请求取消但对方还没确认",
        ...handing((it) => {
          hand(it, "整理更新日志", "cancelled");
          hand(it, "在真机上安装并跑一遍冒烟测试", "running", { delegation: { ...away, cancelPending: true } });
        }),
      },
      {
        id: "thread-dlg-cancel-disabled", title: "取消交办失败", look: "右上提示取消交办失败和原因，卡片不变",
        ...withSetup(handing((it) => hand(it, "跑一遍基准测试，汇总各用例的耗时", "running"), { async then(stage) {
          await pressText(stage, stage.t("delegation.cancel"));
          await stage.see(stage.t("error.cancelDelegation"));
        } }), ({ on }) => on("CancelDelegation", { fail: "Internal", message: "后台服务没有响应" })),
      },
      {
        id: "thread-dlg-cancel-disabled-offline", title: "断线时不能取消交办", look: "卡片上的取消交办是灰的",
        ...handing((it) => hand(it, "跑一遍基准测试，汇总各用例的耗时", "running"), { mac: true, async then({ host, link, see, sleep, t }) {
          await see(t("delegation.cancel"));
          link(host(), "unreachable");
          await sleep(500);
        } }),
      },
      {
        id: "thread-dlg-unknown", title: "交办状态未知", look: "整张卡变淡，写着核对不上最新进度",
        ...handing((it) => hand(it, "在真机上安装并跑一遍冒烟测试", "unknown", { delegation: away, reason: "Remote connection lost" }), { see: (t) => t("delegationNote.unknown") }),
      },
      {
        id: "thread-dlg-peer-problem", title: "对方电脑没连上", look: "卡片变淡，写着那台电脑离线或正在连接",
        ...withSetup(handing((it) => {
          hand(it, "在真机上安装并跑一遍冒烟测试", "running", { delegation: to("studio", peerOf("S")) });
          hand(it, "跑一遍完整构建", "running", { delegation: to("build-server", peerOf("B")) });
          hand(it, "核对只读账号的权限", "running", { delegation: to("lab", peerOf("L")) });
        }, { see: (t) => t("peer.problem.connecting") }), (stage) => peers(stage,
          { peerId: peerOf("S"), name: "studio", state: "offline" }, { peerId: peerOf("B"), name: "build-server", state: "connecting" },
          { peerId: peerOf("L"), name: "lab", state: "error", error: "连接被重置" })),
      },
      {
        id: "thread-dlg-peer-problem-setup", title: "对方电脑还不能接活", look: "写着版本较旧，或还没允许这台交办，去哪里改",
        ...withSetup(handing((it) => {
          hand(it, "在真机上安装并跑一遍冒烟测试", "accepted", { delegation: to("studio", peerOf("S")) });
          hand(it, "跑一遍完整构建", "accepted", { delegation: to("build-server", peerOf("B")) });
        }, { see: (t) => t("peer.problem.old") }), (stage) => peers(stage,
          { peerId: peerOf("S"), name: "studio", features: {} }, { peerId: peerOf("B"), name: "build-server", state: "error", error: "RemoteDelegationDisabled" })),
      },
      {
        id: "thread-dlg-receipt-partial", title: "结果还没收完", look: "进行中的卡片上写着结果（还没收完）",
        ...handing((it) => hand(it, "跑一遍基准测试，汇总各用例的耗时", "running", { receipt: receipt("前 7 个用例跑完了，最慢的是打开长对话，420 毫秒。", { partial: true, deliveredToTurnId: undefined }) })),
      },
      {
        id: "thread-dlg-no-reply", title: "交办没有回复", look: "已完成，结果写着（无回复）",
        ...handing((it) => hand(it, "清掉旧的构建缓存", "completed", { receipt: receipt("") }), { see: (t) => t("delegation.noReply") }),
      },
      {
        id: "thread-dlg-not-sent-back", title: "结果不会自动交回", look: "展开任务详情，写着结果不会自动交回",
        ...handing((it) => unfolded(it, hand(it, "清掉旧的构建缓存", "completed", { notification: "none", delegation: { revision: 1 } })), { see: (t) => t("delegation.notSentBack") }),
      },
      {
        id: "thread-dlg-base-access", title: "跨电脑交办的起点", look: "卡上写着授权，详情里是项目副本的位置和从哪个提交开始",
        ...handing((it) => unfolded(it, hand(it, "在真机上安装并跑一遍冒烟测试", "running", { delegation: {
          ...away, effectiveAccess: "collaborate", workspace: { path: "/Users/demo/mobile-worktrees/smoke-test", repositories: ["mobile"], notice: "这是项目的一份副本，改动不影响原来的目录。" },
          base: { type: "Branch", value: "main", resolvedCommit: "4f2a9c1e0b7d3a6f5e8c2b1d0a9f8e7d6c5b4a39" },
        } })), { see: (t) => t("delegation.base") }),
      },
      {
        id: "thread-delegation-details", title: "展开任务详情", look: "列出当时的授权、任务起点和结果去向",
        ...handing((it) => unfolded(it, hand(it, "给安装包签名并公证", "completed", {
          delegation: {
            permissionMode: "full-access", permissionRequest: { harness: "codex", parentMode: "auto", requestedMode: "full-access", decision: "allowOnce" },
            base: { type: "Commit", value: "4f2a9c1e0b7d3a6f5e8c2b1d0a9f8e7d6c5b4a39" },
          },
          receipt: receipt("安装包已签名，公证通过。"),
        })), { see: (t) => t("delegation.delivered") }),
      },
      {
        id: "thread-dlg-result-summary", title: "交回结论，带遗留问题", look: "只做完一部分：结论、遗留问题，橙底写着需要你决定什么",
        ...handing(upgrade, { see: (t) => t("result.decision") }),
      },
      {
        id: "thread-dlg-result-summary-full", title: "展开完整回复", look: "结论换成 Agent 的完整回复，按钮变成收起全文",
        ...handing((it) => setExpanded(it.id, upgrade(it), true), { see: (t) => t("result.brief") }),
      },
      {
        id: "thread-dlg-result-unsubmitted", title: "Agent 没有提交结论", look: "灰字写明没有提交，下面是截取的回复，可以展开",
        ...handing((it) => {
          const reply = ["首页", "下载页", "更新日志", "定价页", "帮助中心", "联系我们", "隐私条款", "服务条款", "博客", "招聘", "状态页"]
            .map((page) => `- ${page}：链接都能打开，图片和文字没有错位。`).join("\n");
          hand(it, "核对官网各个页面", "completed", { receipt: receipt(reply, { summary: { submitted: false, text: reply } }) });
        }, { see: (t) => t("result.notSubmitted") }),
      },
      {
        id: "thread-dlg-result-blocked", title: "遇到阻碍没法继续", look: "灰字写着遇到阻碍，下面是卡在哪里和要你决定的事",
        ...handing((it) => hand(it, "给安装包签名并公证", "completed", { receipt: receipt("证书在十二月二十日过期了，没法签名。", { summary: {
          submitted: true, outcome: "blocked", text: "签名证书已经过期，公证被拒绝。换上新证书后可以接着做，其余步骤都准备好了。", decision: "用谁的账号续证书？",
        } }) }), { see: (t) => t("result.blocked") }),
      },
      {
        id: "thread-dlg-taken-over", title: "交办由别的对话接手", look: "卡片下面写着现在由哪个对话接手，或那个对话已打不开",
        setup: ({ local, talk }) => talk("把发布前的检查分下去", (it) => {
          it.say("分给别的 Agent 做，结果会交回这里。");
          hand(it, "跑一遍全部测试，列出失败的用例", "running", { takenOverBy: idOf(local, "核对发布截图") });
          hand(it, "整理更新日志", "completed", { takenOverBy: "gone", receipt: receipt("按版本合并了 14 条。") });
          it.end();
        }),
        async open({ chat, see, t }) {
          await chat("把发布前的检查分下去");
          await see(t("handoff.takenOverGone"));
        },
      },
    ],
  },
  {
    title: "对话 · 换 Agent",
    states: [
      {
        id: "thread-handoff-hint", title: "选了别的 Agent", look: "输入框上方写着发送后在新对话里继续，由谁接着做",
        ...finished({ then: () => pick() }),
      },
      {
        id: "thread-handoff-hint-remote", title: "选了另一台电脑的 Agent", look: "写着由 MacBook 上的 Agent 接着做",
        ...finished({ then: () => pick("MacBook:claude:personal", { peerId: MACBOOK }) }),
      },
      {
        id: "thread-handoff-busy", title: "进行中不能换 Agent", look: "提示变橙，写着先停止或等它结束",
        ...shown("整理发布检查表", (it) => {
          it.say("检查表列好了，正在跑测试。");
          it.tool({ command: "pnpm test", status: "running", startedAt: Date.now() - 12_000 });
        }, { async then({ find, t }) {
          pick();
          await find("button", t("handoff.preview"));
        } }),
      },
      {
        id: "thread-handoff-preview", title: "预览要带过去的内容", look: "弹窗分段列出会带到新对话的内容和大小",
        ...finished({ then: previewing }),
      },
      {
        id: "thread-handoff-preview-loading", title: "正在读取预览", look: "弹窗里转圈",
        ...withSetup(finished({ then: previewing }), ({ on }) => on("PreviewHandoff", { hang: true })),
      },
      {
        id: "thread-handoff-preview-failed", title: "预览读取失败", look: "弹窗里红字写着没读到内容和原因",
        ...withSetup(finished({ then: previewing }), ({ on }) => on("PreviewHandoff", { fail: "Internal", message: "后台服务没有响应" })),
      },
    ],
  },
  {
    title: "对话 · 话题",
    states: [
      {
        id: "thread-topic-new", title: "新话题开场", look: "首页标题是想把哪件事聊清楚，输入框的灰字也不同",
        async open({ local, see, t }) {
          newTopic(idOf(local, SITE));
          await see(t("topic.heading"));
        },
      },
      {
        id: "thread-topic-proposal", title: "Domo 提议的话题", look: "几张卡写着要定什么，可以换 Agent，逐个或全部开始",
        async open({ chat, see, t }) {
          await chat(SITE);
          await see(t("topic.startAll"));
        },
      },
      {
        id: "thread-topic-proposal-starting", title: "话题正在开始", look: "点了开始的那张按钮转圈，不能再点",
        setup: ({ on }) => on("OpenTopic", { hang: true }),
        async open({ chat, click, t }) {
          await chat(SITE);
          await click("button", t("topic.startOf", { title: "定价页怎么写" }));
        },
      },
      {
        id: "thread-topic-start-failed", title: "话题没能开始", look: "那张卡下面红字写着原因，可以再点开始",
        async open({ chat, click, see, t }) {
          await chat(SITE);
          await click("button", t("topic.startOf", { title: "旧内容去留" }));
          await see(t("topic.startFailed", { reason: "" }));
        },
      },
      {
        id: "thread-topic-permission-blocked", title: "Agent 权限高于主对话", look: "Agent 菜单里那一项不能选，写着权限高于主对话",
        setup: ({ runtime }) => runtime("rt-pi", { discoveryStatus: "ready", cliVersion: "0.60.1", models: [{ id: "sonnet", label: "Sonnet 5.6", optionDescriptors: [] }] }),
        async open({ chat, click, see, t }) {
          await chat(SITE);
          await click("button", new RegExp(t("topic.assistantOf", { title: "定价页怎么写", name: "" })));
          await see(t("topic.permission"));
        },
      },
      { id: "thread-topic-first-failed", title: "话题的第一句没发出去", look: "红字写着话题已建好、第一句没发出去，可以重发", ...proposed("failed", "topic.firstFailed") },
      { id: "thread-topic-first-unconfirmed", title: "第一句可能没送到", look: "灰字请你打开话题看看", ...proposed("unconfirmed", "topic.firstUnconfirmed") },
      {
        id: "thread-topic-result", title: "话题交回结论", look: "主对话里单独一张卡，写着结论和遗留问题",
        open: returned(2),
      },
      {
        id: "thread-topic-result-topic", title: "话题里看交回的结论", look: "写着已交给主对话和第几次交回，可以去主对话",
        async open({ chat, see, t }) {
          await chat("发版流程");
          await see(t("topic.toMain"));
        },
      },
      { id: "thread-topic-result-long", title: "很长的结论先折叠", look: "只露出开头几行，下面可以展开全部", ...concluded(LONG_CONCLUSION, ["灰度期间由谁盯崩溃率", "旧版本保留多久"], true) },
      { id: "thread-topic-result-outdated", title: "结论已有更新", look: "旧的那张卡变淡，写着已有更新", open: returned(1) },
      {
        id: "thread-topic-result-undelivered", title: "主对话还没收到结论", look: "蓝色标签写着主对话尚未确认收到",
        ...concluded("安装包先放给 5% 的用户，24 小时没有新增崩溃再放到全部。", ["灰度期间由谁盯崩溃率", "旧版本保留多久"], false),
      },
      {
        id: "thread-topic-full", title: "话题快满了", look: "输入框上方橙字提醒，可以开新话题并归档当前",
        async open({ chat, see, t }) {
          await chat("官网首页要不要保留现在的长页面结构，还是拆成几个独立页面");
          await see(t("topic.full"));
        },
      },
      {
        id: "thread-topic-full-busy", title: "话题快满了，还在进行", look: "提醒还在，两个开新话题的按钮是灰的",
        setup({ local }) {
          const topic = new Talk(local, idOf(local, "官网首页要不要保留现在的长页面结构，还是拆成几个独立页面"));
          topic.ask("三页各放什么？列个提纲", ago(20));
          topic.add({ type: "agentMessage", status: "running", text: "先按访客要做的事来分：" });
        },
        async open({ chat, see, t }) {
          await chat("官网首页要不要保留现在的长页面结构，还是拆成几个独立页面");
          await see(t("topic.full"));
        },
      },
    ],
  },
  {
    title: "对话 · 概览卡片",
    states: [
      {
        id: "thread-overview-info", title: "对话信息", look: "右侧卡片：项目、文件夹、电脑、Agent、上下文和额度", size: WIDE,
        setup: ({ talk }) => talk("补导出功能的测试", (it) => {
          it.say("补了 6 个用例，全部通过。");
          it.daemon.append(it.id, {
            type: "UsageUpdated", runId: it.daemon.sessions.get(it.id)!.run!.id, inputTokens: 92_000, outputTokens: 6_400, contextUsedTokens: 73_600, contextLimitTokens: 200_000,
          });
          it.end();
        }),
        open: opened("补导出功能的测试"),
      },
      { id: "thread-overview-info-scratch", title: "没有项目的对话信息", look: "项目一行写着无项目", size: WIDE, open: opened("检查 codex CLI 更新") },
      { id: "thread-overview-info-domo", title: "Domo 的对话信息", look: "项目一行写着它负责的几个项目", size: WIDE, async open(stage) {
        await stage.chat(SITE);
        togglePanels();
        await stage.find("complementary", stage.t("overview.title"));
      } },
      { id: "thread-overview-info-remote", title: "另一台电脑的对话信息", look: "文件夹一行只显示路径，点不开", size: WIDE, open: opened("检查移动端构建") },
      {
        id: "thread-overview-open-failed", title: "打不开文件夹", look: "点文件夹后，右上提示打不开和路径", size: WIDE,
        main: [{ call: "shellOpenDirectory", result: false }],
        async open(stage) {
          await opened("核对开发流程")!(stage);
          await stage.click("button", new RegExp("^" + stage.t("overview.openFolder")));
          await stage.see(stage.t("overview.openFolderFailed"));
        },
      },
      {
        id: "thread-overview-sections", title: "计划、文件、任务和命令", look: "分区列出计划、改动的文件、一起做的任务和命令，多的收起", size: [1480, 980],
        ...shown("发布前的收尾", (it) => {
          it.add({ type: "plan", status: "running", steps: steps(2) });
          for (const [at, path] of ["src/lib/retry.ts", "src/lib/client.ts", "src/api/export.ts", "src/pages/Settings.tsx", "docs/release.md", "README.md", "package.json"].entries()) {
            edit(it, path, "const retry = 1;\n", "const retry = 3;\n".repeat(at + 1));
          }
          hand(it, "跑一遍基准测试，汇总各用例的耗时", "running");
          hand(it, "核对 README 的安装步骤", "completed", { receipt: receipt("安装步骤和现在的脚本一致。") });
          helper(it, "completed", "核对设置页的标题和间距", { agentName: "设置页" });
          for (const command of ["git status", "pnpm lint", "pnpm typecheck", "pnpm test lib"]) it.tool({ command, ...took(4) });
          it.tool({ command: "pnpm test e2e", status: "failed", exitCode: 1, output: "1 failed\n", ...took(9) });
          it.tool({ command: "pnpm build", status: "running", startedAt: Date.now() - 12_000 });
          it.approve({ tool: { command: "git push origin main" } });
        }, {
          see: (t) => t("overview.moreCommands", { count: 4 }),
          // 屏幕不够高时放不下全部分区，停在最下面。
          then: async (stage) => (await stage.until(() => [...document.querySelectorAll("button")].find((node) => node.textContent!.includes(stage.t("overview.moreCommands", { count: 4 }))), "收起的命令")).scrollIntoView({ block: "end" }),
        }),
      },
      {
        id: "thread-overview-narrow", title: "窄窗口概览收成按钮", look: "右侧卡片消失，点标题栏按钮弹出来", size: [900, 640],
        async open({ chat, click, t }) {
          await chat("登录改成验证码方式");
          await click("button", t("overview.title"));
        },
      },
    ],
  },
  {
    title: "Domo · 派出的任务",
    states: [
      {
        id: "thread-dispatch-dock", title: "派出的任务等你批准", look: "输入框上方的卡片写着哪个任务、要运行什么，可以前后翻",
        ...dispatched({
          把用户表迁到新结构: {
            need: "是否批准：运行 pnpm migrate --env production",
            run: (it) => it.approve({ tool: { command: "pnpm migrate --env production" }, prompt: "这一步会改动线上的数据", options: ["allowOnce", "allowSession", "deny"] }),
          },
          给安装包签名: { need: "是否批准：运行 pnpm sign --release", run: (it) => it.approve({ tool: { command: "pnpm sign --release" } }) },
        }, (t) => t("domo.askApproval")),
      },
      {
        id: "thread-dispatch-dock-answer", title: "派出的任务在提问", look: "写着等你回答和问题，点去处理打开那个任务",
        ...dispatched({ 发布更新日志: {
          need: "更新日志先发内测群，还是直接放到官网？",
          run: (it) => it.question("更新日志先发内测群，还是直接放到官网？", [{ id: "beta", label: "内测群" }, { id: "site", label: "官网" }]),
        } }, (t) => t("domo.askAnswer")),
      },
      {
        id: "thread-dispatch-dock-error", title: "派出的任务出错了", look: "红字写着任务出错了和原因，点去处理打开那个任务",
        ...dispatched({ 给安装包签名并公证: { need: "钥匙串里找不到签名证书", state: "failed", run: (it) => it.end("failed", "钥匙串里找不到签名证书") } }, (t) => t("domo.askError")),
      },
      {
        id: "thread-dispatch-dock-far", title: "没连上的电脑有事等你", look: "只有任务名、要决定什么和去处理",
        setup({ local }) {
          const main = chief(local);
          main.say("真机测试派到 lab 上了，有结果我会告诉你。");
          main.end();
          board(local, main.id, { needs: [{
            title: "是否批准：运行 pnpm device:install", detail: "真机安装测试", place: { peerId: peerOf("L"), projectId: "p-tenon", runtimeId: "rt-codex" },
            link: { type: "session", sessionId: "far", peerId: peerOf("L") }, ...minutes(3),
          }] });
        },
        async open({ chat, see, t }) {
          await chat(CHIEF);
          await see(t("domo.handle"));
        },
      },
    ],
  },
  {
    title: "Domo · 任务面板",
    states: [
      {
        id: "panel-board", title: "任务面板", look: "上面一行摘要，下面分成等你决定、进行中和已结束",
        ...boarded({
          needs: [NEED],
          tasks: [
            { title: "真机安装测试", detail: "装好了，正在跑冒烟测试。", ...RUNNING, ...THERE, ...minutes(1) },
            { title: "运行数据库迁移", status: "等 Domo", ...HERE, ...minutes(8) },
            { title: "构建安装包并检查签名、公证和自动更新", detail: "额度用完了", status: "出错", tone: "error", ...THERE, ...minutes(95) },
          ],
          finished: FINISHED,
        }, (t) => t("domo.doing", { count: 2 })),
      },
      {
        id: "input-domo-summary-quiet", title: "没有进行中的任务", look: "摘要写着没有进行中的任务，只剩已结束的",
        ...boarded({ finished: FINISHED }, (t) => t("domo.quiet")),
      },
      {
        id: "panel-board-empty", title: "还没有派出任务", look: "头像下面写着还没有派出任务，提示怎么用",
        ...boarded({}, (t) => t("domo.empty")),
      },
      {
        id: "panel-board-more", title: "已结束的任务太多", look: "只列最近几个，下面写着再显示几个",
        ...boarded({
          tasks: [{ title: "真机安装测试", detail: "装好了，正在跑冒烟测试。", ...RUNNING, ...THERE, ...minutes(1) }],
          finished: ["整理更新日志", "核对官网下载页", "跑基准测试", "核对安装步骤", "更新截图", "补断线重连的用例", "清理旧的构建缓存", "升级依赖"]
            .map((title, at) => ({ title, ...DONE, ...HERE, ...minutes(60 + at * 95) })),
        }, (t) => t("sidebar.showMore", { count: 3 })),
      },
      {
        id: "panel-board-no-link", title: "点不开的任务", look: "只是记录，点了没有反应，太长的文字截断",
        ...boarded({
          needs: [{ title: "旧博客有 40 篇，全部迁移要两天，只迁移近一年的要半天。先迁哪些？其余的是跳转到新首页，还是直接下线？", detail: "旧内容去留", ...minutes(5) }],
          tasks: [{ title: "核对官网、下载页、更新日志和帮助中心里全部对外链接是否还能打开", detail: "首页和下载页已经核对，帮助中心有 120 个链接，正在逐个打开。打不开的先记在表里，最后一起改，不会中途来问你。", ...RUNNING, ...minutes(12) }],
          finished: [{ title: "和设计师对齐首屏的文案", ...DONE, ...minutes(300) }],
        }, () => "旧内容去留", { link: false }),
      },
      {
        id: "panel-board-button", title: "标题栏的任务按钮", look: "右上角的按钮带橙色数字，几件等你决定",
        ...boarded({ needs: [NEED, { title: "是否公开崩溃统计？", detail: "整理发布说明", ...HERE, ...minutes(20) }] }, () => CHIEF, { show: false }),
      },
    ],
  },
] satisfies StateGroup[];
