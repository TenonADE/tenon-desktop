// 侧栏、搜索和历史弹窗、头像、项目与电脑显示设置、插件原生面板、右侧边栏。
import type { PinScope, PluginManifest, PluginViewContent, Session } from "@tenonade/protocol";
import photo from "../../lib/mock/domo-photo.jpg?inline";
import { MACBOOK } from "../../lib/mock/scenario";
import { newDraft, openPeerSession, setPluginEnabled } from "../../state/actions";
import { currentPlace, openPanel, updateTab, usePanels } from "../../state/panels";
import { showActivity, useShell } from "../../state/shell";
import { useApp } from "../../state/store";
import { stopPanels } from "../panels/host";
import type { Stage } from "./kit/stage";
import { Talk } from "./kit/talk";
import type { DesignState, StateGroup } from "./kit/types";

const HOUR = 3_600_000;
/** 图片头像的编号是 64 位十六进制。 */
const PHOTO_ID = "a".repeat(64);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 侧栏里这一行的按钮，名称以标题开头。 */
const named = (title: string) => new RegExp("^" + escape(title));
const reveal = (node: Element, block: ScrollLogicalPosition = "center") => node.scrollIntoView({ block });

/** 一个说完了的对话。 */
function done({ talk }: Stage, title: string, session?: Partial<Session>, projectId?: string): string {
  return talk(title, (it) => {
    it.say("好了，已经处理完。");
    it.end();
  }, { session, ...(projectId && { projectId }) });
}
const running = ({ talk }: Stage, title: string, projectId?: string) => talk(title, (it) => void it.say("正在处理…"), projectId ? { projectId } : {});
const pin = (scope: PinScope): Partial<Session> => ({ pinned: scope === "global", pin: { scope, at: Date.now() } });

/** 收起本机，让下面的电脑露出来。 */
const foldLocal = () => useShell.setState({ folded: { "local/": true } });

/** 右键打开一行的菜单。 */
async function rowMenu({ rightClick, find }: Stage, title: string): Promise<void> {
  reveal(await find("button", named(title), { nth: 0 }));
  await rightClick("button", named(title), { nth: 0 });
  await find("menu", undefined, { nth: 0 });
}
/** 菜单里再展开一项子菜单。 */
async function submenu({ find, press }: Stage, name: string | RegExp): Promise<void> {
  (await find("menuitem", name)).focus();
  press("ArrowRight");
  await find("menu", undefined, { nth: 1 });
}
async function sidebarSees({ find }: Stage, title: string): Promise<void> {
  reveal(await find("button", named(title), { nth: 0 }));
}

/** 打开搜索弹窗，可带搜索词。 */
async function search({ find, fill, t }: Stage, query?: string): Promise<void> {
  useShell.setState({ palette: true });
  await find("dialog");
  if (query !== undefined) await fill(t("palette.title"), query);
}
/** 进入一个对话内搜索。 */
async function searchInside(stage: Stage, query: string): Promise<void> {
  await search(stage, query);
  await stage.click("option", new RegExp(stage.t("palette.inside")), { nth: 0 });
  await stage.see(stage.t("palette.back"));
}
/** 一个反复提到“回归清单”的长对话，count 是条数。 */
function longTalk({ talk }: Stage, count: number): void {
  talk("整理发布回归清单", (it) => {
    for (let i = 1; i <= count; i++) it.say(`回归清单第 ${i} 项：安装、登录、升级都要各走一遍。`);
    it.end();
  });
}

/** 打开项目的显示设置。 */
async function editProject({ find, hostId, host }: Stage, projectId = "p-tenon", computer?: string): Promise<HTMLElement> {
  useShell.setState({ editing: { hostId: hostId(computer ? host(computer) : undefined), projectId } });
  return find("dialog");
}
function pngFile(): File {
  const canvas = Object.assign(document.createElement("canvas"), { width: 800, height: 600 });
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#3d7a68";
  context.fillRect(0, 0, 800, 600);
  context.fillStyle = "#f2c14e";
  context.arc(400, 300, 200, 0, Math.PI * 2);
  context.fill();
  const bytes = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]!), (char) => char.charCodeAt(0));
  return new File([bytes], "项目封面.png", { type: "image/png" });
}

async function history(stage: Stage): Promise<void> {
  const { chat, page, settings, sleep, find } = stage;
  await chat("核对开发流程");
  await sleep(100);
  page("plugins");
  await sleep(100);
  settings("general");
  await sleep(100);
  newDraft({ hostId: "local", projectId: "p-site" });
  await sleep(100);
  await chat("运行测试");
  await sleep(100);
  await chat("总结这个项目");
  useShell.setState({ history: true });
  await find("dialog");
}

// —— 插件面板 ——

/** 一个只用来演示原生面板的插件。 */
function demoPlugin({ local }: Stage, content?: PluginViewContent, { requires, status = "running", error, on: daemon = local }: {
  requires?: "session"; status?: "running" | "starting" | "failed"; error?: string; on?: Stage["local"];
} = {}): void {
  const manifest: PluginManifest = {
    id: "release-board", name: "发布看板", version: "1.2.0", api: 1, entry: "dist/main.mjs",
    contributes: {
      panels: [{ id: "main", title: { zh: "发布看板", en: "Releases" }, icon: "list", kind: "native", ...(requires && { requires }) }],
      actions: [
        { id: "refresh", title: "刷新", fields: [] },
        { id: "retry", title: "重跑", fields: [] },
        { id: "note", title: "记一条备注", fields: [{ id: "text", title: "备注", type: "text" }, { id: "notify", title: "同时通知我", type: "boolean" }, { id: "level", title: "紧急程度", type: "enum", options: ["一般", "紧急"] }] },
      ],
    },
  };
  daemon.setPlugin(manifest.id, { type: "PluginInfo", manifest, enabled: true, status, ...(error && { error }) });
  if (content) daemon.setPluginView(manifest.id, "main", content);
}
/** 在一个对话里打开演示面板。 */
async function openDemo({ chat, until, host, hostId }: Stage, title = "核对开发流程", computer?: string): Promise<void> {
  await chat(title);
  await until(() => useApp.getState().hosts[hostId(computer ? host(computer) : undefined)]!.plugins.some(({ manifest }) => manifest.id === "release-board"), "演示插件");
  openPanel("release-board", "main");
}
const LIST: PluginViewContent = {
  type: "list",
  actions: ["refresh", "note"],
  groups: [{ id: "now", title: "这次发布" }, { id: "later", title: "以后再说" }, { id: "old", title: "已发布", collapsed: true }],
  items: [
    { id: "1", group: "now", title: "确认更新说明", detail: "等你看一眼文案", tone: "waiting", status: "待确认", updatedAt: Date.now() - 5 * 60_000 },
    { id: "2", group: "now", title: "打包安装包", detail: "正在签名", tone: "running", status: "进行中", place: { projectId: "p-tenon", runtimeId: "rt-claude" }, updatedAt: Date.now() - 60_000 },
    { id: "3", group: "now", title: "跑全量测试", detail: "214 个用例全部通过", tone: "success", status: "通过", updatedAt: Date.now() - HOUR },
    { id: "4", group: "now", title: "上传到下载站", detail: "网络超时", tone: "error", status: "失败", actions: ["retry"], updatedAt: Date.now() - 2 * HOUR },
    { id: "5", group: "old", title: "1.0.0", updatedAt: Date.now() - 90 * HOUR },
  ],
};
/** 打开右侧边栏里的一个内置面板。 */
async function builtin({ chat, panel }: Stage, id: string, title = "核对开发流程"): Promise<void> {
  await chat(title);
  await panel(id);
}

const sidebar: DesignState[] = [
  {
    id: "side-first-project", title: "还没有项目", look: "侧栏上方有“还没有项目”和添加项目按钮", mode: "fresh",
    open: ({ see, t }) => see(t("sidebar.noProjects")),
  },
  {
    id: "side-empty", title: "没有任何对话", look: "活动视图里只有一句“还没有对话”", mode: "fresh",
    async open({ see, t }) {
      showActivity(true);
      await see(t("sidebar.empty"));
    },
  },
  {
    id: "side-empty-project", title: "项目里还没有对话", look: "项目下面只有一行“还没有对话”", mode: "fresh",
    setup: ({ local }) => void local.projects.push({ type: "Project", id: "p-blog", deviceId: "dev-local", name: "blog", path: "~/Developer/blog" }),
    open: ({ see, t }) => see(t("sidebar.empty")),
  },
  {
    id: "side-status-marks", title: "对话状态标记", look: "每行行尾分别是等你处理、出错、进行中、后台运行、已中断、启动中、未读", mode: "started",
    setup(stage) {
      const { talk, local } = stage;
      useShell.setState({ expanded: { "local/p-blog": true } });
      const on = { projectId: "p-blog" };
      done(stage, "未读：标题加粗", undefined, "p-blog");
      local.createSession("p-blog", "rt-claude", { title: "启动中", updatedAt: Date.now() });
      talk("已中断：图标变灰", (it) => it.end("cancelled"), on);
      done(stage, "后台运行：预览服务", { background: true }, "p-blog");
      running(stage, "进行中：生成站点地图", "p-blog");
      talk("出错：部署到测试站", (it) => it.end("failed", "命令退出码 1"), on);
      talk("等你处理：清理缓存", (it) => it.approve({ tool: { command: "rm -rf dist" } }), on);
    },
    open: (stage) => sidebarSees(stage, "等你处理：清理缓存"),
  },
  {
    id: "side-status-marks-stale", title: "离线时仍显示进行中", look: "另一台电脑离线，原本在跑的对话行尾换成过期标记，整组变淡",
    setup: ({ talk, host }) => {
      foldLocal();
      talk("跑真机冒烟测试", (it) => void it.say("正在安装…"), { on: host() });
    },
    async open(stage) {
      await sidebarSees(stage, "跑真机冒烟测试");
      stage.link(stage.host(), "unreachable");
      await stage.see(stage.t("peer.state.offline"));
    },
  },
  {
    id: "side-folder-more", title: "项目内对话折叠", look: "项目末尾是“再显示 N 个”",
    async open({ find, t }) {
      reveal(await find("button", new RegExp(t("sidebar.showMore", { count: 999 }).replace("999", "\\d+")), { nth: 0 }));
    },
  },
  {
    id: "side-many", title: "项目和对话极多", look: "列表很长要滚动，长名称被省略", mode: "many",
    async open({ find, t }) {
      reveal(await find("button", t("sidebar.project", { name: "enterprise-customer-onboarding-and-account-provisioning-service" })), "center");
    },
  },
  {
    id: "side-title-long", title: "超长标题与项目名", look: "标题和项目名单行省略",
    setup(stage) {
      const at = stage.local.projects.findIndex(({ id }) => id === "p-tenon");
      stage.local.projects[at] = { ...stage.local.projects[at]!, name: "enterprise-customer-onboarding-and-provisioning-service" };
      done(stage, "用户反馈在弱网环境下偶尔会重复提交两次订单，需要先复现再确认原因");
    },
    open: (stage) => sidebarSees(stage, "用户反馈在弱网环境下"),
  },
  {
    id: "side-collapsed", title: "侧栏已收起", look: "侧栏不见了，只剩图标栏，按钮提示“展开侧栏”",
    async open({ hover, t }) {
      useShell.setState({ open: false });
      await hover("button", t("sidebar.expand"));
    },
  },
  {
    id: "side-resize-drag", title: "拖动调整侧栏宽度", look: "侧栏右边缘出现一条高亮的拖动线",
    async open({ find, hover, t }) {
      (await find("separator", t("sidebar.resize"))).focus();
      await hover("separator", t("sidebar.resize"));
    },
  },
  {
    id: "side-toolbar-disabled", title: "工具栏按钮置灰", look: "插件页里收起侧栏和前进按钮是灰的",
    async open({ page, find, t }) {
      page("plugins");
      await find("button", t("sidebar.collapse"));
    },
  },
  {
    id: "side-subtasks", title: "子对话折叠与展开", look: "父对话展开后下面挂着两个子对话",
    setup(stage) {
      const parent = done(stage, "核对三个平台的安装包");
      for (const title of ["子任务：核对 macOS 包", "子任务：核对 Windows 包"]) {
        const child = stage.local.createSession("p-tenon", "rt-claude", { title, kind: "subagent", readOnly: true, canDelegate: false, parentSessionId: parent, parentItemId: title, updatedAt: Date.now() });
        stage.local.startRun(child.id);
        stage.local.endTurn(child.id, stage.local.startTurn(child.id, title, undefined, false).turn.id, "completed");
      }
      useShell.setState({ expanded: { [parent]: true } });
    },
    open: (stage) => sidebarSees(stage, "子任务：核对 Windows 包"),
  },
  {
    id: "side-dispatched", title: "由其他对话派出", look: "行首带派出标记，一个来自本机，一个来自另一台电脑",
    setup(stage) {
      const root = done(stage, "安排发布前检查");
      done(stage, "受托：检查升级脚本", { delegatedFrom: { sessionId: root, delegationId: "d-local" } });
      done(stage, "受托：在本机复现崩溃", { delegatedFrom: { sessionId: "on-macbook", delegationId: "d-remote", peerId: MACBOOK, deviceId: "MacBook" } });
      useShell.setState({ expanded: { [root]: true } });
    },
    open: (stage) => sidebarSees(stage, "受托：在本机复现崩溃"),
  },
  {
    id: "side-worktree-note", title: "工作树分支说明", look: "对话行多一行分支名",
    setup: (stage) => void done(stage, "登录页改用验证码", { workspace: { path: "/Users/demo/Developer/tenon-login", branch: "feat/code-login", worktree: true } }),
    open: (stage) => sidebarSees(stage, "登录页改用验证码"),
  },
  {
    id: "side-preview-card", title: "悬停预览卡：已完成", look: "对话旁弹出卡片：项目、Agent、状态和最后一句回复",
    setup: ({ talk }) => void talk("排查首页加载慢", (it) => {
      it.say("定位到了：首页一次拉了全部历史记录。改成分页后，首屏从 3.2 秒降到 0.8 秒。");
      it.end();
    }),
    async open({ hover, see }) {
      await hover("button", named("排查首页加载慢"));
      await see("首屏从 3.2 秒降到 0.8 秒");
    },
  },
  {
    id: "side-preview-card-status", title: "悬停预览卡：等你处理", look: "预览卡里状态是“等待你”",
    setup: ({ talk }) => void talk("清理构建缓存", (it) => it.approve({ tool: { command: "rm -rf node_modules/.cache" } })),
    async open({ hover, sleep }) {
      await hover("button", named("清理构建缓存"), { nth: 0 });
      await sleep(900);
    },
  },
  {
    id: "side-preview-card-new", title: "悬停预览卡：没开始", look: "还没说话的对话，预览卡里没有回复",
    setup: ({ local }) => local.startRun(local.createSession("p-tenon", "rt-claude", { title: "准备周会材料", updatedAt: Date.now() }).id),
    async open({ hover, sleep }) {
      await hover("button", named("准备周会材料"));
      await sleep(900);
    },
  },
  {
    id: "side-task-menu", title: "对话操作菜单", look: "行上有归档和更多按钮，菜单里是重命名、置顶、稍后、分组、归档",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open({ hover, click, find, t }) {
      const name = t("task.menu", { name: "调整首页布局" });
      await hover("button", name);
      await click("button", name);
      await find("menu");
    },
  },
  {
    id: "side-task-menu-none", title: "离线对话没有操作", look: "鼠标停在离线电脑的对话上，没有任何按钮",
    setup: () => foldLocal(),
    async open(stage) {
      await sidebarSees(stage, "检查移动端构建");
      stage.link(stage.host(), "unreachable");
      await stage.see(stage.t("peer.state.offline"));
      await stage.hover("button", named("检查移动端构建"));
    },
  },
  {
    id: "side-task-menu-old", title: "旧版电脑菜单精简", look: "菜单里只有重命名、置顶和归档",
    setup: ({ host }) => {
      foldLocal();
      host()["options"].features!.sessionOrganization = false;
    },
    open: (stage) => rowMenu(stage, "检查移动端构建"),
  },
  {
    id: "side-rename", title: "行内重命名", look: "标题变成输入框",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      await rowMenu(stage, "调整首页布局");
      await stage.click("menuitem", stage.t("task.rename"));
      await stage.find("textbox", stage.t("task.name"));
    },
  },
  {
    id: "side-pin-menu", title: "置顶范围菜单", look: "置顶子菜单里可选全局、本设备、项目",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      await rowMenu(stage, "调整首页布局");
      await submenu(stage, stage.t("task.pin"));
    },
  },
  {
    id: "side-pin-toast", title: "置顶成功提示", look: "右上提示已置顶，并告诉你到哪里查看",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      showActivity(true);
      await rowMenu(stage, "调整首页布局");
      await submenu(stage, stage.t("task.pin"));
      await stage.click("menuitemcheckbox", /tenon/);
      await stage.see(stage.t("activity.seeFolders"));
    },
  },
  {
    id: "side-pinned-section", title: "置顶分区和图钉", look: "活动视图里有“置顶”分区，行尾带图钉",
    setup(stage) {
      done(stage, "每天要看的发布清单", pin("global"));
      done(stage, "常用的排查记录", pin("global"));
    },
    async open(stage) {
      showActivity(true);
      reveal(await stage.find("region", stage.t("sidebar.pinned")), "start");
    },
  },
  {
    id: "side-snooze-menu", title: "稍后处理菜单", look: "子菜单里是几个时间和自定义",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      await rowMenu(stage, "调整首页布局");
      await submenu(stage, stage.t("snooze.title"));
    },
  },
  {
    id: "side-snooze-custom", title: "自定义稍后时间", look: "弹窗里填日期和时间",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      await rowMenu(stage, "调整首页布局");
      await submenu(stage, stage.t("snooze.title"));
      await stage.click("menuitem", stage.t("snooze.custom"));
      await stage.see(stage.t("snooze.customTitle"));
    },
  },
  {
    id: "side-snooze-toast", title: "设置稍后成功提示", look: "右上提示什么时候再提醒，可撤销，对话从原处移走",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      await rowMenu(stage, "调整首页布局");
      await submenu(stage, stage.t("snooze.title"));
      await stage.click("menuitem", new RegExp("^" + stage.t("snooze.hour")));
      await stage.see(stage.t("task.undo"));
    },
  },
  {
    id: "side-snoozed", title: "稍后列表", look: "侧栏底部“稍后”展开，列出对话和提醒时间",
    setup(stage) {
      done(stage, "下周再看的性能报告", { snoozedUntil: Date.now() + 72 * HOUR });
      done(stage, "晚点回复评审意见", { snoozedUntil: Date.now() + 2 * HOUR });
    },
    async open(stage) {
      useShell.setState({ foot: "later" });
      await stage.find("button", named("晚点回复评审意见"));
    },
  },
  {
    id: "side-earlier", title: "更早的对话", look: "活动视图底部“更早”展开",
    async open({ click, see, t }) {
      showActivity(true);
      await click("button", t("activity.earlier"));
      await see(t("activity.earlier"));
    },
  },
  {
    id: "side-needs-you", title: "需要你处理", look: "活动视图顶部列出等你的几件事和要决定的内容",
    async open({ see, find, t }) {
      showActivity(true);
      await see(t("needs.title"));
      reveal(await find("region", t("needs.title")), "start");
    },
  },
  {
    id: "side-needs-you-folder", title: "需要你：按项目", look: "按项目视图里点开“N 件等你”",
    async open({ find }) {
      useShell.setState({ expanded: { needs: true } });
      reveal(await find("region", /等你|需要你/), "start");
    },
  },
  {
    id: "side-tall-states", title: "活动卡片状态", look: "两行卡片：红色出错、琥珀等待、稍后到期、进行中", mode: "started",
    setup(stage) {
      done(stage, "到点提醒：复查内存占用", { snoozedUntil: Date.now() - 60_000 }, "p-blog");
      running(stage, "进行中：生成更新说明", "p-blog");
      stage.talk("出错：上传安装包", (it) => it.end("failed", "网络超时，上传中断"), { projectId: "p-blog" });
      stage.talk("等你：删除旧构建产物", (it) => it.approve({ tool: { command: "rm -rf release/old" } }), { projectId: "p-blog" });
    },
    async open(stage) {
      showActivity(true);
      await sidebarSees(stage, "进行中：生成更新说明");
    },
  },
  {
    id: "side-activity-running", title: "进行中与待查看", look: "活动视图里“进行中”超出几条后折叠",
    setup(stage) {
      for (const name of ["首页性能", "登录流程", "导出功能", "支付回调", "搜索接口", "深色主题", "日志格式"]) running(stage, `优化${name}`);
    },
    async open({ find, t }) {
      showActivity(true);
      reveal(await find("region", t("activity.running")), "start");
    },
  },
  {
    id: "side-activity-range", title: "最近分区的时间范围", look: "分区标题随设置变成“48 小时”",
    async open({ find, t }) {
      useShell.setState({ recentRange: "h48" });
      showActivity(true);
      reveal(await find("region", t("activity.range.h48")), "start");
    },
  },
  {
    id: "side-domo-section", title: "Domo 分区", look: "侧栏顶部每个 Domo 两行：头像状态、摘要、话题数",
    setup({ local }) {
      const { id } = local.createAgent("rt-claude", ["p-tenon"], { title: "Domo：准备周报", updatedAt: Date.now() });
      const it = new Talk(local, id);
      it.ask("整理本周进展");
      it.question("周报发给谁？", [{ id: "team", label: "团队" }, { id: "me", label: "只发给我" }]);
    },
    open: (stage) => sidebarSees(stage, "Domo：准备周报"),
  },
  {
    id: "side-domo-section-offline", title: "Domo：电脑离线", look: "另一台电脑的 Domo 半透明并写着电脑名",
    async open(stage) {
      await sidebarSees(stage, "Domo：移动端");
      stage.link(stage.host(), "unreachable");
      await stage.see(stage.t("peer.state.offline"));
      await sidebarSees(stage, "Domo：移动端");
    },
  },
  {
    id: "side-domo-topics-more", title: "话题超过三个折叠", look: "Domo 下只列几个话题，末尾“再显示”",
    async open({ click, find, t }) {
      await click("button", t("topic.list", { name: "Domo：官网改版" }));
      const domos = await find("region", t("app.superAgent"));
      reveal(await find("button", new RegExp(t("sidebar.showMore", { count: 999 }).replace("999", "\\d+")), { in: domos }));
    },
  },
  {
    id: "side-host-remote", title: "其他电脑的分组头", look: "电脑名旁写着连接方式", setup: () => foldLocal(),
    async open({ find, t }) {
      reveal(await find("button", t("host.menu", { name: "MacBook" })).catch(() => find("group", "MacBook")), "start");
    },
  },
  {
    id: "side-host-offline", title: "其他电脑离线", look: "整组变淡，电脑名旁写“离线”",
    setup: () => foldLocal(),
    async open(stage) {
      await sidebarSees(stage, "检查移动端构建");
      stage.link(stage.host(), "unreachable");
      await stage.see(stage.t("peer.state.offline"));
      reveal(await stage.find("group", "MacBook"), "end");
    },
  },
  {
    id: "side-host-connecting", title: "其他电脑连接中", look: "电脑名旁写“连接中”",
    setup: ({ link, host }) => {
      foldLocal();
      link(host(), "connecting");
    },
    open: ({ see, t }) => see(t("peer.state.connecting")),
  },
  {
    id: "side-host-menu", title: "电脑分组菜单", look: "另一台电脑的菜单：显示设置、新建对话、移除",
    setup: () => foldLocal(),
    async open({ hover, click, find, t }) {
      const name = t("host.menu", { name: "MacBook" });
      await hover("button", name);
      await click("button", name);
      await find("menu");
    },
  },
  {
    id: "side-placed-outside", title: "离线电脑的置顶对话", look: "置顶区里那一行半透明",
    setup: (stage) => void stage.talk("移动端发布检查", (it) => it.end(), { on: stage.host(), session: pin("global") }),
    async open(stage) {
      await sidebarSees(stage, "移动端发布检查");
      stage.link(stage.host(), "unreachable");
      await stage.sleep(300);
      await sidebarSees(stage, "移动端发布检查");
    },
  },
  {
    id: "side-project-menu", title: "项目菜单", look: "编辑、分组、移除项目",
    async open({ hover, click, find, t }) {
      const name = t("project.menu", { name: "tenon" });
      await hover("button", name);
      await click("button", name);
      await find("menu");
    },
  },
  {
    id: "side-scratch-folder", title: "无项目分组", look: "临时对话归在“无项目”下，没有项目菜单",
    async open({ find, t }) {
      reveal(await find("button", new RegExp("^" + t("sessions.noProject")), { nth: 0 }));
    },
  },
  {
    id: "side-add-project-fail", title: "添加项目失败", look: "右上提示项目没添加上", mode: "fresh",
    main: [{ call: "dialogPickDirectory", result: "/Users/demo/Developer/blog" }],
    setup: ({ on }) => on("AddProject", { fail: "InvalidArguments", message: "这个文件夹没有读取权限" }),
    async open({ click, see, t }) {
      await click("button", t("project.add"), { nth: 0 });
      await see(t("project.addFailed"));
    },
  },
  {
    id: "side-update-failed", title: "整理操作失败", look: "改名后右上提示没改成，名字不变",
    setup: ({ on }) => on("UpdateSession", { fail: "Internal", message: "写入对话记录时出错" }),
    async open({ rightClick, click, fill, press, see, t }) {
      await rightClick("button", /^Domo：官网改版/, { nth: 0 });
      await click("menuitem", t("task.rename"));
      await fill(t("task.name"), "官网改版 2.0");
      press("Enter");
      await see(t("task.updateFailed"));
    },
  },
  {
    id: "side-archive-toast", title: "归档成功可撤销", look: "右上提示已归档，带撤销",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open({ hover, click, see, t }) {
      const name = t("task.archiveOne", { name: "调整首页布局" });
      await hover("button", name);
      await click("button", name);
      await see(t("task.archived"));
    },
  },
  {
    id: "side-archive-busy", title: "进行中无法归档", look: "右上提示对话正在忙",
    setup: (stage) => void running(stage, "生成更新说明"),
    async open({ hover, click, see, t }) {
      const name = t("task.archiveOne", { name: "生成更新说明" });
      await hover("button", name);
      await click("button", name);
      await see(t("task.archiveBusy"));
    },
  },
  {
    id: "side-archive-confirm", title: "归档前要停后台命令", look: "确认弹窗说明后台命令会被停掉",
    setup: ({ talk }) => talk("启动预览服务", (it) => {
      it.say("预览服务已经在后台启动。");
      it.end();
    }, { session: { background: true } }),
    async open({ click, hover, see, t }) {
      const name = t("task.archiveOne", { name: "启动预览服务" });
      await hover("button", name);
      await click("button", name);
      await see(t("task.stopTitle"));
    },
  },
  {
    id: "side-archive-confirm-child", title: "归档前停子对话命令", look: "确认弹窗写明是哪个子对话在后台运行",
    setup(stage) {
      const parent = done(stage, "搭一套本地联调环境");
      stage.local.createSession("p-tenon", "rt-claude", { title: "子任务：启动模拟服务", kind: "subagent", readOnly: true, canDelegate: false, parentSessionId: parent, parentItemId: "serve", background: true, updatedAt: Date.now() });
    },
    async open({ click, hover, see, t }) {
      const name = t("task.archiveOne", { name: "搭一套本地联调环境" });
      await hover("button", name);
      await click("button", name);
      await see(t("task.stopTitle"));
    },
  },
  {
    id: "side-workspace-toast", title: "归档后工作区提示", look: "右上几条提示，说明独立工作区为什么保留，附路径",
    setup(stage) {
      const { local, on } = stage;
      const id = done(stage, "登录页改用验证码");
      const notices = (["changes", "unbranched", "shared", "unavailable", "missing"] as const)
        .map((reason) => ({ reason, path: `/Users/demo/Developer/tenon-${reason}` }));
      on("UpdateSession", () => ({ ...local.sessions.get(id)!.session, archived: true, workspaceNotices: notices }), { sessionId: id });
    },
    async open({ hover, click, see, t }) {
      const name = t("task.archiveOne", { name: "登录页改用验证码" });
      await hover("button", name);
      await click("button", name);
      await see(t("task.workspace.changes"));
    },
  },
  {
    id: "side-group-section", title: "对话组", look: "组标题下面是成员对话，有的组跨两台电脑",
    async open({ find }) {
      reveal(await find("region", "发布材料"), "start");
    },
  },
  {
    id: "side-group-away", title: "组成员电脑离线", look: "跨电脑的组里离线成员变淡或缺席",
    async open({ find, link, host, see, t }) {
      reveal(await find("region", "发布材料"), "start");
      link(host(), "unreachable");
      await see(t("peer.state.offline"));
      reveal(await find("region", "发布材料"), "start");
    },
  },
  {
    id: "side-group-draft", title: "在组里新建对话", look: "首页写着新对话会加入哪个组",
    async open({ find, hover, click, see, t }) {
      const name = t("group.menu", { name: "1.0 发布说明" });
      reveal(await find("button", name, { nth: 0 }));
      await hover("button", name, { nth: 0 });
      await click("button", name, { nth: 0 });
      await click("menuitem", t("group.newTask"));
      await see("1.0 发布说明");
    },
  },
  {
    id: "side-group-menu", title: "移到组菜单", look: "子菜单里当前组打着勾，下面是新建组和移出",
    async open(stage) {
      await rowMenu(stage, "写新版安装说明");
      await submenu(stage, stage.t("group.chats"));
    },
  },
  {
    id: "side-group-menu-empty", title: "移到组：还没有组", look: "子菜单里写着还没有组，只有新建组", mode: "started",
    async open(stage) {
      await rowMenu(stage, "给文章加上阅读时长");
      await submenu(stage, stage.t("group.chats"));
    },
  },
  {
    id: "side-group-name", title: "新建组弹窗", look: "弹窗里填组名",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      await rowMenu(stage, "调整首页布局");
      await submenu(stage, stage.t("group.chats"));
      await stage.click("menuitem", stage.t("group.create"));
      await stage.see(stage.t("group.createTitle"));
    },
  },
  {
    id: "side-group-confirm", title: "解散组确认", look: "弹窗说明有几个对话会退出哪些组",
    async open({ find, hover, click, see, t }) {
      const name = t("group.menu", { name: "发布材料" });
      reveal(await find("button", name, { nth: 0 }));
      await hover("button", name, { nth: 0 });
      await click("button", name, { nth: 0 });
      await click("menuitem", t("group.dissolve"));
      await see(t("group.dissolve"));
      await find("dialog");
    },
  },
  {
    id: "side-group-toast", title: "加入组成功提示", look: "右上提示已加入组",
    setup: (stage) => void done(stage, "调整首页布局"),
    async open(stage) {
      showActivity(true);
      await rowMenu(stage, "调整首页布局");
      await submenu(stage, stage.t("group.chats"));
      await stage.click("menuitem", stage.t("group.create"));
      await stage.fill(stage.t("group.name"), "首页改版");
      await stage.click("button", stage.t("display.save"));
      await stage.see(stage.t("activity.seeFolders"));
    },
  },
  {
    id: "side-group-toast-failed", title: "分组更新失败", look: "给组改名后右上提示没改成",
    setup: ({ on }) => on("UpdateGroup", { fail: "Internal", message: "保存分组时出错" }),
    async open({ find, hover, click, fill, press, see, t }) {
      const name = t("group.menu", { name: "1.0 发布说明" });
      reveal(await find("button", name, { nth: 0 }));
      await hover("button", name, { nth: 0 });
      await click("button", name, { nth: 0 });
      await click("menuitem", t("task.rename"));
      await fill(t("group.name"), "发布公告");
      press("Enter");
      await click("button", t("display.save")).catch(() => {});
      await see(t("group.updateFailed"));
    },
  },
  {
    id: "side-archived-list", title: "已归档列表", look: "弹窗列出归档对话，可搜索和恢复", mode: "many",
    async open({ click, find, t }) {
      await click("button", t("archived.title"));
      await find("button", /恢复/, { nth: 0 });
    },
  },
  {
    id: "side-archived-empty", title: "没有归档对话", look: "归档弹窗里只有空提示", mode: "started",
    async open({ click, see, t }) {
      await click("button", t("archived.title"));
      await see(t("archived.empty"));
    },
  },
  {
    id: "side-archived-nomatch", title: "归档里搜不到", look: "归档弹窗里写着没有匹配", mode: "many",
    async open({ click, fill, see, t }) {
      await click("button", t("archived.title"));
      await fill(t("archived.search"), "区块链钱包");
      await see(t("palette.empty"));
    },
  },
  {
    id: "side-archived-error", title: "读归档失败", look: "右上提示读不到对话列表",
    setup: ({ on }) => on("ListSessions", { fail: "Internal", message: "读取对话记录时出错" }, { includeArchived: true }, undefined),
    async open({ click, see, t }) {
      await click("button", t("archived.title"));
      await see(t("error.listSessions"));
    },
  },
  {
    id: "side-unknown-computer", title: "不认识的电脑", look: "连接电脑的弹窗里把它叫作“另一台电脑”",
    async open({ find, see, t }) {
      openPeerSession("session-elsewhere", "local", "unknown-peer");
      await find("dialog");
      await see(t("panels.otherComputer"));
    },
  },
];

const editing: DesignState[] = [
  {
    id: "side-edit-project-image-drag", title: "项目图片头像：拖入中", look: "图片正拖在拖放区上方",
    async open(stage) {
      const dialog = await editProject(stage);
      await stage.click("radio", stage.t("project.kind.image"), { in: dialog });
      stage.drag(await stage.find("button", new RegExp(stage.t("project.pickImage"))), [pngFile()]);
    },
  },
  {
    id: "side-edit-locked-old", title: "版本太旧不能改", look: "弹窗顶部说明版本不支持，整个表单变灰",
    setup: ({ host }) => {
      host()["options"].features!.displaySettings = false;
    },
    async open(stage) {
      await editProject(stage, "p-tenon", "MacBook");
      await stage.see(stage.t("display.unsupported"));
    },
  },
  {
    id: "side-long-path", title: "项目长路径截断", look: "路径太长时省略",
    setup: ({ local }) => {
      const at = local.projects.findIndex(({ id }) => id === "p-tenon");
      local.projects[at] = { ...local.projects[at]!, path: "~/Developer/clients/enterprise-onboarding/services/account-provisioning/packages/web-console-frontend" };
    },
    async open(stage) {
      await editProject(stage);
    },
  },
];

const searching: DesignState[] = [
  {
    id: "side-search-recent", title: "打开搜索时", look: "最近的对话、项目和操作，底部是键盘提示",
    async open(stage) {
      await search(stage);
      await stage.see(stage.t("palette.recent"));
    },
  },
  {
    id: "side-search-searching", title: "搜索消息中", look: "搜索弹窗里转圈等结果",
    setup: ({ on }) => on("SearchMessages", { hang: true }),
    async open(stage) {
      await search(stage, "登录超时");
      await stage.see(stage.t("palette.searching"));
    },
  },
  {
    id: "side-search-results", title: "消息命中结果", look: "“消息内容”一组，命中词高亮，标明你或 Agent",
    async open(stage) {
      await search(stage, "测试");
      await stage.see(stage.t("palette.messages"));
      const last = await stage.find("option", new RegExp(stage.t("palette.inside")), { nth: 0 });
      reveal(last);
    },
  },
  {
    id: "side-search-long-hit", title: "命中前文过长", look: "片段前面用省略号，命中词仍看得见",
    setup: (stage) => void stage.talk("复查订单重复提交", (it) => {
      it.say("先说结论：在弱网环境下用户连续点击两次提交按钮时，前端的防抖在请求超时重试之后会失效，接口又缺少幂等校验，于是生成了两笔订单。");
      it.end();
    }),
    async open(stage) {
      await search(stage, "幂等校验");
      await stage.see(stage.t("palette.messages"));
    },
  },
  {
    id: "side-search-nothing", title: "没有找到", look: "居中说明搜了哪些范围都没有",
    async open(stage) {
      await search(stage, "区块链钱包");
      await stage.see(stage.t("palette.nothing"));
    },
  },
  {
    id: "side-search-nothing-titles", title: "只搜了标题没找到", look: "说明只搜过标题，底部提示版本旧",
    setup: ({ local, host }) => {
      local["options"].features!.messageSearch = false;
      host()["options"].features!.messageSearch = false;
    },
    async open(stage) {
      await search(stage, "区块链钱包");
      await stage.see(stage.t("palette.nothingInTitles"));
    },
  },
  {
    id: "side-search-too-long", title: "搜索词过长", look: "底部说明没有搜消息内容",
    async open(stage) {
      await search(stage, "首页加载很慢，帮我看看原因。".repeat(20));
      await stage.see(stage.t("palette.tooLong", { count: 256 }));
    },
  },
  {
    id: "side-search-inside", title: "在某个对话里继续找", look: "顶部写着只搜哪个对话，可回到全部结果",
    setup: (stage) => longTalk(stage, 8),
    open: (stage) => searchInside(stage, "回归清单"),
  },
  {
    id: "side-search-inside-empty", title: "对话内没有找到", look: "说明只搜你和 Agent 说过的话",
    setup: (stage) => longTalk(stage, 8),
    async open(stage) {
      await searchInside(stage, "回归清单");
      await stage.fill(stage.t("palette.title"), "区块链钱包");
      await stage.see(stage.t("palette.nothingInside"));
    },
  },
  {
    id: "side-search-earlier", title: "加载更早的结果", look: "结果末尾是“继续加载更早的”",
    setup: (stage) => longTalk(stage, 30),
    async open(stage) {
      await searchInside(stage, "回归清单");
      reveal(await stage.find("option", stage.t("palette.earlier")), "end");
    },
  },
  {
    id: "side-search-full", title: "达到最多条数", look: "底部说明每台电脑最多 100 条",
    setup: (stage) => longTalk(stage, 120),
    async open(stage) {
      await searchInside(stage, "回归清单");
      for (let i = 0; i < 4; i++) await stage.click("option", stage.t("palette.earlier"));
      await stage.see(stage.t("palette.fullInside", { count: 100 }));
    },
  },
  {
    id: "side-search-outdated", title: "部分电脑版本太旧", look: "底部提示哪台电脑没搜消息内容", mode: "many",
    async open(stage) {
      await search(stage, "登录");
      await stage.see("studio");
    },
  },
  {
    id: "side-search-missing", title: "部分电脑没连上", look: "底部提示只列出之前读到的对话",
    async open(stage) {
      await stage.until(() => Object.values(useApp.getState().sessions).some(({ session }) => session?.title === "检查移动端构建"), "MacBook 对话");
      stage.link(stage.host(), "unreachable");
      await search(stage, "移动端");
      await stage.see("MacBook");
    },
  },
  {
    id: "side-search-failed", title: "某台电脑搜索出错", look: "底部提示那台电脑搜索出错",
    setup: ({ on, host }) => on("SearchMessages", { fail: "Internal", message: "读取对话记录时出错" }, {}, host()),
    async open(stage) {
      await search(stage, "测试");
      await stage.see(/MacBook.*(出错|失败)/);
    },
  },
];

const histories: DesignState[] = [
  { id: "side-history", title: "浏览历史列表", look: "去过的对话、插件页、设置和新对话，当前页标“当前”", open: history },
  {
    id: "side-history-empty", title: "历史里没有匹配", look: "弹窗里写着没有匹配",
    async open(stage) {
      await history(stage);
      await stage.fill(stage.t("history.search"), "区块链钱包");
      await stage.see(stage.t("palette.empty"));
    },
  },
  {
    id: "side-history-missing", title: "历史里页面已失效", look: "移除插件后，那条记录只能写“面板已不可用”",
    async open({ chat, page, find, local, sleep, see, t }) {
      await chat("核对开发流程");
      await sleep(100);
      page("plugin:local/usage/usage");
      await sleep(300);
      await chat("运行测试");
      local.setPlugin("usage");
      await sleep(300);
      useShell.setState({ history: true });
      await find("dialog");
      await see(t("panels.missing"));
    },
  },
];

const avatars: DesignState[] = [
  {
    id: "side-project-avatar", title: "项目头像各种样子", look: "活动视图里依次是缩写、文字、图标、表情、图片、图片没读到、无项目的头像",
    setup({ local }) {
      local["avatars"].set(PHOTO_ID, { type: "AvatarData", id: PHOTO_ID, mimeType: "image/jpeg", data: photo.slice(photo.indexOf(",") + 1) });
      local["avatars"].set("p-av-photo", local["avatars"].get(PHOTO_ID)!);
      const rows: [id: string, title: string, extra: object][] = [
        ["p-av-initials", "缩写头像", {}],
        ["p-av-text", "文字头像", { avatar: { type: "text", text: "发布" } }],
        ["p-av-icon", "图标头像", { icon: { type: "builtin", name: "flask" } }],
        ["p-av-emoji", "表情头像", { icon: { type: "emoji", emoji: "🚀" } }],
        ["p-av-photo", "图片头像", { avatar: { type: "image", id: PHOTO_ID } }],
        ["p-av-lost", "图片没读到", { avatar: { type: "image", id: "f".repeat(64) }, color: "violet" }],
        ["p-scratch-demo", "无项目的对话", {}],
      ];
      // 置顶后排在活动视图最上面，先写的在上。
      const now = Date.now();
      rows.forEach(([id, title, extra], index) => {
        if (id !== "p-scratch-demo") local.projects.push({ type: "Project", id, deviceId: "dev-local", name: title, path: `~/Developer/${id}`, ...extra });
        const session = local.createSession(id, "rt-claude", { title, updatedAt: now, pinned: true, pin: { scope: "global", at: now - index * 1000 } });
        local.startRun(session.id);
        local.endTurn(session.id, local.startTurn(session.id, title, undefined, false).turn.id, "completed");
      });
    },
    async open({ find, t }) {
      showActivity(true);
      reveal(await find("region", t("sidebar.pinned")), "start");
    },
  },
  {
    id: "side-domo-photo-broken", title: "Domo 照片加载失败", look: "“跟进导出功能”的照片坏了，换成默认形象",
    setup: ({ local }) => {
      const found = [...local.sessions.values()].find(({ session }) => session.title === "Domo：跟进导出功能")!;
      local["avatars"].set(found.session.id, { ...local["avatars"].get(found.session.id)!, data: "AAAA" });
    },
    open: (stage) => sidebarSees(stage, "Domo：跟进导出功能"),
  },
];

const native: DesignState[] = [
  {
    id: "panel-native-list", title: "原生列表内容", look: "分组列表：状态点、按钮、位置和时间",
    setup: (stage) => demoPlugin(stage, LIST),
    async open(stage) {
      await openDemo(stage);
      await stage.see("上传到下载站");
    },
  },
  {
    id: "panel-native-empty", title: "面板还没有内容", look: "面板里只有“还没有内容”",
    setup: (stage) => demoPlugin(stage),
    async open(stage) {
      await openDemo(stage);
      await stage.see(stage.t("panels.empty"));
    },
  },
  {
    id: "panel-native-empty-custom", title: "面板自定义空提示", look: "插件自己写的空提示，空分组另有一句",
    setup: (stage) => demoPlugin(stage, { type: "list", items: [], empty: "还没有发布记录，打好安装包后会出现在这里。", actions: ["refresh"] }),
    async open(stage) {
      await openDemo(stage);
      await stage.see("还没有发布记录");
    },
  },
  {
    id: "panel-native-detail", title: "面板详情内容", look: "说明文字、字段和操作按钮",
    setup: (stage) => demoPlugin(stage, {
      type: "detail", text: "1.1.0 正在灰度发布，目前 5% 用户已更新，没有新增崩溃。",
      fields: [{ label: "版本", value: "1.1.0" }, { label: "灰度比例", value: "5%" }, { label: "发布页", value: "example.com/releases", link: { type: "url", url: "https://example.com/releases" } }],
      actions: ["refresh", "note"],
    }),
    async open(stage) {
      await openDemo(stage);
      await stage.see("灰度比例");
    },
  },
  {
    id: "panel-native-form", title: "面板表单内容", look: "带初始值的表单",
    setup: (stage) => demoPlugin(stage, { type: "form", text: "发布前记一条备注。", actionId: "note", values: { text: "安装包已核对", notify: true, level: "一般" } }),
    async open(stage) {
      await openDemo(stage);
      await stage.see("发布前记一条备注");
    },
  },
  {
    id: "panel-native-loading", title: "面板读取中", look: "面板中间转圈“正在打开…”",
    setup: (stage) => {
      demoPlugin(stage);
      stage.on("GetPluginView", { hang: true }, { pluginId: "release-board" });
    },
    async open(stage) {
      await openDemo(stage);
      await stage.see(stage.t("panels.starting"));
    },
  },
  {
    id: "panel-native-error", title: "面板读取失败", look: "说明没有正常运行，带错误详情和重试",
    setup: (stage) => {
      demoPlugin(stage);
      stage.on("GetPluginView", { fail: "Internal", message: "读取发布记录超时" }, { pluginId: "release-board" });
    },
    async open(stage) {
      await openDemo(stage);
      await stage.see("读取发布记录超时");
    },
  },
];

const panels: DesignState[] = [
  {
    id: "panel-choose", title: "选择要打开的面板", look: "右侧边栏里列出可打开的面板",
    async open({ chat, press, see, t }) {
      await chat("核对开发流程");
      press("Mod+\\");
      await see(t("panels.choose"));
    },
  },
  {
    id: "panel-tabs", title: "多标签与角标", look: "一排标签，长标题截断，有角标",
    setup: (stage) => demoPlugin(stage, { ...LIST, type: "list", badge: "1" } as PluginViewContent),
    async open(stage) {
      await openDemo(stage);
      for (const id of ["files", "git", "terminal", "requests"]) {
        await stage.panel(id);
        await stage.sleep(200);
      }
      openPanel("release-board", "main");
    },
  },
  {
    id: "panel-maximized", title: "面板最大化", look: "面板占满主区，左上是“返回对话”",
    async open(stage) {
      await builtin(stage, "files");
      await stage.click("button", stage.t("panels.maximize"));
      await stage.see(stage.t("panels.back"));
    },
  },
  {
    id: "panel-narrow", title: "窄窗口里的面板", look: "窗口很窄时面板占主区，没有最大化按钮", size: [820, 760],
    open: (stage) => builtin(stage, "files"),
  },
  {
    id: "panel-confirm-close", title: "关闭未完成的面板", look: "确认弹窗说明里面的工作会停止",
    async open(stage) {
      await builtin(stage, "terminal");
      const place = currentPlace();
      const tab = usePanels.getState().places[place.key]!.tabs.at(-1)!;
      await stage.sleep(800);
      updateTab(place.key, tab.id, { confirmClose: true });
      await stage.click("button", /^关闭“?终端/);
      await stage.see(stage.t("panels.confirmDesc"));
    },
  },
  {
    id: "panel-project-bar", title: "Domo 面板选项目", look: "标签下面有一条项目选择，菜单开着",
    async open({ chat, panel, click, find, t }) {
      await chat("Domo：官网改版");
      await panel("files");
      await click("button", new RegExp(t("panels.project", { name: "" }).trim()));
      await find("menu");
    },
  },
  {
    id: "panel-offline-loading", title: "断线时打开面板", look: "面板里转圈，写着正在重新连接",
    setup: ({ on }) => on("OpenPluginPanel", { hang: true }),
    async open(stage) {
      await stage.chat("检查移动端构建");
      await stage.until(() => useApp.getState().hosts[stage.hostId(stage.host())]?.plugins.some(({ manifest }) => manifest.id === "files"), "文件插件");
      stage.link(stage.host(), "unreachable");
      openPanel("files", "files");
      await stage.see(stage.t("panels.offline"));
    },
  },
  {
    id: "panel-old", title: "电脑版本太旧", look: "面板里提示先更新那台电脑",
    setup: ({ local }) => {
      local["options"].features!.pluginPanels = false;
    },
    async open(stage) {
      await stage.chat("核对开发流程");
      await stage.until(() => useApp.getState().hosts.local!.plugins.some(({ manifest }) => manifest.id === "files"), "文件插件");
      openPanel("files", "files");
      await stage.see(stage.t("panels.old"));
    },
  },
  {
    id: "panel-missing", title: "面板已不可用", look: "说明插件已移除或更新，带去插件页按钮",
    setup: (stage) => demoPlugin(stage, LIST),
    async open(stage) {
      await openDemo(stage);
      await stage.see("上传到下载站");
      stage.local.setPlugin("release-board");
      await stage.see(stage.t("panels.missing"));
    },
  },
  {
    id: "panel-disabled", title: "面板插件已停用", look: "说明插件已停用，带去插件页按钮",
    async open(stage) {
      await builtin(stage, "files");
      await setPluginEnabled("local", "files", false);
      await stage.see(stage.t("panels.disabledDesc"));
    },
  },
  {
    id: "panel-disabled-remote", title: "另一台电脑插件停用", look: "提示到那台电脑上启用",
    async open(stage) {
      await builtin(stage, "files", "检查移动端构建");
      const daemon = stage.host();
      daemon.setPlugin("files", { ...daemon.plugin("files"), enabled: false, status: "disabled" });
      await stage.see(/停用/);
    },
  },
  {
    id: "panel-needs", title: "面板缺少前提", look: "一句话说明这个面板要在对话里用",
    setup: (stage) => demoPlugin(stage, LIST, { requires: "session" }),
    async open(stage) {
      newDraft({ hostId: "local", projectId: "p-tenon" });
      await stage.until(() => useApp.getState().hosts.local!.plugins.some(({ manifest }) => manifest.id === "release-board"), "演示插件");
      openPanel("release-board", "main");
      await stage.see(stage.t("panels.needs.session"));
    },
  },
  {
    id: "panel-plugin-starting", title: "插件启动中", look: "面板中间转圈",
    setup: (stage) => demoPlugin(stage, LIST, { status: "starting" }),
    async open(stage) {
      await openDemo(stage);
      await stage.see(stage.t("panels.starting"));
    },
  },
  {
    id: "panel-plugin-failed", title: "插件没有正常运行", look: "错误详情和重试按钮",
    setup: (stage) => demoPlugin(stage, LIST, { status: "failed", error: "插件进程连续退出 3 次（退出码 1）" }),
    async open(stage) {
      await openDemo(stage);
      await stage.see("连续退出 3 次");
    },
  },
  {
    id: "panel-plugin-failed-toast", title: "插件重试失败", look: "点重试后右上提示没启用成",
    setup: (stage) => {
      demoPlugin(stage, LIST, { status: "failed", error: "插件进程连续退出 3 次（退出码 1）" });
      stage.on("SetPluginEnabled", { fail: "PluginUnavailable", message: "插件进程启动超时" });
    },
    async open(stage) {
      await openDemo(stage);
      await stage.click("button", stage.t("common.retry"));
      await stage.see(stage.t("plugin.enableFailed"));
    },
  },
  {
    id: "panel-plugin-failed-remote", title: "另一台电脑插件出错", look: "提示到那台电脑上重试，没有按钮",
    setup: (stage) => demoPlugin(stage, LIST, { status: "failed", error: "插件进程连续退出 3 次（退出码 1）", on: stage.host() }),
    async open(stage) {
      await openDemo(stage, "检查移动端构建", "MacBook");
      await stage.see("连续退出 3 次");
    },
  },
  {
    id: "panel-ended", title: "面板已停止", look: "写着停止原因，带重新打开按钮",
    async open(stage) {
      await builtin(stage, "files");
      await stage.inPanel.see("README");
      stopPanels(stage.local, "files", "面板进程意外退出");
      await stage.see(stage.t("panels.ended"));
    },
  },
  {
    id: "panel-none", title: "没有可用面板", look: "说明面板来自插件，带去插件页按钮",
    async open({ chat, local, press, until, see, t }) {
      await chat("核对开发流程");
      await until(() => local.plugins.has("files"), "插件");
      for (const plugin of [...local.plugins.values()]) local.setPlugin(plugin.manifest.id, { ...plugin, enabled: false, status: "disabled" });
      press("Mod+\\");
      await see(t("panels.noneDesc"));
    },
  },
  {
    id: "panel-none-here", title: "面板需要项目或对话", look: "新对话没选项目时，说明要先选项目或打开对话",
    async open({ press, sleep, see, t }) {
      newDraft({ hostId: "local", projectId: null });
      await sleep(300);
      press("Mod+\\");
      await see(t("panels.noneHere"));
    },
  },
];

export default [
  { title: "侧栏", states: sidebar },
  { title: "项目与电脑显示设置", states: editing },
  { title: "搜索弹窗", states: searching },
  { title: "历史弹窗", states: histories },
  { title: "头像", states: avatars },
  { title: "插件原生面板", states: native },
  { title: "右侧边栏", states: panels },
] satisfies StateGroup[];
