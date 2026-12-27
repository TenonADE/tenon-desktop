// 搭档、导入对话、单台电脑的侧栏、回复下方的用时和费用。
import type { Delegation, ImportableSession, Partner } from "@tenonade/protocol";
import { MockError } from "../../lib/mock/mock-daemon";
import { setPartnerDraft, type PartnerDraft } from "../../state/partner-drafts";
import { useShell } from "../../state/shell";
import { updateSlice, useApp } from "../../state/store";
import type { Stage } from "./kit/stage";
import type { Talk, TalkOptions } from "./kit/talk";
import type { DesignState, StateGroup } from "./kit/types";

type State = Pick<DesignState, "setup" | "open">;

// —— 搭档设置页 ——

/** 打开搭档页。给 partnerId 时进编辑页，"" 是新建页。 */
function partnersPage({ settings }: Stage, partnerId?: string): void {
  settings("partners", partnerId === undefined ? undefined : { section: "partners", kind: "partner", ...(partnerId && { partnerId }) });
}

/** 新建页里已经填好、还没保存的内容。 */
const newDraft = (change: Partial<PartnerDraft> = {}) => setPartnerDraft("local/new", {
  id: "pt-new", name: "发布检查", runtimeId: "rt-claude", config: { modelId: "opus", options: { effort: "medium" } },
  description: "发版前核对更新说明和安装包", instructions: "逐项核对，缺什么直接列出来。", ...change,
});

/** 打开一个已有的搭档。 */
async function editPartner(s: Stage, id = "pt-review"): Promise<void> {
  partnersPage(s, id);
  await s.find("textbox", s.t("agent.name"));
}

async function save(s: Stage): Promise<void> {
  await s.click("button", s.t("display.save"));
}

const scrollTo = (node: Element) => node.scrollIntoView({ block: "end" });

/** 点删除，停在确认弹窗。 */
async function askRemove(s: Stage): Promise<HTMLElement> {
  await editPartner(s);
  await s.click("button", s.t("partner.remove"));
  return s.find("dialog");
}

// —— @ 搭档 ——

const done = ({ talk }: Stage, title: string, options?: TalkOptions) =>
  talk(title, (it) => { it.say("好了，改动在工作区里，测试也跑过了。"); it.end(); }, options);

const write = ({ fill, t }: Stage, text: string) => fill(t("composer.messageLabel"), text);

/** 从 @ 候选里选中“代码审查”，接着写一句。 */
async function mentionPartner(s: Stage, chat: string, then: string): Promise<void> {
  await s.chat(chat);
  await write(s, "@代码");
  await s.find("option", /^代码审查/);
  s.press("Enter");
  const box = await s.find("textbox", s.t("composer.messageLabel")) as HTMLTextAreaElement;
  await s.until(() => box.value.startsWith("@代码审查 "), "选中搭档");
  await write(s, box.value + then);
}

/** 发一条带搭档的消息，被拒绝后停在提示上。 */
const refused = (fail: () => never, message: "error.partnerGone" | "error.partnerUnsupported"): State => ({
  setup(s) {
    done(s, "核对导出改动");
    s.on("SendTurn", fail);
  },
  async open(s) {
    await mentionPartner(s, "核对导出改动", "看一下这次的改动");
    s.press("Enter");
    await s.see(s.t(message));
  },
});

// —— 派给搭档 ——

const PARTNER = { id: "pt-review", name: "代码审查" };
const TASK = "审查导出模块的改动，找出会出错的地方";

/** 一张派给搭档的任务卡，带上受托的对话。 */
function hand(it: Talk, state: Delegation["state"], more: Partial<Delegation> = {}): string | undefined {
  const child = state === "queued" ? undefined : it.daemon.createSession("p-tenon", "rt-codex", {
    title: "受托：审查导出改动", partner: { ...PARTNER, instructions: "只看不改，按严重程度列出问题。" },
    delegatedFrom: { sessionId: it.id, delegationId: "dl-partner" },
  }).id;
  const completed = state === "completed";
  it.add({
    type: "delegation", status: completed ? "completed" : state === "queued" ? "pending" : "running", task: TASK, notification: "after_turn",
    delegation: {
      type: "Delegation", id: "dl-partner", rootSessionId: it.id, parentSessionId: it.id, ...(child && { childSessionId: child }), depth: 1,
      deviceId: "dev-local", runtimeId: "rt-codex", projectId: "p-tenon", state, permissionMode: "approval-required", revision: completed ? 1 : 0,
      partner: PARTNER, ...more,
    },
    ...(completed && { receipt: { turnId: "t1", revision: 1, status: "completed", text: "发现 1 个问题：导出超过 1 万行时会漏掉最后一批。", deliveredToTurnId: "t2" } }),
  });
  return child;
}

/** 一个把活派给搭档的对话。 */
const handed = (title: string, state: Delegation["state"], more?: Partial<Delegation>, see?: (t: Stage["t"]) => string): State => ({
  setup: ({ talk }) => void talk(title, (it) => {
    it.say("这部分交给搭档单独审一遍。");
    hand(it, state, more);
    it.end();
  }),
  async open(s) {
    await s.chat(title);
    await s.see(see?.(s.t) ?? s.t("delegation.partner", { name: PARTNER.name }));
  },
});

/** 打开只能交办给搭档的对话设置。 */
const partnerTools: State = {
  setup({ local, talk }) {
    const id = talk("让搭档看一下导出", (it) => {
      it.ask("@代码审查 看一下导出模块", { message: { partners: [PARTNER] } });
      it.say("好的，已经交给搭档。");
      it.end();
    }, { ask: null });
    // 这个对话里关掉了交办，只剩 @ 过的搭档可派。
    local.sessions.get(id)!["delegationTools"] = false;
  },
  async open(s) {
    await s.chat("让搭档看一下导出");
    await s.click("button", s.t("session.title"));
    await s.see(s.t("session.toolsPartners"));
  },
};

// —— 导入对话 ——

const HOUR = 3_600_000;
const row = (runtimeId: string, id: string, title: string, hours: number, more: Partial<ImportableSession> = {}): ImportableSession =>
  ({ runtimeId, nativeSessionId: id, title, updatedAt: Date.now() - hours * HOUR, cwd: "/Users/demo/Developer/tenon", worktree: false, ...more });

const rows = () => [
  row("rt-claude", "cache", "优化图片缓存", 0.1),
  row("rt-codex", "sidebar", "调整侧栏间距", 1, { cwd: "/Users/demo/Developer/tenon-worktrees/sidebar", worktree: true, branch: "feat/sidebar" }),
  row("rt-cursor", "theme", "修复深色主题", 2),
  row("rt-claude", "retry", "补上断线重连测试", 3),
  row("rt-codex", "export", "导出报表时分批读取，失败后从断点继续，不再一次读进内存", 26),
  row("rt-claude-work", "release", "整理发布说明", 50),
];

const list = (sessions: ImportableSession[] = rows(), failedRuntimeIds: string[] = []) =>
  (s: Stage) => s.on("ListImportableSessions", { result: { type: "ListImportableSessionsResult", sessions, failedRuntimeIds } });

/** 打开 tenon 项目的导入弹窗。 */
async function openImport({ find, t }: Stage): Promise<HTMLElement> {
  useShell.setState({ importing: { hostId: "local", projectId: "p-tenon" } });
  return find("dialog", t("import.title"));
}

/** 列表读到以后点第一条。 */
async function pickFirst(s: Stage): Promise<void> {
  await openImport(s);
  await s.click("option", /优化图片缓存/);
}

// —— 用时和费用 ——

/** 记一次请求和累计费用。 */
function cost(it: Talk, costUsd: number): void {
  const { run } = it.daemon.sessions.get(it.id)!;
  it.daemon.append(it.id, {
    type: "UsageUpdated", runId: run!.id, inputTokens: 21_000, outputTokens: 2_400, costUsd,
    request: { at: Date.now(), inputTokens: 3_000, cacheReadTokens: 18_000, outputTokens: 2_400 },
  });
}

const STATS = "统计导出耗时";

/** 一轮用时 95 秒的回复。 */
function answered(money: number | undefined, more: (it: Talk) => void = () => {}, options: TalkOptions = {}): (s: Stage) => void {
  return ({ talk }) => void talk(STATS, (it) => {
    it.ask(STATS, { turn: { startedAt: Date.now() - 95_000 } });
    it.say("量了三次，平均 3.2 秒，大部分时间花在读取数据库上。");
    more(it);
    if (money !== undefined) cost(it, money);
    it.end();
  }, { ...options, ask: null });
}

const stats = (setup: (s: Stage) => void, see: (t: Stage["t"]) => string, then?: (s: Stage) => unknown): State => ({
  setup,
  async open(s) {
    await s.chat(STATS);
    await then?.(s);
    await s.see(see(s.t));
  },
});

/** 金额前面的那几个字。 */
const label = (key: "turnStats.total" | "turnStats.sessionTotal" | "turnStats.afterRefresh" | "turnStats.runTotal") =>
  (t: Stage["t"]) => t(key, { amount: "" }).trim();

export default [
  {
    title: "设置 · 搭档",
    states: [
      {
        id: "settings-partners-list", title: "搭档列表", look: "每个搭档一行：名称、适合做什么和用的模型",
        async open(s) {
          partnersPage(s);
          await s.see("代码审查");
        },
      },
      {
        id: "settings-partners-empty", title: "还没有搭档", look: "卡片中间一句说明和新建按钮",
        setup: ({ local }) => void (local.partners = []),
        async open(s) {
          partnersPage(s);
          await s.see(s.t("partner.empty"));
        },
      },
      {
        id: "settings-partners-new", title: "新建搭档", look: "空表单，模型下面提示要选定一个，保存按钮不可点",
        async open(s) {
          partnersPage(s);
          await s.click("button", s.t("partner.new"));
          await s.see(s.t("partner.needModel"));
        },
      },
      {
        id: "settings-partners-edit", title: "编辑搭档", look: "已填好的表单，右上有删除按钮",
        open: (s) => editPartner(s),
      },
      {
        id: "settings-partners-mode-menu", title: "搭档的放行方式", look: "菜单里第一项是按交办规则",
        async open(s) {
          partnersPage(s, "");
          await s.click("button", s.t("partner.unset"));
          await s.see(s.t("partner.unsetHint"));
        },
      },
      {
        id: "settings-partners-unsaved", title: "改了还没保存", look: "底部写有未保存的修改，可以放弃",
        async open(s) {
          await editPartner(s);
          await s.fill(s.t("agent.name"), "代码审查（严格）");
          await s.see(s.t("agent.roleUnsaved"));
          scrollTo(await s.find("button", s.t("display.save")));
        },
      },
      {
        id: "settings-partners-draft", title: "回来接着填", look: "上次没保存的内容还在，可以继续改或保存",
        setup: () => newDraft(),
        async open(s) {
          partnersPage(s, "");
          await s.see(s.t("agent.roleUnsaved"));
        },
      },
      {
        id: "settings-partners-left", title: "没保存就离开", look: "回到列表，右上提示还没保存，可以点回去",
        async open(s) {
          await editPartner(s);
          await s.fill(s.t("agent.name"), "代码审查（严格）");
          await s.click("button", s.t("pages.settings.partners"), { nth: 1 });
          await s.see(s.t("partner.left"));
        },
      },
      {
        id: "settings-partners-same-name", title: "名称重复", look: "名称框下红字提示已有同名的搭档",
        setup: () => newDraft({ name: "界面开发" }),
        async open(s) {
          partnersPage(s, "");
          await s.see(s.t("partner.sameName"));
        },
      },
      {
        id: "settings-partners-too-long", title: "字数超了", look: "名称和说明框下红字写超了多少字",
        setup: () => newDraft({ name: "发版前核对更新说明、安装包、签名公证结果和自动更新清单的检查搭档（含内测版和正式版）", description: "发版前逐项核对。".repeat(40) }),
        async open(s) {
          partnersPage(s, "");
          await s.see(/\d+ \/ 300 · /);
        },
      },
      {
        id: "settings-partners-need-effort", title: "还没选思考深度", look: "模型下面橙字提示，保存按钮不可点",
        setup({ local, runtime }) {
          const models = structuredClone(local.runtime("rt-codex").models);
          for (const model of models) for (const option of model.optionDescriptors) if (option.id === "effort") delete option.defaultValue;
          runtime("rt-codex", { models });
          newDraft({ runtimeId: "rt-codex", config: { modelId: "gpt-6.2-sol" } });
        },
        async open(s) {
          partnersPage(s, "");
          await s.see(s.t("partner.needEffort"));
        },
      },
      {
        id: "settings-partners-config-gone", title: "原来的选择失效", look: "保存没成，红字要求重新选模型或放行方式",
        setup: ({ on }) => on("SavePartner", { fail: "InvalidSessionConfig" }),
        async open(s) {
          await editPartner(s);
          await save(s);
          await s.see(s.t("partner.configGone"));
          scrollTo(await s.find("button", s.t("display.save")));
        },
      },
      {
        id: "settings-partners-limit", title: "满 30 个", look: "保存没成，红字写最多 30 个",
        setup({ local, on }) {
          local.partners = Array.from({ length: 30 }, (_, at): Partner => ({ ...local.partners[at % 3]!, id: `pt-${at}`, name: `搭档 ${at + 1}` }));
          newDraft();
          on("SavePartner", { fail: "PartnerLimitReached" });
        },
        async open(s) {
          partnersPage(s, "");
          await save(s);
          await s.see(s.t("partner.limit"));
          scrollTo(await s.find("button", s.t("display.save")));
        },
      },
      {
        id: "settings-partners-remove", title: "删除确认", look: "弹窗问是否删除，已派出的活不受影响",
        async open(s) {
          await askRemove(s);
        },
      },
      {
        id: "settings-partners-remove-failed", title: "删除失败", look: "表单下面红字写没能删除和原因",
        setup: ({ on }) => on("RemovePartner", { fail: "RuntimeFailed", message: "电脑没有响应" }),
        async open(s) {
          const dialog = await askRemove(s);
          await s.click("button", s.t("partner.remove"), { in: dialog });
          await s.see("电脑没有响应");
          scrollTo(await s.find("button", s.t("display.save")));
        },
      },
      {
        id: "settings-partners-read-failed", title: "读取搭档失败", look: "右上提示读取失败，页面里没有列表",
        setup: ({ on }) => on("ListPartners", { fail: "RuntimeFailed", message: "电脑没有响应" }),
        async open(s) {
          partnersPage(s);
          await s.see(s.t("partner.readFailed"));
        },
      },
      {
        id: "settings-partners-outdated", title: "这台电脑版本旧", look: "只有说明和要先更新的提示",
        setup: ({ local }) => void (local["options"].features!.partners = false),
        async open(s) {
          partnersPage(s);
          await s.see(s.t("agent.outdated"));
        },
      },
    ],
  },
  {
    title: "输入框 · @ 搭档",
    states: [
      {
        id: "input-partner-candidates", title: "@ 出搭档", look: "候选最上面一组是搭档：名称、适合做什么和模型",
        setup: (s) => void done(s, "核对导出改动"),
        async open(s) {
          await s.chat("核对导出改动");
          await write(s, "@");
          await s.find("option", /^代码审查/);
        },
      },
      {
        id: "input-partner-mentioned", title: "已经 @ 了搭档", look: "输入框上方多一个带握手图标的标签",
        setup: (s) => void done(s, "核对导出改动"),
        async open(s) {
          await mentionPartner(s, "核对导出改动", "看一下这次的改动");
        },
      },
      {
        id: "input-partner-gone", title: "搭档已删除", look: "右上提示发送失败：搭档已被删除，写的内容还在",
        ...refused(() => { throw new MockError({ type: "CommandError", code: "NotFound", message: "Unknown partner" }); }, "error.partnerGone"),
      },
      {
        id: "input-partner-unsupported", title: "这个 Agent 不能派", look: "右上提示这个 Agent 不能派活给搭档",
        ...refused(() => { throw new MockError({ type: "UnsupportedCapability", runtimeId: "rt-claude", capability: "sessionMcp" }); }, "error.partnerUnsupported"),
      },
      {
        id: "input-queue-steer-busy", title: "回复中插不进去", look: "右上提示这一轮结束后自动发送，消息留在排队里",
        setup({ talk, on }) {
          talk("整理导出模块", (it) => void it.say("我先看一下现有的实现，再动手改。"));
          on("SteerTurn", { fail: "TurnBusy" });
        },
        async open(s) {
          await mentionPartner(s, "整理导出模块", "改完帮我审一遍");
          s.press("Enter");
          await s.see(s.t("queue.steerBusy"));
        },
      },
    ],
  },
  {
    title: "对话 · 派给搭档",
    states: [
      {
        id: "thread-partner-message", title: "消息里 @ 的搭档", look: "自己发的消息里搭档名字带底色",
        setup: ({ talk }) => void talk("请搭档审导出改动", (it) => {
          it.ask("@代码审查 看一下导出模块的改动", { message: { partners: [PARTNER] } });
          it.say("好的，我把改动范围整理给搭档。");
          it.end();
        }, { ask: null }),
        async open(s) {
          await s.chat("请搭档审导出改动");
          await s.find("button", s.t("session.title"));
          await s.until(() => document.querySelector("[data-partner]"), "消息里的搭档名");
        },
      },
      { id: "thread-partner-running", title: "搭档正在做", look: "任务卡写着交给哪个搭档，状态进行中", ...handed("导出改动交给搭档", "running") },
      { id: "thread-partner-done", title: "搭档做完了", look: "任务卡带上搭档交回的结论", ...handed("搭档审完导出改动", "completed") },
      {
        id: "thread-partner-grant", title: "搭档需要授权", look: "确认区说明搭档要更高的放行方式，请你授权",
        ...handed("搭档要改文件", "queued", { permissionRequest: { harness: "codex", parentMode: "approval-required", requestedMode: "full-access" } }, (t) => t("approval.allowSession")),
      },
      {
        id: "thread-partner-overview", title: "受托对话的搭档", look: "对话概览里多一行搭档名称", size: [1440, 800],
        setup: ({ talk }) => void talk("派出导出审查", (it) => {
          const child = hand(it, "running")!;
          it.daemon.startRun(child);
          it.daemon.startTurn(child, TASK, undefined, false);
          it.end();
        }),
        async open(s) {
          await s.chat("受托：审查导出改动");
          const overview = await s.find("complementary", s.t("overview.title"));
          await s.until(() => overview.innerText.includes(PARTNER.name), "搭档一行");
        },
      },
      { id: "settings-partners-session-tools", title: "只能交给 @ 过的", look: "对话设置的交办开关下写只能交给 @ 过的搭档", ...partnerTools },
    ],
  },
  {
    title: "导入对话",
    states: [
      {
        id: "side-import-menu", title: "项目菜单里导入", look: "项目的更多菜单里有导入对话",
        async open({ hover, click, find, t }) {
          const name = t("project.menu", { name: "tenon" });
          await hover("button", name);
          await click("button", name);
          await find("menuitem", t("project.import"));
        },
      },
      {
        id: "side-import-list", title: "可导入的对话", look: "按时间列出外面的对话，带 Agent 图标，分支工作区另有标记",
        setup: list(),
        async open(s) {
          await openImport(s);
          await s.see("feat/sidebar");
        },
      },
      {
        id: "side-import-loading", title: "正在读取", look: "弹窗里写正在读取对话",
        setup: ({ on }) => on("ListImportableSessions", { hang: true }),
        async open(s) {
          await openImport(s);
          await s.see(s.t("import.loading"));
        },
      },
      {
        id: "side-import-filter", title: "按 Agent 筛选", look: "下拉里选看哪个 Agent 的对话",
        setup: list(),
        async open(s) {
          await openImport(s);
          await s.click("combobox", s.t("import.filter"));
          await s.find("option", s.t("import.all"));
        },
      },
      {
        id: "side-import-no-match", title: "搜不到对话", look: "搜索后列表空着，写没有匹配",
        setup: list(),
        async open(s) {
          const dialog = await openImport(s);
          await s.see("优化图片缓存");
          await s.fill(s.t("import.search"), "支付回调", { in: dialog });
          await s.until(() => !dialog.innerText.includes("优化图片缓存"), "列表清空");
        },
      },
      {
        id: "side-import-empty", title: "没有可导入的", look: "弹窗里写没有可导入的对话",
        setup: list([]),
        async open(s) {
          await openImport(s);
          await s.see(s.t("import.empty"));
        },
      },
      {
        id: "side-import-failed", title: "读取对话失败", look: "弹窗里写读取对话失败",
        setup: ({ on }) => on("ListImportableSessions", { fail: "RuntimeFailed", message: "电脑没有响应" }),
        async open(s) {
          await openImport(s);
          await s.see(s.t("import.loadFailed"));
        },
      },
      {
        id: "side-import-missing", title: "部分 Agent 读不出", look: "列表下面写没能读取哪几个的对话",
        setup: list(rows().filter(({ runtimeId }) => runtimeId === "rt-claude"), ["rt-codex", "rt-cursor"]),
        async open(s) {
          await openImport(s);
          await s.see("Cursor");
        },
      },
      {
        id: "side-import-busy", title: "正在导入", look: "选中的那一行转圈写正在导入",
        setup(s) {
          list()(s);
          s.on("ImportSession", { hang: true });
        },
        async open(s) {
          await pickFirst(s);
          await s.see(s.t("import.busy"));
        },
      },
      {
        id: "side-import-error", title: "导入失败", look: "右上提示导入对话失败，弹窗还开着",
        setup(s) {
          list()(s);
          s.on("ImportSession", { fail: "RuntimeFailed", message: "原来的对话记录读不出来" });
        },
        async open(s) {
          await pickFirst(s);
          await s.see(s.t("import.failed"));
        },
      },
      {
        id: "thread-imported", title: "导入后的对话", look: "进入导入的对话，看到原来的问答",
        setup: ({ local }) => void (local["options"].importable = [row("rt-claude", "cache", "优化图片缓存", 0.1)]),
        async open(s) {
          await pickFirst(s);
          await s.see("改好了，相关测试都通过了。");
        },
      },
    ],
  },
  {
    title: "左栏 · 只有一台电脑",
    states: [
      {
        id: "side-alone-projects", title: "侧栏写“项目”", look: "只有一台电脑时不提电脑名，分组直接叫项目", mode: "started",
        async open({ find, t }) {
          await find("group", t("sidebar.projects"));
        },
      },
    ],
  },
  {
    title: "对话 · 用时和费用",
    states: [
      {
        id: "thread-stats-session", title: "用时和会话累计", look: "回复下方写时间、用时和会话累计费用",
        ...stats(answered(0.42), label("turnStats.sessionTotal")),
      },
      {
        id: "thread-stats-elapsed", title: "只有用时", look: "Agent 不报费用时只写时间和用时",
        ...stats(answered(undefined, undefined, { runtimeId: "rt-codex" }), (t) => t("turnStats.elapsed", { time: "" }).trim()),
      },
      {
        id: "thread-stats-total", title: "累计费用", look: "更早的内容没载入时只写累计",
        ...stats(answered(3.18), label("turnStats.total"), async (s) => {
          await s.see(label("turnStats.sessionTotal")(s.t));
          s.on("GetSnapshot", { hang: true }, { before: "earlier" });
          const line = await s.until(() => document.querySelector("[data-turn-stats]"), "费用一行");
          updateSlice(useApp.getState().selectedId!, (slice) => ({ ...slice, before: "earlier" }));
          line.scrollIntoView({ block: "nearest" });
        }),
      },
      {
        id: "thread-stats-refreshed", title: "整理后累计", look: "整理过上下文后，费用从整理时算起",
        ...stats(answered(0.17, (it) => void it.add({ type: "contextRefresh", turnId: undefined, trigger: "manual", sections: [], estimatedTokens: 4_200 })), label("turnStats.afterRefresh")),
      },
      {
        id: "thread-stats-run", title: "本次运行", look: "有的 Agent 只报本次运行的费用",
        ...stats(answered(0.08, undefined, { runtimeId: "rt-pi" }), label("turnStats.runTotal")),
      },
      {
        id: "thread-stats-tooltip", title: "悬停看明细", look: "悬停提示里有完整日期、输出量和速度",
        ...stats(answered(0.42), (t) => t("turnStats.speedHint"), async (s) => {
          const node = await s.until(() => document.querySelector("[data-turn-stats]"), "费用一行");
          const { x, y, width, height } = node.getBoundingClientRect();
          // 先停在旁边再移上去，提示才会弹出。
          await window.tenonDesign!.hover(x + width / 2, y + 80);
          await s.sleep(100);
          await window.tenonDesign!.hover(x + width / 2, y + height / 2);
        }),
      },
    ],
  },
] satisfies StateGroup[];
