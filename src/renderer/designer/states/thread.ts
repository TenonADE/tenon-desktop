import {
  delegationItemStatus, type ApprovalItem, type Attachment, type CompactionItem, type ContextSection, type Delegation, type DiffContent, type QuestionBatchItem,
  type QuestionItem, type SubagentItem, type ToolItem, type ToolKind, type TurnError,
} from "@tenonade/protocol";
import { handedOff, totalTokens } from "../../lib/mock/usage-demo";
import { exportQuestions, fileQuestions } from "../../lib/mock/topics-demo";
import { itemsOf, type MockDaemon } from "../../lib/mock/mock-daemon";
import { setExpanded } from "../../components/thread/scope";
import { openMessage } from "../../state/actions";
import { drawPicture } from "../pictures";
import type { ReadSessionImage } from "../session-images";
import type { Stage } from "./kit/stage";
import { Talk, type NewItem, type TalkOptions } from "./kit/talk";
import type { DesignState, StateGroup } from "./kit/types";

const ROOT = "~/Developer/tenon";
const MINUTE = 60_000;

// —— 造对话 ——

/** 用户在几秒之前说的话。 */
export const ago = (seconds: number) => ({ turn: { startedAt: Date.now() - seconds * 1000 } });

interface Shown extends Omit<TalkOptions, "ask" | "on"> {
  /** 放在 MacBook 上，那台是旧版。 */
  mac?: boolean;
  /** 放在 Domo 的对话里。 */
  domo?: boolean;
  /** 画面到了才会有的文字。 */
  see?: (t: Stage["t"]) => string;
  /** 打开对话以后再做什么。 */
  then?: DesignState["open"];
}

/** 造一个对话并打开。第一句话就是标题，是一分半钟前说的，fill 写助手做了什么。 */
export function shown(title: string, fill: (it: Talk) => void, { mac, domo, see, then, ...options }: Shown = {}): Pick<DesignState, "setup" | "open"> {
  const name = domo ? `Domo：${title}` : title;
  return {
    setup({ local, host, talk }) {
      const start = (it: Talk) => {
        it.ask(title, ago(95));
        fill(it);
      };
      if (domo) start(new Talk(local, local.createAgent("rt-claude", ["p-tenon"], { title: name, updatedAt: Date.now() }).id));
      else talk(title, start, { ...options, ...(mac && { on: host() }), ask: null });
    },
    async open(stage) {
      await stage.chat(name);
      if (see) await stage.see(see(stage.t));
      await then?.(stage);
    },
  };
}

/** 只换设置，画面照 state 的。 */
export const withSetup = (state: Pick<DesignState, "setup" | "open">, setup: (stage: Stage) => void): Pick<DesignState, "setup" | "open"> =>
  ({ ...state, setup: (stage) => { setup(stage); state.setup!(stage); } });

/** 早先结束的一轮：几分钟前说的，用了几秒。 */
function past(it: Talk, text: string, minutes: number, seconds: number, reply: string): void {
  const startedAt = Date.now() - minutes * MINUTE;
  it.ask(text, { turn: { startedAt } });
  it.say(reply);
  it.daemon.append(it.id, { type: "TurnEnded", turnId: it.turnId, status: "completed", endedAt: startedAt + seconds * 1000 });
}

export const sessionOf = (daemon: MockDaemon, title: string) => [...daemon.sessions.values()].find(({ session }) => session.title === title)!;

/** 交给 MacBook 的那个任务，来源写成电脑的名称。 */
export function nameOrigin({ host }: Stage): void {
  const { session } = sessionOf(host(), "受托：真机安装测试");
  host().update(session.id, { ...session, delegatedFrom: { ...session.delegatedFrom!, deviceId: "Mac mini" } });
}

// —— 步骤 ——

/** 这些内容一打开就是展开的。 */
const unfold = (it: Talk, ...ids: string[]) => ids.forEach((id) => setExpanded(it.id, id, true));

/** 一组步骤的摘要一打开就是展开的，first 是其中第一步。 */
const unfoldSteps = (it: Talk, first: string, ...steps: string[]) => unfold(it, `steps:${first}`, ...steps);

/** 用了几秒的步骤。 */
export const took = (seconds: number) => ({ startedAt: Date.now() - 80_000, endedAt: Date.now() - 80_000 + seconds * 1000 });

/** 对一个文件做的一步。 */
export const onFile = (kind: ToolKind, path: string, extra: Partial<ToolItem> = {}): Partial<ToolItem> =>
  ({ kind, title: kind, locations: [{ path: `${ROOT}/${path}` }], ...extra });

const lines = (text: string) => text.split("\n").length - 1;
export const diff = (path: string, oldText: string, newText: string): DiffContent =>
  ({ type: "diff", path, hunks: [{ oldStart: 12, newStart: 12, oldText, newText }], additions: lines(newText), deletions: lines(oldText), truncated: false });

/** 改一个文件，path 相对项目目录。 */
export const edit = (it: Talk, path: string, oldText: string, newText: string) =>
  it.tool(onFile("edit", path, { content: [diff(`${ROOT}/${path}`, oldText, newText)] }));

// —— 其他条目 ——

/** 处理过的审批。 */
function decided(it: Talk, command: string, item: Partial<ApprovalItem>): void {
  const parentItemId = it.tool({ command, status: item.decision?.startsWith("allow") ? "completed" : "cancelled" });
  it.add({
    type: "approval", parentItemId, status: "answered", prompt: `运行 \`${command}\``, options: ["allowOnce", "allowSession", "allowAlways", "deny", "cancel"],
    ...(item.decision && { decidedBy: "user" as const }), ...item,
  });
}

const ENVIRONMENTS: QuestionItem["options"] = [{ id: "staging", label: "预发" }, { id: "production", label: "正式" }];
/** 处理过的提问。 */
function asked(it: Talk, item: Partial<QuestionItem>): void {
  const parentItemId = it.tool({ kind: "other", title: "AskUserQuestion" });
  it.add({
    type: "question", parentItemId, status: "answered", prompt: "发到哪个环境？", options: ENVIRONMENTS,
    multiSelect: false, allowFreeText: true, secret: false, ...item,
  });
}
const STAGING = { selected: ["staging"], text: "先放一天，没问题再发正式" };

/** 带子对话的子助手。名字、工具数和用时在协议补上之前要断言。 */
export function helper(it: Talk, status: SubagentItem["status"], task: string, facts: { agentName?: string; toolCount?: number; durationMs?: number } = {}): string {
  const id = it.daemon.id("item");
  const child = it.daemon.createSession("p-tenon", "rt-claude", { kind: "subagent", readOnly: true, canDelegate: false, parentSessionId: it.id, parentItemId: id, title: task });
  return it.add({ type: "subagent", id, childSessionId: child.id, status, task, ...(status === "completed" && { result: "核对完了" }), ...facts } as NewItem);
}

/** 三个都做完的子助手，收成一组。返回这一组的 id。 */
function helpers(it: Talk): string {
  const first = helper(it, "completed", "核对设置页的标题和间距", { agentName: "设置页", toolCount: 20, durationMs: 444_000 });
  helper(it, "completed", "核对用量页在大字号下的排版", { agentName: "用量页", toolCount: 8, durationMs: 96_000 });
  helper(it, "completed", "核对终端的底色", { agentName: "终端", toolCount: 3, durationMs: 42_000 });
  it.say("三个页面都核对过了，只有终端的底色和设计稿不一致。");
  it.end();
  return first;
}

/** 整理过的 Domo 对话，卡片是展开的。 */
function refresh(it: Talk, sections: ContextSection[]): void {
  it.say("好的，有进展我会告诉你。");
  it.end();
  unfold(it, it.add({ type: "contextRefresh", turnId: undefined, trigger: "manual", sections, estimatedTokens: totalTokens(sections) }));
}

/** 派出去的任务，只写状态。 */
function sent(it: Talk, id: string, task: string, state: Delegation["state"]): void {
  const { session } = it.daemon.sessions.get(it.id)!;
  it.add({ type: "delegation", status: delegationItemStatus(state), task, notification: "after_turn", delegation: {
    type: "Delegation", id, rootSessionId: it.id, parentSessionId: it.id, childSessionId: it.daemon.createSession("p-tenon", "rt-claude", { title: task }).id, depth: 1,
    deviceId: "dev-local", runtimeId: session.runtimeId, projectId: session.projectId, state, permissionMode: "auto", revision: 0,
  } });
}

const batch = (it: Talk) => it.daemon.askQuestions(it.id, it.turnId, exportQuestions);

const FIELDS = [
  "客户名称", "联系人", "手机号", "邮箱", "所属行业", "所在城市", "客户来源", "客户等级", "负责人", "创建时间", "最近跟进", "下次跟进",
  "跟进记录", "合同数量", "合同总额", "已回款", "未回款", "开票抬头", "收货地址", "备注", "标签", "自定义字段",
];
/** 停在提问卡上，long 时前面还有一段很长的说明。 */
const batchOf = (options: Shown, long = false) => shown("客户列表的导出怎么做", (it) => {
  it.say("我看了代码：客户列表最多的一家有 8 万行，字段里有手机号。先定下面几件事。");
  if (long) it.say(`会导出这些字段：\n\n${FIELDS.map((name) => "- " + name).join("\n")}`);
  batch(it);
  it.end();
}, options);
/** 处理过的提问卡。 */
const settledBatch = (item: Pick<QuestionBatchItem, "status" | "results">) => shown("客户列表的导出怎么做", (it) => {
  it.say("我看了代码：客户列表最多的一家有 8 万行，字段里有手机号。先定下面几件事。");
  it.add({ type: "questionBatch", questions: exportQuestions, ...item });
  it.end();
});
const question = (item: Partial<QuestionItem>) => shown("把新版本发出去", (it) => {
  asked(it, item);
  if (item.answer) it.say("好，先发到预发环境。");
  if (item.status !== "pending") it.end();
});

const compaction = (item: Partial<CompactionItem>) => shown("把剩下的接口也迁移完", (it) => {
  it.say("还剩 6 个接口，先迁移读取类的。");
  it.add({ type: "compaction", beforeTokens: 172_000, ...item });
  if (item.status === "running") return;
  it.say("接着迁移写入类的接口。");
  it.end();
});

const failure = (reason: string, error?: TurnError) => shown("整理接口文档", (it) => {
  it.say("我先读一下现有的接口定义。");
  it.end("failed", reason, error);
});

// —— 图片 ——

const picture = (it: Talk, name: string) => it.file(name, drawPicture(name));

const ATTACHED = "按截图调整首页";
/** 用户的消息带着附件。 */
const attached = (files: (it: Talk) => [Attachment, ...Attachment[]]): Pick<DesignState, "setup" | "open"> => ({
  setup: ({ talk }) => talk(ATTACHED, (it) => {
    it.ask("照着这些改，做完告诉我", { ...ago(95), message: { attachments: files(it) } });
    it.say("好，我逐项对照着改。");
    it.end();
  }, { ask: null }),
  open: ({ chat }) => chat(ATTACHED),
});

/** 协议补上 ReadSessionImage 后直接用 on。 */
const onReadImage = ({ on }: Stage, reply: unknown, when: Partial<ReadSessionImage> = {}) =>
  on("ReadSessionImage" as "ReadAttachment", reply as { hang: true }, when as object);

/** 回复里带两张项目里的截图。 */
const reply = shown("核对首页截图", (it) => {
  it.say("两张都是今天重新截的，和线上一致：\n\n![首页](docs/screens/首页.png) ![下载页](docs/screens/下载页.png)\n\n设置页没有改，还是上一版的 [设置页.png](docs/screens/设置页.png)");
  it.end();
});
/** 回复里带一张网上的图。 */
const external = shown("下载量怎么样", (it) => {
  it.say("最近 12 周涨了两倍，最后一周略有回落：\n\n![下载量](https://example.com/images/downloads.png)\n\n回落是因为节假日，工作日的数字没有变。");
  it.end();
});

// —— 操作界面 ——

export const BOTTOM = 1e6;
/** 消息流滚到离顶边多远。 */
export async function scrollTo({ until, sleep }: Stage, top: number): Promise<void> {
  const feed = await until(() => [...document.querySelectorAll<HTMLElement>(".tn-feed *")]
    .find((node) => node.scrollHeight > node.clientHeight + 80 && /auto|scroll/.test(getComputedStyle(node).overflowY)), "能滚动的消息流");
  await sleep(500);
  feed.scrollTop = top;
  await sleep(300);
}

/** 正好这么长的计时不再到点，让一闪而过的画面停住。 */
function freeze(ms: number): void {
  const { setTimeout } = window;
  window.setTimeout = ((run: () => void, delay?: number) => delay === ms ? 0 : setTimeout(run, delay)) as typeof setTimeout;
}

/** 不碰设计师的剪贴板。 */
const clipboard = (write: () => Promise<void>) => { navigator.clipboard.writeText = write; };

export default [
  {
    title: "对话 · 消息流",
    states: [
      // 加载和空白
      {
        id: "thread-blank-loading", title: "对话正在加载", look: "消息流正中转圈，写着正在加载",
        setup: ({ local, on }) => on("Subscribe", { hang: true }, { sessionId: sessionOf(local, "核对开发流程").session.id }),
        async open({ chat, see, t }) {
          await chat("核对开发流程");
          await see(t("blank.loading"));
        },
      },
      {
        id: "thread-blank-failed", title: "对话加载失败", look: "居中卡片写明原因，可以重试",
        setup: ({ local, on }) => on("Subscribe", { fail: "Internal", message: "读取对话记录时出错" }, { sessionId: sessionOf(local, "核对开发流程").session.id }),
        async open({ chat, see, t }) {
          await chat("核对开发流程");
          await see(t("blank.failed"));
        },
      },
      {
        id: "thread-blank-offline", title: "没连上时打开对话", look: "消息流正中写着连上电脑后显示内容",
        setup: ({ host, on }) => on("Subscribe", { hang: true }, { sessionId: sessionOf(host(), "检查移动端构建").session.id }),
        async open({ chat, host, link, see, t }) {
          await chat("检查移动端构建");
          link(host(), "unreachable");
          await see(t("blank.offline"));
        },
      },
      {
        id: "thread-blank-empty", title: "空对话", look: "正中提示在下面说说要做的事",
        setup: ({ talk }) => talk("空对话", undefined, { ask: null }),
        async open({ chat, see, t }) {
          await chat("空对话");
          await see(t("blank.empty"));
        },
      },
      {
        id: "thread-blank-empty-readonly", title: "只能看的空对话", look: "正中只写还没有内容",
        // 只能看的对话只有子助手的。
        setup: ({ talk }) => talk("分头核对三个页面", (it) => helper(it, "running", "核对设置页的标题和间距")),
        async open({ chat, see, t }) {
          await chat("核对设置页的标题和间距");
          await see(t("blank.emptyReadOnly"));
        },
      },
      {
        id: "thread-offline-dim", title: "断线时消息流置灰", look: "消息流变淡，仍可翻看，顶部提示正在重连",
        setup: nameOrigin,
        async open({ chat, host, link, see, sleep }) {
          await chat("受托：真机安装测试");
          await see("在真机上安装并跑一遍冒烟测试");
          link(host(), "unreachable");
          await sleep(300);
        },
      },
      // 一轮的进度和结果
      {
        id: "thread-turn-starting", title: "助手正在启动", look: "消息流末尾有动画，写着启动中，不计时",
        setup: ({ on }) => on("SendTurn", { hang: true }),
        async open({ chat, fill, click, see, t }) {
          await chat("核对开发流程");
          await fill(t("composer.messageLabel"), "再跑一遍测试");
          await click("button", t("composer.send"));
          await see(t("turn.starting"));
        },
      },
      {
        id: "thread-turn-running", title: "正在回复", look: "末尾有动画、已用时间和正在做什么",
        ...shown("解释一下重试逻辑", (it) => {
          it.tool(onFile("read", "src/lib/retry.ts", took(2)));
          it.add({ type: "agentMessage", status: "running", text: "重试分三档，每一档都有上限：\n\n1. 前 3 次间隔 1 秒，多数网络抖动在这里就恢复了。\n2. 之后每次翻倍，最长 60 秒" });
        }, { see: (t) => t("steps.replying") }),
      },
      {
        id: "thread-turn-background", title: "回复完，后台还在跑", look: "末尾写着后台还在跑",
        ...shown("后台跑一遍完整构建", (it) => {
          it.say("构建放到后台跑了，大约要几分钟，跑完我再说结果。");
          it.end();
        }, { session: { background: true }, see: (t) => t("turn.background") }),
      },
      {
        id: "thread-turn-interrupted", title: "一轮被中断", look: "卡片末行写着已中断",
        ...shown("把 README 按新目录重写", (it) => {
          it.tool(onFile("read", "README.md", took(1)));
          it.say("好的，先核对现在的目录结构。");
          it.end("cancelled");
        }, { see: (t) => t("turn.interrupted") }),
      },
      { id: "thread-fail-other", title: "失败：没有分类", look: "红底块写着这一轮失败了，下面是原因", ...failure("助手进程意外退出（代码 1）") },
      {
        id: "input-thread-run-failed", title: "助手进程停掉了", look: "回复下面一条红底块，只写着运行失败",
        ...shown("整理接口文档", (it) => {
          it.say("我先读一下现有的接口定义。");
          it.end();
          it.daemon.append(it.id, { type: "RunEnded", runId: it.daemon.sessions.get(it.id)!.run!.id, status: "failed" });
        }, { see: (t) => t("error.runFailed") }),
      },
      {
        id: "thread-fail-quota", title: "失败：额度用完", look: "红底块写明额度用完和恢复时间",
        ...failure("本周的额度已经用完", { kind: "quota_exhausted", retryAt: Date.now() + 26 * 60 * MINUTE }),
      },
      { id: "thread-fail-classified", title: "失败：限流", look: "红底块写明限流和恢复时间", ...failure("每分钟请求数超过上限", { kind: "rate_limited", retryAt: Date.now() + 25 * MINUTE }) },
      { id: "thread-fail-classified-overloaded", title: "失败：服务繁忙", look: "红底块写着服务繁忙", ...failure("服务端返回 529，已自动重试 3 次", { kind: "overloaded" }) },
      { id: "thread-fail-classified-model", title: "失败：模型不存在", look: "红底块提示换一个模型", ...failure("找不到模型 opus-4", { kind: "model_not_found" }) },
      { id: "thread-fail-classified-transport", title: "失败：连接中断", look: "红底块写着连接中断", ...failure("等待回复时连接被断开", { kind: "transport" }) },
      { id: "thread-fail-classified-auth", title: "失败：登录失效", look: "红底块提示在终端重新登录", ...failure("登录凭证已过期", { kind: "authentication_failed" }) },
      {
        id: "thread-fail-remote-auth", title: "失败：另一台要重新登录", look: "红底块提示到 MacBook 上重新登录",
        setup: ({ talk, hostId, host }) => talk("在 MacBook 上跑测试", (it) => {
          it.daemon.switchRuntime(it.id, "MacBook:claude:personal", { peerId: hostId(host()) });
          it.ask("在 MacBook 上跑测试", ago(95));
          it.say("我先看一下测试配置。");
          it.end("failed", "登录凭证已过期", { kind: "authentication_failed" });
        }, { ask: null }),
        async open({ chat, see }) {
          await chat("在 MacBook 上跑测试");
          await see("登录凭证已过期");
        },
      },
      {
        id: "thread-fail-plugin", title: "失败：插件出错", look: "红底块写明处理办法，详情里是报错原文",
        ...shown("调整登录页的边框", (it) => {
          it.say("边框改用统一的颜色。");
          it.add({ type: "pluginActivity", pluginId: "checks", phase: "turnEnding", status: "failed", message: "检查未通过：src/login.css" });
          it.end("failed", "检查未通过：src/login.css 第 12 行的颜色没有用统一变量", { kind: "plugin" });
        }, { then: ({ click, t }) => click("button", t("common.details")) }),
      },
      {
        id: "thread-error-card", title: "回复中间的报错", look: "一条红底报错夹在回复中间，这一轮没有停",
        ...shown("核对安装说明", (it) => {
          it.say("我先对照 README 核对安装步骤。");
          it.add({ type: "error", status: "failed", message: "读取图片时出错，已跳过这张图", retryable: false });
          it.say("安装步骤和现在的命令一致，只有一张截图没能核对。");
          it.end();
        }),
      },
      {
        id: "thread-notice", title: "系统提示行", look: "信息图标加一行说明，夹在回复中间",
        ...shown("核对构建配置", (it) => {
          it.say("我先读一下构建配置。");
          it.add({ type: "notice", text: "服务繁忙，正在第 2 次重试（共 5 次）" });
          it.say("配置没有问题，三个平台都能构建。");
          it.end();
        }),
      },
      // 步骤
      {
        id: "thread-step-done", title: "步骤都做完了", look: "逐条列出做过的事，展开的一条能看到内容",
        ...shown("修一下导出乱码", (it) => {
          const first = it.add({ type: "reasoning", text: "先看导出时用的编码。", ...took(3) });
          it.tool(onFile("read", "src/lib/csv.ts", took(1)));
          it.tool({ kind: "search", title: "Grep", rawInput: { pattern: "encodeCsv" }, ...took(1) });
          edit(it, "src/lib/csv.ts", "return rows.join(\"\\n\");\n", "return \"\\uFEFF\" + rows.join(\"\\n\");\n");
          const test = it.tool({ command: "pnpm test csv", output: "Test Files  2 passed (2)\nTests  14 passed (14)\n", exitCode: 0, ...took(12) });
          unfoldSteps(it, first, test);
          it.say("导出的文件开头补上了编码标记，用 Excel 打开不再乱码。");
          it.end();
        }),
      },
      {
        id: "thread-step-running", title: "步骤进行中", look: "正在跑的一步有流光和用时，能看到输出",
        ...shown("跑一遍完整构建", (it) => {
          const first = it.tool(onFile("read", "package.json", took(1)));
          const build = it.tool({
            command: "pnpm build", status: "running", startedAt: Date.now() - 48_000, output: "✓ 主进程 1.2 秒\n✓ 界面 21.4 秒\n正在打包 macOS 安装包…\n",
          });
          unfoldSteps(it, first, build);
        }),
      },
      {
        id: "thread-step-pending", title: "步骤等待批准", look: "这一步写着等待批准，下方是确认区",
        ...shown("跑一遍测试", (it) => {
          const first = it.tool(onFile("read", "package.json", took(1)));
          unfoldSteps(it, first);
          it.approve({ tool: { command: "pnpm test" } });
        }, { see: (t) => t("steps.awaiting") }),
      },
      {
        id: "thread-step-queued", title: "步骤还没开始", look: "各类步骤都写着等待做什么",
        ...shown("把登录页拆成两个文件", (it) => {
          const first = it.tool(onFile("read", "src/pages/Login.tsx", { status: "pending" }));
          it.tool({ kind: "search", title: "Grep", rawInput: { pattern: "LoginForm" }, status: "pending" });
          it.tool(onFile("edit", "src/pages/Login.tsx", { status: "pending" }));
          it.tool(onFile("move", "src/pages/Code.tsx", { status: "pending" }));
          it.tool(onFile("delete", "src/pages/Password.tsx", { status: "pending" }));
          it.tool({ command: "pnpm test login", status: "pending" });
          it.tool({ kind: "fetch", title: "WebFetch", rawInput: { url: "https://example.com/docs/login" }, status: "pending" });
          it.tool({ kind: "think", title: "拆分方案", status: "pending" });
          it.tool({ kind: "switch_mode", title: "计划模式", status: "pending" });
          it.tool({ kind: "other", title: "mcp__github__create_issue", status: "pending" });
          unfoldSteps(it, first);
        }),
      },
      {
        id: "thread-step-failed", title: "步骤失败", look: "图标变红，带失败标签，展开能看到退出码",
        ...shown("验证码过期要有提示", (it) => {
          const first = edit(it, "src/auth/code-login.ts", "return \"expired\";\n", "return \"resend\";\n");
          const test = it.tool({ command: "pnpm test code-login", status: "failed", output: "✗ 验证码过期后应提示重新获取\n  期望 resend，实际 expired\n", exitCode: 1, ...took(9) });
          unfoldSteps(it, first, test);
          it.say("还有一处判断没改到，我接着改。");
          it.end();
        }, { see: (t) => t("steps.failedTag") }),
      },
      {
        id: "thread-step-cancelled", title: "步骤已取消", look: "这一步末尾灰字写着已取消",
        ...shown("清理旧的构建产物", (it) => {
          const first = it.tool({ command: "du -sh out", output: "1.4G  out\n", exitCode: 0, ...took(2) });
          it.tool({ command: "rm -rf out", status: "cancelled" });
          unfoldSteps(it, first);
          it.end("cancelled");
        }, { see: (t) => t("steps.cancelledTag") }),
      },
      {
        id: "thread-step-kinds-rare", title: "删除、移动、打开网页", look: "少见的几类步骤各有自己的图标和说法",
        ...shown("清理旧的登录页", (it) => {
          const first = it.tool({ kind: "switch_mode", title: "计划模式" });
          it.tool({ kind: "fetch", title: "WebFetch", rawInput: { url: "https://example.com/docs/login" }, ...took(3) });
          it.tool(onFile("move", "src/pages/Code.tsx"));
          it.tool(onFile("delete", "src/pages/Password.tsx"));
          unfoldSteps(it, first);
          it.say("旧的密码登录页已经删掉，验证码页挪到了新目录。");
          it.end();
        }),
      },
      {
        id: "thread-step-summary-many", title: "很多步骤收成一行", look: "一行写完做过的事，放不下的部分省略",
        ...shown("给导出加上进度条", (it) => {
          ["src/routes/export.ts", "src/lib/csv.ts", "src/pages/Export.tsx", "src/i18n/export.ts"].forEach((path) => edit(it, path, "// 旧\n", "// 新\n// 进度\n"));
          ["src/routes/export.ts", "src/lib/csv.ts"].forEach((path) => it.tool(onFile("read", path)));
          it.tool({ kind: "search", title: "Grep", rawInput: { pattern: "progress" } });
          it.tool({ command: "pnpm typecheck" });
          it.tool({ command: "pnpm test export", status: "failed", exitCode: 1 });
          it.tool({ command: "pnpm vitest run src/pages/Export.test.tsx --reporter=verbose", status: "running", startedAt: Date.now() - 14_000 });
        }),
      },
      {
        id: "thread-step-mcp-tools", title: "内置工具和外接工具", look: "内置工具写中文动作，外接工具写原名",
        ...shown("把剩下的活派出去", (it) => {
          const names = [
            "list_runtimes", "list_projects", "list_sessions", "read_session", "session_reference", "read_history", "delegate", "get_delegation_tree",
            "send_message", "approve", "escalate", "cancel", "submit_result", "propose_topics", "ask_questions", "submit_topic", "task",
            "memory_list", "memory_search",
          ];
          const [first] = names.map((name) => it.tool({ kind: "other", title: `mcp__tenon__${name}` }));
          for (const [name, op] of [["task", "upsert"], ["task", "close"], ["memory_item", "create"], ["memory_item", "update"], ["memory_item", "delete"]]) {
            it.tool({ kind: "other", title: `mcp__tenon__${name}`, rawInput: { op: op! } });
          }
          it.tool({ kind: "other", title: "mcp__github__create_issue" });
          unfoldSteps(it, first!);
          it.end();
        }),
      },
      {
        id: "thread-step-long-command", title: "一行放不下的命令", look: "步骤行里截断，展开后换行显示",
        ...shown("列出各个目录的大小", (it) => {
          const command = `du -sh ${"desktop/src daemon/src protocol/schema docs/images ".repeat(6).trim()}`;
          const first = it.tool({ command, output: "12M  desktop/src\n8.4M  daemon/src\n620K  protocol/schema\n31M  docs/images\n", exitCode: 0, ...took(2) });
          unfoldSteps(it, first, first);
          it.say("最大的是文档里的图片。");
          it.end();
        }),
      },
      {
        id: "thread-step-memory", title: "写入记忆的步骤", look: "展开后是记忆的名称、正文和所属项目",
        ...shown("记住发布和侧栏的约定", (it) => {
          const save = (id: string, op: string, content: string, projectId?: string) =>
            it.tool({ kind: "other", title: "mcp__tenon__memory_item", rawInput: { id, op, content, ...(projectId && { projectId }) } });
          const first = save("release-day", "create", "只在周五发布，发布前一天冻结改动。");
          const second = save("sidebar-width", "update", "左侧栏默认 308 px，保留用户拖过的宽度，最宽 544 px。", ROOT);
          unfoldSteps(it, first, first, second);
          it.say("两条都记下了。");
          it.end();
        }),
      },
      // 改动
      {
        id: "thread-changes-many", title: "改动超过三个文件", look: "改动卡只列三个，下面可以展开其余的",
        ...shown("登录页改用验证码", (it) => {
          edit(it, "src/auth/code-login.ts", "", "// 验证码登录\n".repeat(71));
          edit(it, "src/pages/Login.tsx", "<Password />\n<Remember />\n", "<Phone />\n<Code />\n<Resend />\n");
          edit(it, "src/auth/session.ts", "const TTL = 7;\n", "const TTL = 30;\n");
          edit(it, "src/api/sms.ts", "", "export const send = post;\n");
          edit(it, "src/i18n/login.ts", "登录失败\n", "验证码不对\n");
          it.say("登录页已经改成手机号加验证码。");
          it.end();
        }, { see: (t) => t("steps.showMoreFiles", { count: 2 }) }),
      },
      {
        id: "thread-diff-truncated", title: "改动太大只显示一部分", look: "展开的改动末行灰字说明没显示全",
        ...shown("重新生成接口类型", (it) => {
          const path = `${ROOT}/src/api/types.ts`;
          const text = ["export interface Order {", "  id: string;", "  total: number;", "  paidAt?: string;", "}", ""].join("\n");
          it.tool(onFile("edit", "src/api/types.ts", { content: [{ ...diff(path, "", text), additions: 4210, deletions: 3986, truncated: true }] }));
          unfold(it, `changes:${it.turnId}/file:${path}`);
          it.say("接口类型已经按最新的定义重新生成。");
          it.end();
        }, { see: (t) => t("steps.truncated") }),
      },
      {
        id: "thread-changes-no-git", title: "改动卡没有 Git 入口", look: "文件行尾没有 Git 图标，只能展开看改动",
        ...shown("记一下发布计划", (it) => {
          const folder = it.daemon.projects.find(({ id }) => id === it.daemon.sessions.get(it.id)!.session.projectId)!.path;
          const path = `${folder}/发布计划.md`;
          it.tool({ kind: "edit", title: "Edit", locations: [{ path }], content: [diff(path, "", "# 发布计划\n\n- 周四冻结改动\n- 周五上午发布\n")] });
          it.say("发布计划记在我自己的文件夹里了。");
          it.end();
        }, { domo: true }),
      },
      // 回复的内容
      {
        id: "thread-code-folded", title: "长代码先折叠", look: "代码块只露出开头几行，下面可以展开",
        ...shown("写一个重试模块", (it) => {
          const code = Array.from({ length: 9 }, (_, at) => `/** 第 ${at + 1} 档的等待时间 */\nexport function wait${at + 1}(count: number) {\n  return Math.min(60, count * ${at + 1});\n}\n`).join("\n");
          it.say(`写好了，每一档都有上限：\n\n\`\`\`ts src/lib/retry.ts\n${code}\`\`\`\n\n需要的话我再补上测试。`);
          it.end();
        }),
      },
      {
        id: "thread-long-content", title: "放不下的宽表格", look: "表格自己横向滚动，正文宽度不变",
        ...shown("对比几种导出方案", (it) => {
          const row = (...cells: string[]) => `| ${cells.join(" | ")} |`;
          it.say(["几种方案各有取舍：", "", row("方案", "支持的格式", "最多能导出多少行", "用户要等多久", "失败后怎么办", "要新增的部分", "工期", "风险"), row(..."--------".split("").map(() => "---")),
            row("当场下载", "CSV", "5 万行", "10 秒以内", "重新点一次", "无", "1 天", "数据多时会超时"),
            row("后台生成", "CSV 和 Excel", "不限", "几分钟，好了通知", "自动重试 3 次", "后台任务和通知", "4 天", "要多做一个通知"),
            row("发到邮箱", "CSV 和 Excel", "不限", "几分钟", "重新申请", "邮件服务", "6 天", "附件大小有限制"),
            "", "建议用后台生成。"].join("\n"));
          it.end();
        }),
      },
      {
        id: "thread-copy-feedback", title: "复制成功", look: "复制按钮变成绿色对勾",
        ...shown("安装命令是什么", (it) => {
          it.say("在项目目录里运行 `pnpm install`，再运行 `pnpm dev`。");
          it.end();
        }, { async then({ click, find, t }) {
          clipboard(async () => {});
          freeze(1500);
          await click("button", t("steps.copyReply"));
          await find("button", t("steps.copied"));
        } }),
      },
      {
        id: "thread-copy-feedback-failed", title: "复制失败", look: "右上提示复制失败",
        ...shown("安装命令是什么", (it) => {
          it.say("在项目目录里运行 `pnpm install`，再运行 `pnpm dev`。");
          it.end();
        }, { async then({ click, see, t }) {
          clipboard(() => Promise.reject(new Error()));
          await click("button", t("steps.copyReply"));
          await see(t("common.copyFailed"));
        } }),
      },
      {
        id: "thread-turn-stats", title: "一轮的用时和用量", look: "末行右侧拿到几项写几项，一项没有就空着",
        setup: ({ talk }) => talk("补导出功能的测试", (it) => {
          const startedAt = Date.now() - 6 * MINUTE;
          it.ask("补导出功能的测试", { turn: { startedAt } });
          it.tool({ startedAt: startedAt + 2000, endedAt: startedAt + 33_000 });
          it.daemon.append(it.id, {
            type: "UsageUpdated", runId: it.daemon.sessions.get(it.id)!.run!.id, inputTokens: 42_000, outputTokens: 3_640, lastRequestAt: startedAt + 95_000,
            request: { at: startedAt + 95_000, model: "claude-opus-5-6", inputTokens: 42_000, outputTokens: 3_640 },
          });
          it.say("补了 6 个用例，全部通过。");
          it.daemon.append(it.id, { type: "TurnEnded", turnId: it.turnId, status: "completed", endedAt: startedAt + 95_000 });
          past(it, "再补一个断网重试的用例", 3, 48, "加好了，断网 3 次后会停下并提示。");
          it.ask("用例名称改成中文", { turn: { startedAt: undefined } });
          it.say("都改成中文了。");
          it.daemon.append(it.id, { type: "TurnEnded", turnId: it.turnId, status: "completed" });
        }, { ask: null }),
        open: ({ chat }) => chat("补导出功能的测试"),
      },
      {
        id: "thread-reply-actions-hidden", title: "不能分叉的回复", look: "话题里的回复末行只有复制按钮",
        open: ({ chat }) => chat("埋点口径"),
      },
      {
        id: "thread-fork-action-failed", title: "分出新对话失败", look: "右上提示分出新对话失败和原因",
        ...withSetup(shown("核对首页文案", (it) => {
          it.say("首页文案和最新的定稿一致。");
          it.end();
        }, { async then({ click, see, t }) {
          await click("button", t("message.forkHere"));
          await see(t("error.fork"));
        } }), ({ on }) => on("ForkSession", { fail: "RuntimeFailed", message: "助手没有响应" })),
      },
      {
        id: "thread-fork-action-failed-topic", title: "从回复开话题失败", look: "Domo 的回复下开话题没成，右上写明原因",
        ...withSetup(shown("理一遍改版要做的事", (it) => {
          it.say("分三块：内容、视觉和上线。上线方式要先聊清楚。");
          it.end();
        }, { domo: true, async then({ click, see, t }) {
          await click("button", t("topic.fromHere"));
          await see(t("topic.openFailed"));
        } }), ({ on }) => on("OpenTopic", { fail: "RuntimeFailed", message: "助手没有响应" })),
      },
      // 子助手、插件和整理
      {
        id: "thread-subagent", title: "子助手各种进度", look: "每个子助手一张卡，写着名字、用时和状态",
        ...shown("分头核对四个页面", (it) => {
          it.say("分给几个子助手同时看。");
          helper(it, "completed", "核对设置页的标题和间距", { agentName: "设置页", toolCount: 20, durationMs: 444_000 });
          helper(it, "running", "核对用量页在大字号下的排版", { agentName: "用量页", toolCount: 8 });
          helper(it, "failed", "核对终端的底色", { agentName: "终端", toolCount: 3, durationMs: 42_000 });
          helper(it, "cancelled", "核对旧版登录页");
          helper(it, "pending", "汇总各页的问题");
        }),
      },
      {
        id: "thread-subagent-group", title: "子助手做完收成一组", look: "一张卡写着几个子助手已完成",
        ...shown("分头核对三个页面", (it) => void helpers(it)),
      },
      {
        id: "thread-subagent-group-open", title: "展开做完的子助手", look: "逐个列出名字、工具数、用时和绿勾",
        ...shown("分头核对三个页面", (it) => unfold(it, helpers(it))),
      },
      {
        id: "thread-plugin-activity", title: "插件在一轮前后的活动", look: "一行写明插件、阶段、状态和进度",
        ...shown("调整登录页的颜色", (it) => {
          const activity = (phase: "turnStarting" | "turnEnding", status: "running" | "completed" | "failed" | "cancelled", message: string) =>
            it.add({ type: "pluginActivity", pluginId: "checks", phase, status, message });
          activity("turnStarting", "completed", "已读取检查规则");
          it.say("按钮前景色已经调整，暗色下也看得清。");
          activity("turnEnding", "failed", "检查未通过：src/login.css");
          it.end();
          it.ask("边框也调一下", ago(60));
          activity("turnStarting", "cancelled", "没有需要读取的规则");
          it.say("边框改用统一的颜色。");
          activity("turnEnding", "running", "正在检查 4 个文件");
        }),
      },
      {
        id: "thread-plugin-wake", title: "插件唤醒的一轮", look: "来源写成由插件唤醒，后面是这一轮的用量",
        open: ({ chat }) => chat("Domo 协调（唤醒 token）"),
      },
      {
        id: "thread-plugin-wake-steer", title: "插件中途插话", look: "这一轮进行中，插件发来的话单独一张卡",
        ...shown("盯着测试，失败了告诉我", (it) => {
          it.say("好，测试跑完我就看结果。");
          it.add({ type: "userMessage", text: "测试跑完了：212 项通过，2 项失败。", origin: { kind: "plugin", pluginId: "super-agent" } });
          it.add({ type: "agentMessage", status: "running", text: "有两项失败，都和验证码过期有关，我来看原因。" });
        }),
      },
      { id: "thread-compaction", title: "较早的内容已压缩", look: "一行写明压缩前后的大小，下面是摘要", ...compaction({ afterTokens: 21_000, summary: "读取类接口已经全部迁移并通过测试，写入类还剩 6 个，约定先改 orders，再改 users。" }) },
      { id: "thread-compaction-running", title: "正在压缩较早的内容", look: "一行写着正在压缩，末尾有动画和用时", ...compaction({ status: "running" }) },
      { id: "thread-compaction-failed", title: "压缩没有成功", look: "一行写着较早的内容没有压缩成功", ...compaction({ status: "failed" }) },
      {
        id: "thread-context-refresh-done", title: "Domo 整理了对话", look: "卡片展开后分段列出带过去的内容",
        ...shown("盯着导出功能的进度", (it) => refresh(it, handedOff), { domo: true }),
      },
      {
        id: "thread-context-refresh-failed", title: "整理对话没有成功", look: "卡片图标变红，写明原因",
        ...shown("盯着导出功能的进度", (it) => {
          it.say("好的，有进展我会告诉你。");
          it.end();
          it.add({ type: "contextRefresh", turnId: undefined, status: "failed", trigger: "auto", sections: [], estimatedTokens: 0, reason: "助手没有启动成功" });
        }, { domo: true, see: (t) => t("contextRefresh.failed") }),
      },
      {
        id: "thread-carried-missing", title: "有一段没带过去", look: "展开的分段里，有一段写着没有取到内容",
        ...shown("盯着导出功能的进度", (it) => refresh(it, [
          { kind: "plugin", pluginId: "memory", count: 0, omitted: 0, estimatedTokens: 0, text: "", error: "插件没有返回内容" }, ...handedOff.slice(2),
        ]), { domo: true, see: (t) => t("carried.missing") }),
      },
      // 处理过的审批和提问
      {
        id: "thread-approval-decided", title: "处理过的审批", look: "每条收成一行，写明允许还是拒绝",
        ...shown("准备发布前的检查", (it) => {
          decided(it, "pnpm test", { decision: "allowOnce" });
          decided(it, "pnpm build", { decision: "allowSession" });
          decided(it, "pnpm lint", { decision: "allowAlways" });
          decided(it, "git push origin main", { decision: "deny" });
          decided(it, "pnpm release", { decision: "cancel" });
          it.say("检查都通过了，推送和发布先不做。");
          it.end();
        }),
      },
      {
        id: "thread-approval-decided-remote", title: "在别的设备上处理的", look: "每条都写明是在哪台设备上处理的",
        ...shown("准备发布前的检查", (it) => {
          const answeredOn = { deviceId: "dev-ipad", name: "iPad" };
          decided(it, "pnpm test", { decision: "allowOnce", answeredOn });
          decided(it, "pnpm build", { decision: "allowSession", answeredOn });
          decided(it, "pnpm lint", { decision: "allowAlways", answeredOn });
          decided(it, "git push origin main", { decision: "deny", answeredOn });
          decided(it, "pnpm release", { decision: "cancel", answeredOn });
          it.say("检查都通过了，推送和发布先不做。");
          it.end();
        }),
      },
      {
        id: "thread-approval-unattended", title: "无人值守自动放行", look: "审批行带灰字“已自动放行”",
        ...shown("夜里把测试都跑一遍", (it) => {
          decided(it, "pnpm test", { decision: "allowOnce", decidedBy: "unattended" });
          decided(it, "pnpm e2e", { decision: "allowOnce", decidedBy: "unattended" });
          it.say("单元测试和端到端测试都通过了。");
          it.end();
        }, { session: { unattended: true }, see: (t) => t("approval.byUnattended") }),
      },
      {
        id: "thread-approval-by-agent", title: "由上级对话批准", look: "写明由哪个对话批准和原因，可以点过去",
        setup: ({ local, talk }) => talk("迁移前核对配置", (it) => {
          it.ask("迁移前核对配置", ago(95));
          const by = (sessionId: string, reason: string) => ({ decision: "allowOnce" as const, decidedBy: "agent" as const, decidedByAgent: { sessionId, reason } });
          decided(it, "cat config/database.json", by(sessionOf(local, "Domo：准备 1.0 发布").session.id, "只读取配置，在任务范围内"));
          decided(it, "pnpm migrate --dry-run", by("closed", "只试跑，不会改数据"));
          it.say("配置没有问题，可以迁移。");
          it.end();
        }, { ask: null }),
        async open({ chat, see, t }) {
          await chat("迁移前核对配置");
          await see(t("approval.agentFallback"));
        },
      },
      {
        id: "thread-approval-expired", title: "审批已失效", look: "红叉写着已失效",
        ...shown("清理旧的构建产物", (it) => {
          decided(it, "rm -rf out", { status: "expired" });
          it.end("cancelled");
        }, { see: (t) => t("common.expired") }),
      },
      { id: "thread-question-answered", title: "提问已回答", look: "绿勾写着已回答，下面是问题和答案", ...question({ answer: STAGING }) },
      { id: "thread-question-answered-remote", title: "在别处回答的提问", look: "写明是在哪台设备上回答的", ...question({ answer: STAGING, answeredOn: { deviceId: "dev-ipad", name: "iPad" } }) },
      { id: "thread-question-sending", title: "回答等助手确认", look: "时钟图标，写着等助手确认收到", ...question({ status: "pending", submission: { answer: STAGING } }) },
      { id: "thread-question-unconfirmed", title: "不确定回答送没送到", look: "时钟图标，写着不确定助手有没有收到", ...question({ status: "expired", submission: { answer: STAGING } }) },
      { id: "thread-question-expired", title: "提问已失效", look: "灰叉写着已失效", ...question({ status: "expired" }) },
      {
        id: "thread-mcp-answered", title: "表单和网址的记录", look: "写明交了哪些内容、确认前往哪个网站",
        ...shown("导出这个月的报告", (it) => {
          const base = { options: [{ id: "accept", label: "提交" }, { id: "decline", label: "拒绝" }, { id: "cancel", label: "取消" }], allowFreeText: false };
          const form: QuestionItem["elicitation"] = { type: "form", serverName: "reports", fields: {
            title: { kind: "string", label: "标题" }, count: { kind: "integer", label: "份数" }, share: { kind: "boolean", label: "分享给团队" },
          } };
          const url: QuestionItem["elicitation"] = { type: "url", serverName: "reports", url: "https://reports.example.com/confirm" };
          asked(it, { ...base, prompt: "选择导出参数", elicitation: form, answer: { selected: ["accept"], text: "", mcpContent: { title: "十二月报告", count: 2, share: true } } });
          asked(it, { ...base, prompt: "确认前往导出页面？", elicitation: url, answer: { selected: ["accept"], text: "" } });
          asked(it, { ...base, prompt: "要不要同时导出原始数据？", elicitation: form, answer: { selected: ["decline"], text: "" } });
          it.say("报告已经导出。");
          it.end();
        }),
      },
      // 提问卡
      { id: "thread-batch-waiting", title: "一次提几个问题", look: "一张卡逐题单选，有推荐项，也可以自己写", ...batchOf({ see: (t) => t("batch.all") }) },
      {
        id: "thread-batch-partial-draft", title: "提问卡答了一部分", look: "底部写着还有几题没答，按钮变成发送几个回答",
        ...batchOf({ async then(stage) {
          await stage.click("radio", /^CSV/);
          await stage.see(stage.t("batch.left", { count: 2 }));
          await scrollTo(stage, BOTTOM);
        } }),
      },
      {
        id: "thread-batch-queued", title: "回答已排队", look: "选项不能再改，写着这一轮结束后发出",
        setup(stage) {
          const { runtime, local } = stage;
          // 不能插话的助手，回答要等这一轮结束。
          runtime("rt-claude", { capabilities: { ...local.runtime("rt-claude").capabilities, steer: false } });
          stage.talk("客户列表的导出怎么做", (it) => {
            it.ask("客户列表的导出怎么做", ago(95));
            batch(it);
            it.tool({ command: "pnpm test export", status: "running", startedAt: Date.now() - 20_000 });
          }, { ask: null });
        },
        async open(stage) {
          await stage.chat("客户列表的导出怎么做");
          await stage.click("button", stage.t("batch.all"));
          await stage.see(stage.t("batch.queued"));
          await scrollTo(stage, BOTTOM);
        },
      },
      {
        id: "thread-batch-queued-uploading", title: "回答要等附件传完", look: "写着附件传完后就能发送，按钮不能点",
        ...withSetup(batchOf({ async then(stage) {
          const { drag, find, see, t } = stage;
          drag(await find("textbox", t("composer.messageLabel")), [new File(["演示"], "客户名单.csv")], true);
          await see(t("attach.wait"));
          await scrollTo(stage, BOTTOM);
        } }), ({ on }) => on("UploadAttachment", { hang: true })),
      },
      { id: "thread-batch-disabled", title: "提问卡不能作答", look: "旧版电脑上，选项和按钮都不能点", ...batchOf({ mac: true, then: (stage) => scrollTo(stage, BOTTOM) }) },
      {
        id: "thread-batch-answered", title: "提问卡已回答", look: "收成问题和答案两列，跳过的写着跳过",
        ...settledBatch({ status: "answered", results: [{ option: 0 }, { text: "超过 5 万行再放到后台" }, {}] }),
      },
      { id: "thread-batch-skipped", title: "提问卡整张跳过", look: "写着跳过了几个问题，下面列出问题", ...settledBatch({ status: "skipped" }) },
      {
        id: "thread-batch-scrolled", title: "提问卡滚出了画面", look: "底部胶囊写着几个问题等你回答，点了跳过去",
        ...batchOf({ async then(stage) {
          await scrollTo(stage, 0);
          await stage.find("button", stage.t("batch.waiting", { count: 3 }));
        } }, true),
      },
      {
        id: "thread-batch-tall", title: "长提问卡停在第一题", look: "一屏放不下的提问卡出现后，停在第一题", size: [1100, 600],
        ...shown("客户列表的导出怎么做", (it) => {
          it.say("我看了代码：客户列表最多的一家有 8 万行，字段里有手机号。先定下面几件事。");
        }, { async then({ local, sleep }) {
          await sleep(500);
          const { session, activeTurn } = sessionOf(local, "客户列表的导出怎么做");
          local.askQuestions(session.id, activeTurn!.id, [...exportQuestions, fileQuestions[0]] as QuestionBatchItem["questions"]);
          local.endTurn(session.id, activeTurn!.id, "completed");
          await sleep(1200);
        } }),
      },
      // 和别的对话、别的电脑的关系
      {
        id: "thread-dlg-origin", title: "别的对话交办的任务", look: "第一句写明来自哪个对话的交办，点了回去",
        open: ({ chat }) => chat("受托：跑基准"),
      },
      {
        id: "thread-dlg-origin-remote", title: "另一台电脑交办的任务", look: "第一句写明来自哪台电脑的交办",
        setup: nameOrigin,
        async open({ chat, see, t }) {
          await chat("受托：真机安装测试");
          await see(t("delegatedFrom.origin", { origin: "Mac mini" }));
        },
      },
      {
        id: "thread-dlg-origin-pill", title: "刚接到交办的对话", look: "还没有内容，顶部胶囊写明来自哪个对话",
        setup: ({ local, talk }) => talk("受托：核对安装步骤", undefined, {
          ask: null, session: { delegatedFrom: { sessionId: sessionOf(local, "并行跑基准").session.id, delegationId: "dl-install" } },
        }),
        open: ({ chat }) => chat("受托：核对安装步骤"),
      },
      {
        id: "thread-from-chat", title: "别的对话发来的消息", look: "不是气泡，是写明来源的卡片",
        setup: ({ local, talk }) => talk("迁移用户数据", (it) => {
          it.ask("迁移用户数据", ago(95));
          it.say("先备份，再分批迁移。");
          it.add({ type: "userMessage", text: "备份放在 backup 目录，迁移完再删。", origin: { kind: "session", sessionId: sessionOf(local, "整理 README").session.id } });
          it.say("好，备份会留到迁移完成。");
          it.add({ type: "userMessage", text: "真机上的数据也要一起迁移。", origin: { kind: "session", sessionId: "phone", remote: true } });
          it.add({ type: "userMessage", text: "运行 pnpm migrate --batch 500", origin: { kind: "delegation", delegationId: "dl-migrate" } });
          it.add({ type: "agentMessage", status: "running", text: "在任务范围内，先批准第一批。" });
        }, { ask: null }),
        open: ({ chat }) => chat("迁移用户数据"),
      },
      {
        id: "thread-message-mentions", title: "消息里引用别的对话", look: "气泡顶部列出引用的对话，别的电脑带名称",
        setup: ({ local, host, hostId, talk }) => talk("按上次的结论接着做", (it) => {
          it.ask("按上次的结论接着做", { ...ago(95), message: {
            references: [sessionOf(local, "登录改成验证码方式").session.id],
            remoteReferences: [{ peerId: hostId(host()), sessionId: sessionOf(host(), "检查移动端构建").session.id, title: "检查移动端构建" }],
          } });
          it.say("两个对话都看过了，接着改短信模板。");
          it.end();
        }, { ask: null }),
        open: ({ chat }) => chat("按上次的结论接着做"),
      },
      {
        id: "thread-place-change", title: "换了运行的电脑", look: "消息之间的胶囊写明从这里起在哪台电脑上运行",
        open: ({ chat }) => chat("交接：本机 → MacBook → 本机"),
      },
      {
        id: "thread-chat-link-status", title: "回复里的对话链接", look: "每个链接后面跟着那个对话现在的状态",
        setup(stage) {
          const { local, host, talk } = stage;
          const names: Record<string, string> = {
            跑端到端测试: talk("跑端到端测试"),
            构建安装包: talk("构建安装包", (it) => it.end(), { session: { background: true } }),
            迁移数据库: talk("迁移数据库", (it) => it.approve({ tool: { command: "pnpm migrate" } })),
            核对安装步骤: talk("核对安装步骤", (it) => it.end()),
            检查签名: talk("检查签名", (it) => it.end("failed", "找不到证书")),
            整理更新日志: talk("整理更新日志", (it) => it.end("cancelled")),
            核对截图: local.createSession("p-tenon", "rt-claude", { title: "核对截图" }).id,
            真机安装测试: talk("真机安装测试", undefined, { on: host() }),
            已经删掉的对话: "gone",
          };
          talk("汇总一下各项进度", (it) => {
            it.ask("汇总一下各项进度", ago(95));
            it.say("目前是这样：\n\n" + Object.entries(names).map(([name, id]) => `- [${name}](tenon://session/${id})`).join("\n") + "\n\n迁移数据库要你先点头。");
            it.end();
          }, { ask: null });
        },
        async open({ chat, host, link, see, sleep, t }) {
          await chat("汇总一下各项进度");
          await see(t("chatLink.waiting"));
          link(host(), "unreachable");
          await sleep(500);
        },
      },
      {
        id: "thread-chat-link-status-task", title: "派出任务的链接状态", look: "已取消、状态未知的任务也写在链接后面",
        ...shown("汇总派出的任务", (it) => {
          sent(it, "work-notes", "整理更新日志", "cancelled");
          sent(it, "work-phone", "真机安装测试", "unknown");
          it.say("两件事现在是这样：\n\n- [整理更新日志](tenon://delegation/work-notes) 你让停的，没有继续。\n- [真机安装测试](tenon://delegation/work-phone) 那台电脑重启过，不确定有没有做完。");
          it.end();
        }),
      },
      {
        id: "thread-handoff-to", title: "已交给另一个对话", look: "对话末尾的胶囊写着交给了哪个对话",
        open: ({ chat }) => chat("整理发布检查表（交接）"),
      },
      {
        id: "thread-handoff-from", title: "接着另一个对话继续", look: "开头的卡片写明接着谁，展开看带来的内容",
        setup({ local }) {
          const { session, log } = sessionOf(local, "核对发布截图");
          setExpanded(session.id, itemsOf(log).find(({ type }) => type === "handoff")!.id, true);
        },
        async open(stage) {
          await stage.chat("核对发布截图");
          await scrollTo(stage, 0);
        },
      },
      {
        id: "thread-handoff-gone", title: "交接的另一头打不开", look: "开头和末尾都写明那个对话已经打不开",
        setup: ({ talk }) => talk("接着核对截图", (it) => {
          it.add({ type: "handoff", turnId: undefined, fromSessionId: "gone-before", sections: handedOff, estimatedTokens: totalTokens(handedOff) });
          it.ask("接着核对截图", ago(95));
          it.say("截图都是最新的，剩下的交给新对话。");
          it.end();
          it.add({ type: "handoffTo", turnId: undefined, toSessionId: "gone-after" });
        }, { ask: null }),
        open: ({ chat }) => chat("接着核对截图"),
      },
      {
        id: "thread-fork-mark", title: "分出来的对话", look: "开头写明从哪个对话的哪句之后分出，可以展开之前的",
        open: ({ chat }) => chat("总结这个项目（分叉）"),
      },
      {
        id: "thread-fork-source-failed", title: "原对话读取失败", look: "开头红字写明原因，可以重试",
        setup: ({ local, on }) => on("Subscribe", { fail: "Internal", message: "对话记录已损坏" }, { sessionId: sessionOf(local, "总结这个项目").session.id }),
        async open({ chat, see }) {
          await chat("总结这个项目（分叉）");
          await see("对话记录已损坏");
        },
      },
      // 翻看
      {
        id: "thread-scroll-away", title: "往上翻", look: "右下角出现回到底部的圆按钮",
        async open(stage) {
          await stage.chat("登录改成验证码方式");
          await scrollTo(stage, 200);
          await stage.find("button", stage.t("steps.toBottom"));
        },
      },
      {
        id: "thread-scroll-away-new", title: "往上翻时有新内容", look: "回到底部的按钮右上角多一个蓝点",
        async open(stage) {
          await stage.chat("登录改成验证码方式");
          await scrollTo(stage, 200);
          const { session } = sessionOf(stage.local, "登录改成验证码方式");
          const it = new Talk(stage.local, session.id);
          it.ask("用真实手机号再试一次");
          it.say("短信收到了，登录正常。");
          it.end();
          await stage.find("button", stage.t("steps.toBottomNew"));
        },
      },
      {
        id: "thread-turn-ticks", title: "跳到某次说的话", look: "正文左侧一排刻度，悬停弹出每次说过的话",
        setup: ({ talk }) => talk("改版首页", (it) => {
          ["改版首页", "标题再大一点", "图标换成线性的", "首屏放三张截图", "下载按钮移到右上角", "深色下再核对一遍"]
            .forEach((text, at) => past(it, text, 60 - at * 9, 40 + at * 7, `改好了，${at ? "其他部分没有动。" : "先调整了首屏的排版。"}`));
        }, { ask: null }),
        async open({ chat, hover, find, t }) {
          await chat("改版首页");
          await hover("navigation", t("steps.turns"));
          await find("button", "图标换成线性的", { nth: 1 });
        },
      },
      {
        id: "thread-day-divider", title: "隔天的日期分隔", look: "两天的对话之间居中写着日期",
        setup: ({ talk }) => talk("整理更新日志", (it) => {
          past(it, "整理更新日志", 3 * 24 * 60, 48, "按版本整理好了，一共 12 条。");
          past(it, "把修复类的合并成一段", 26 * 60, 21, "合并好了，现在是 7 条。");
          past(it, "再翻译成英文", 6, 33, "英文版放在同一个文件里。");
        }, { ask: null }),
        open: ({ chat }) => chat("整理更新日志"),
      },
      {
        id: "thread-search-highlight", title: "从搜索跳到消息", look: "停在那条消息上，搜到的词有底色",
        async open({ local, hostId, sleep, see }) {
          freeze(3000);
          const { session, log } = sessionOf(local, "登录改成验证码方式");
          const hit = log.find((event) => event.type === "ItemAdded" && event.item.type === "agentMessage" && event.item.text.includes("验证码"));
          if (hit?.type !== "ItemAdded") return;
          await sleep(500);
          openMessage(hostId(), { sessionId: session.id, itemId: hit.item.id }, "验证码");
          await see("验证码");
          await sleep(1000);
        },
      },
    ],
  },
  {
    title: "对话 · 图片预览",
    states: [
      { id: "thread-img-reply", title: "回复里带图片", look: "正文里是固定大小的缩略图，下面是文件名", ...reply },
      {
        id: "thread-img-external", title: "网上的图先不加载", look: "框里写着加载哪个网站的图片，点了才下载",
        ...external,
      },
      {
        id: "thread-img-loading", title: "缩略图读取中", look: "缩略图框里转圈",
        ...withSetup(reply, (stage) => onReadImage(stage, { hang: true })),
      },
      {
        id: "thread-img-opening", title: "点开原图时读取中", look: "缩略图上盖一层半透明，中间转圈",
        ...withSetup({ setup: reply.setup, async open(stage) {
          await reply.open!(stage);
          await stage.click("button", stage.t("attach.view", { name: "首页" }));
          await stage.sleep(300);
        } }, (stage) => onReadImage(stage, ({ version }: ReadSessionImage) => version ? new Promise(() => {}) : undefined)),
      },
      {
        id: "thread-img-failed", title: "缩略图读不出来", look: "框里写着读取失败或原图已变更，点了重试",
        ...withSetup(reply, (stage) => {
          onReadImage(stage, { fail: "NotFound", message: "找不到文件" });
          onReadImage(stage, { fail: "ImageChanged", message: "原图已变更" }, { path: "docs/screens/下载页.png" });
        }),
      },
      {
        id: "thread-img-text-only", title: "图片只显示成文字", look: "旧版电脑和不支持的格式只有文件名，没有缩略图",
        ...shown("核对首页截图", (it) => {
          it.say("截图和图标都核对过了，和线上一致：\n\n![首页](docs/screens/首页.png)、![图标](docs/screens/图标.svg)\n\n旧服务器上的那张打不开：![架构图](ftp://example.com/架构图.png)");
          it.end();
        }, { mac: true }),
      },
      {
        id: "thread-img-read-step", title: "读图步骤里的缩略图", look: "展开读取图片的步骤，里面就是缩略图",
        ...shown("看看设计稿和页面差在哪", (it) => {
          const first = it.tool(onFile("read", "docs/design/设置页.png", took(1)));
          unfoldSteps(it, first, first);
          it.say("间距比设计稿少 4 px，标题的字号一致。");
          it.end();
        }),
      },
    ],
  },
  {
    title: "对话 · 附件与大图",
    states: [
      {
        id: "thread-attach-tiles", title: "消息带图片和文件", look: "用户消息上方有缩略图和文件条",
        ...attached((it) => [picture(it, "首页.png"), picture(it, "下载页.png"), it.file("修改说明.txt", "说明\n".repeat(400))]),
      },
      { id: "thread-attach-tiles-single", title: "消息只带一张图", look: "只有一张图时缩略图大一些", ...attached((it) => [picture(it, "首页.png")]) },
      {
        id: "thread-attach-reading", title: "附件读取中", look: "缩略图和文件条都在转圈",
        ...withSetup({ ...attached((it) => [picture(it, "首页.png"), picture(it, "下载页.png"), it.file("修改说明.txt", "说明\n".repeat(400))]), async open({ chat, click, t }) {
          await chat(ATTACHED);
          await click("button", t("attach.saveOf", { name: "修改说明.txt" }));
        } }, ({ on }) => on("ReadAttachment", { hang: true })),
      },
      {
        id: "thread-attach-broken", title: "附件里的图读不出来", look: "缩略图换成破图标，写着图片读取失败",
        ...withSetup(attached((it) => [picture(it, "首页.png"), picture(it, "下载页.png")]), ({ on }) => on("ReadAttachment", { fail: "AttachmentNotFound" })),
      },
      {
        id: "thread-attach-broken-lightbox", title: "大图读不出来", look: "大图里是破图标、读取失败和原因",
        ...withSetup({ ...attached((it) => [picture(it, "首页.png")]), async open({ chat, click, find, t }) {
          await chat(ATTACHED);
          await click("button", t("attach.view", { name: "首页.png" }));
          await find("dialog", "首页.png");
        } }, ({ on }) => on("ReadAttachment", { fail: "AttachmentNotFound" })),
      },
      {
        id: "thread-attach-save-failed", title: "附件没能保存", look: "右上提示哪个文件没保存成和原因",
        ...withSetup({ ...attached((it) => [it.file("修改说明.txt", "说明\n".repeat(400))]), async open({ chat, click, sleep, t }) {
          await chat(ATTACHED);
          await click("button", t("attach.saveOf", { name: "修改说明.txt" }));
          await sleep(300);
        } }, ({ on }) => on("ReadAttachment", { fail: "AttachmentNotFound" })),
      },
      {
        id: "thread-lightbox", title: "看大图，左右翻", look: "全屏大图，顶部有文件名和第几张，两侧翻页",
        ...attached((it) => [picture(it, "首页.png"), picture(it, "下载页.png"), picture(it, "设置页.png")]),
        async open({ chat, click, find, t }) {
          await chat(ATTACHED);
          await click("button", t("attach.view", { name: "首页.png" }));
          await click("button", t("attach.next"));
          await find("dialog", "下载页.png");
        },
      },
      {
        id: "thread-lightbox-single", title: "看回复里的大图", look: "全屏大图，只有一张，没有翻页",
        setup: reply.setup,
        async open(stage) {
          await reply.open!(stage);
          await stage.click("button", stage.t("attach.view", { name: "首页" }));
          await stage.find("dialog", "首页.png");
        },
      },
    ],
  },
] satisfies StateGroup[];
