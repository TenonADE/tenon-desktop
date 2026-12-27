// 对话设置弹窗、换 Agent、Domo 设置和头像、新建 Domo、插件页。
import type { PluginAction, PluginInfo, Session } from "@tenonade/protocol";
import { localized, t } from "../../i18n";
import type { MockDaemon } from "../../lib/mock/mock-daemon";
import { openSuperAgentSettings } from "../../state/actions";
import { pickPageHost, useShell } from "../../state/shell";
import { titleOf, useApp } from "../../state/store";
import { drawPicture } from "../pictures";
import type { Stage } from "./kit/stage";
import type { DesignState, StateGroup } from "./kit/types";

const reveal = (node: Element, block: ScrollLogicalPosition = "center") => node.scrollIntoView({ block });
/** 超过角色说明上限的一段话。 */
const LONG = "只跟进导出功能，每次改动都先写进任务账本，再派给合适的 Agent。\n".repeat(300);
const ROLE = "只负责发布准备：盯住安装包和更新说明，范围外的事先问我。";

// —— 对话设置弹窗 ——

/** 造一个回复完的对话，打开它的设置。 */
async function dialog({ talk, chat, click, find }: Stage, title: string, session?: Partial<Session>): Promise<HTMLElement> {
  await chat(talk(title, (it) => { it.say("好了，改动在工作区里，测试也跑过了。"); it.end(); }, { session }));
  await click("button", t("session.title"));
  return find("dialog", t("session.title"));
}
/** 进行中的对话的设置。 */
async function busyDialog({ talk, chat, click, find }: Stage): Promise<void> {
  await chat(talk("整理导出模块", (it) => void it.say("我先看一下现有的实现，再动手改。")));
  await click("button", t("session.title"));
  await find("dialog", t("session.title"));
}

// —— Domo ——

const DOMO = "Domo：准备 1.0 发布";

const sessionId = ({ until }: Stage, key: string) => until(
  () => Object.values(useApp.getState().sessions).find(({ id, session }) => id === key || (session && titleOf(session) === key))?.id,
  `对话“${key}”`,
);

/** 打开一个 Domo 的设置页。 */
async function domo(s: Stage, key = DOMO): Promise<void> {
  await s.chat(key);
  openSuperAgentSettings(await sessionId(s, key));
  await s.find("textbox", t("agent.name"));
}

const roleBox = ({ find }: Stage) => find("textbox", t("agent.role"));
/** 滚到角色说明。 */
const showRole = async (s: Stage) => reveal((await roleBox(s)).closest("section")!);
async function writeRole(s: Stage, text: string): Promise<void> {
  await s.fill(t("agent.role"), text);
  await showRole(s);
}

/** 打开“换 Agent”的下拉。 */
async function handoffMenu(s: Stage): Promise<void> {
  reveal(await s.find("button", t("session.handoffPick")));
  await s.click("button", t("session.handoffPick"));
  await s.find("menu");
}
/** 换到本机的 Codex。 */
async function handoffToCodex(s: Stage): Promise<void> {
  await domo(s);
  await handoffMenu(s);
  await s.click("menuitemradio", /codex\/personal/, { nth: 0 });
}

// —— 头像 ——

async function avatar(s: Stage, key?: string): Promise<HTMLElement> {
  await domo(s, key);
  await s.click("button", t("avatar.change"));
  return s.find("dialog", t("avatar.title"));
}
async function dropAvatar(s: Stage, file: File): Promise<void> {
  s.drag(await avatar(s), [file], true);
}

// —— 新建 Domo ——

async function newAgent({ find }: Stage): Promise<HTMLElement> {
  useShell.setState({ newAgent: "local" });
  return find("dialog", t("app.newSuperAgent"));
}
/** 展开角色说明。 */
const expandRole = ({ click }: Stage) => click("button", new RegExp("^" + t("agent.role")));
/** 填好名称后创建。 */
async function create(s: Stage): Promise<void> {
  await s.fill(t("agent.name"), "Domo：整理周报");
  await s.click("button", t("agent.create"));
}
/** 打开弹窗里的“模型”二级页。 */
async function pickingPage(s: Stage): Promise<void> {
  const root = await newAgent(s);
  (await s.until(() => root.querySelector<HTMLElement>(`[aria-description="${t("agent.model")}"]`), "模型按钮")).click();
  await s.find("menu", t("assistant.list"));
}

// —— 插件页 ——

async function plugins({ page, find }: Stage): Promise<void> {
  page("plugins");
  await find("list", t("plugin.installedList"));
}
/** 打开一个插件的详情。 */
async function detail(s: Stage, pluginId: string, daemon: MockDaemon = s.local): Promise<void> {
  const name = localized((await s.until(() => daemon.plugins.get(pluginId), `插件 ${pluginId}`)).manifest.name);
  s.page("plugins");
  if (daemon !== s.local) pickPageHost("plugins", s.hostId(daemon));
  await s.click("button", t("pages.detailOf", { name }));
  await s.find("heading", name);
}
/** 点一张插件卡片上的开关。 */
async function toggle(s: Stage, name: string): Promise<void> {
  await plugins(s);
  await s.click("checkbox", t("plugin.enable"), { in: await s.find("listitem", t("plugin.itemLabel", { name })) });
}
/** 从目录安装，停在安装前的预览。 */
async function preview(s: Stage): Promise<void> {
  await plugins(s);
  await s.click("button", t("plugin.installFromDir"));
  await s.find("dialog", t("plugin.installTitle", { name: "Probe" }));
}
/** 装一个本来没有的插件。 */
function addPlugin(daemon: MockDaemon, id: string, name: string, contributes: PluginInfo["manifest"]["contributes"]): void {
  daemon.setPlugin(id, {
    type: "PluginInfo", enabled: true, status: "running",
    manifest: { id, name, version: "0.2.0", api: 1, entry: "dist/main.mjs", contributes },
  });
}
const ACTIONS: PluginAction[] = [
  { id: "pack", title: "打包安装包", fields: [
    { id: "project", title: "项目", type: "selector", source: "project" },
    { id: "channel", title: "渠道", type: "enum", options: ["内测", "正式"] },
    { id: "sign", title: "签名", type: "boolean" },
  ] },
  { id: "notes", title: "生成更新说明", fields: [{ id: "version", title: "版本", type: "text" }] },
  { id: "publish", title: "发布这一版", confirm: "发布后所有用户都会收到更新提示，确定现在发布吗？", fields: [] },
];
const releasePlugin = ({ local }: Stage) => addPlugin(local, "release", "Release", { actions: ACTIONS });

/** MacBook 上的 Domo 插件默认停用，打开后页面顶部才没有多余的提示。 */
function enableOnMac({ host }: Stage): void {
  const mac = host();
  mac.setPlugin("super-agent", { ...mac.plugin("super-agent"), enabled: true, status: "running" });
}
/** 打开 MacBook 上“Domo：移动端”的设置。 */
const oldDomo = (s: Stage) => domo(s, "Domo：移动端");

const roleFailed = (id: string, title: string, look: string, saved?: string): DesignState => ({
  id, title, look,
  setup({ local, on }) {
    on("SetSuperAgentSettings", { fail: "Internal", message: "磁盘空间不足，没能保存" });
    if (!saved) return;
    const { session } = [...local.sessions.values()].find((item) => item.session.title === DOMO)!;
    local.update(session.id, { ...session, superAgentSettings: { ...session.superAgentSettings, roleInstructions: saved } });
  },
  async open(s) {
    await domo(s);
    await writeRole(s, "发布前先跑一遍完整测试，有失败就停下来告诉我。");
    await s.click("button", t("display.save"));
    await s.see(t(saved ? "agent.roleActual" : "agent.roleActualEmpty"));
    reveal((await s.find("textbox", t("agent.role"))).closest("section")!);
  },
});

export default [
  {
    title: "新建 Domo",
    states: [
      {
        id: "settings-newagent-form", title: "新建 Domo 表单", look: "弹窗里有头像、名称、项目、电脑、模型和权限，没写名称时不能创建",
        async open(s) { await newAgent(s); },
      },
      {
        id: "settings-newagent-form-role", title: "展开角色说明", look: "表单最下面展开了角色说明输入框",
        async open(s) {
          await newAgent(s);
          await expandRole(s);
          reveal(await s.find("textbox", t("agent.role")));
        },
      },
      {
        id: "settings-newagent-picking", title: "弹窗里选 Agent 和模型", look: "弹窗换成“模型”页，左上返回箭头，Agent 和模型两列",
        open: pickingPage,
      },
      {
        id: "settings-newagent-picking-enable", title: "选远程 Agent 要先开启", look: "“模型”页里选了另一台电脑上的 Agent，出现开启确认",
        async open(s) {
          await pickingPage(s);
          await s.click("menuitemradio", /MacBook · grok/);
          await s.find("button", t("remote.enable"));
        },
      },
      {
        id: "settings-newagent-no-projects", title: "没有项目可负责", look: "项目下拉里写着这台电脑上还没有项目", mode: "fresh",
        async open(s) {
          const root = await newAgent(s);
          await s.click("button", t("common.unselected"), { in: root, nth: 0 });
          await s.see(t("agent.noProjects"));
        },
      },
      {
        id: "input-agent-computer-disabled", title: "哪些电脑不能选", look: "电脑菜单里不可用的灰掉，右侧写离线、需要更新或没有插件", mode: "many",
        setup({ host, link }) {
          link(host("studio"), "unreachable");
          const server = host("build-server");
          server.setPlugin("super-agent");
          server["options"].features!.topics = true;
        },
        async open(s) {
          await newAgent(s);
          await s.click("button", t("input.computer", { name: "本机" }));
          await s.see(t("composer.noAgent"));
        },
      },
      {
        id: "settings-newagent-runtime-hint", title: "所选 Agent 不可用", look: "模型一行下面提示 Agent 还没登录",
        switches: { loggedOut: true },
        async open(s) { await newAgent(s); },
      },
      {
        id: "settings-newagent-role-over", title: "角色说明超长", look: "输入框下红字写超出多少字，创建按钮灰掉",
        async open(s) {
          await newAgent(s);
          await s.fill(t("agent.name"), "Domo：跟进导出功能");
          await expandRole(s);
          await s.fill(t("agent.role"), LONG);
          reveal(await s.find("button", t("agent.create")), "end");
        },
      },
      {
        id: "settings-newagent-creating", title: "正在创建", look: "创建按钮转圈，整个表单不能点",
        setup: ({ on }) => on("CreateSession", { hang: true }),
        async open(s) {
          await newAgent(s);
          await create(s);
        },
      },
      {
        id: "settings-newagent-failed", title: "创建失败", look: "弹窗里红字写没能创建和原因",
        setup: ({ on }) => on("CreateSession", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
        async open(s) {
          await newAgent(s);
          await create(s);
          reveal(await s.until(() => document.querySelector('[role="dialog"] [role="alert"]'), "创建失败"));
        },
      },
      {
        id: "settings-avatar-create-failed", title: "建好了但设置没存上", look: "已进入新 Domo，右下角提示头像和角色说明没存上",
        setup: ({ on }) => on("SetSuperAgentSettings", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
        async open(s) {
          await newAgent(s);
          await expandRole(s);
          await s.fill(t("agent.role"), ROLE);
          await create(s);
          await s.see(t("agent.createPartial"));
        },
      },
    ],
  },
  {
    title: "Domo 设置页",
    states: [
      {
        id: "settings-role-empty", title: "还没写角色说明", look: "输入框里是示例灰字，下面计数为 0",
        async open(s) {
          await domo(s);
          await showRole(s);
        },
      },
      {
        id: "settings-role-timing", title: "角色说明何时生效", look: "灰底框说明生效时机，旁边有“立即整理”",
        async open(s) {
          await domo(s);
          await s.find("button", t("agent.refreshNow"));
          reveal(await s.find("button", t("agent.refreshNow")));
        },
      },
      {
        id: "settings-role-unsaved", title: "角色说明未保存", look: "提示有修改还没保存，出现放弃修改和保存",
        async open(s) {
          await domo(s);
          await writeRole(s, ROLE);
          await s.see(t("agent.roleUnsaved"));
        },
      },
      {
        id: "settings-role-saved", title: "角色说明已保存", look: "计数旁显示“已保存”",
        async open(s) {
          await domo(s);
          await writeRole(s, ROLE);
          await s.click("button", t("display.save"));
          await s.see(t("agent.roleSaved"));
        },
      },
      {
        id: "settings-role-over", title: "角色说明超长", look: "计数变红写超出多少字，保存灰掉",
        async open(s) {
          await domo(s);
          await writeRole(s, LONG);
          reveal(await s.find("button", t("display.save")), "end");
        },
      },
      {
        id: "settings-role-offline", title: "改了但连接断开", look: "提示连上电脑后才能保存，保存灰掉",
        async open(s) {
          await domo(s);
          await writeRole(s, ROLE);
          s.link(s.local, "connecting");
          await s.see(t("agent.roleOffline"));
          await showRole(s);
        },
      },
      roleFailed("settings-role-save-failed", "保存失败（原来空白）", "红字写原因，说明电脑上仍是空白"),
      roleFailed("settings-role-save-failed-kept", "保存失败（原来有内容）", "红字写原因，下面展示电脑上仍保存的内容", "发布前只整理更新说明，不改代码。"),
      {
        id: "settings-role-left-toast", title: "没保存就离开", look: "右下角提示角色说明还没保存，可以点回去",
        async open(s) {
          await domo(s);
          await writeRole(s, ROLE);
          await s.click("button", t("pages.back"));
          await s.see(t("agent.roleLeft"));
        },
      },
      {
        id: "settings-domo-projects", title: "负责的项目", look: "本机和其他电脑的项目开关，离线和已移除的带说明",
        setup: ({ on }) => on("ListRemoteProjects", { result: { type: "RemoteProjects", computers: [
          { peerId: "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc", name: "MacBook", state: "online", projects: [
            { id: "p-tenon", name: "mobile" }, { id: "p-landing", name: "landing", unavailable: "removed" },
          ] },
          { peerId: "S".repeat(42) + "A", name: "studio", state: "offline", projects: [{ id: "p-render", name: "render", unavailable: "offline" }] },
        ] } }),
        async open(s) {
          await domo(s);
          reveal(await s.find("checkbox", "render"));
        },
      },
      {
        id: "settings-domo-approval", title: "子任务审批", look: "权限分组里下拉选着“跟随全局（现在开启）”",
        async open(s) {
          await domo(s);
          await s.see(t("agent.followOn"));
          reveal(document.querySelector(`select[aria-label="${t("agent.approval")}"]`)!);
        },
      },
      {
        id: "settings-domo-approval-failed", title: "改子任务审批失败", look: "右下角提示没改成",
        setup: ({ on }) => on("SetSuperAgentSettings", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
        async open(s) {
          await domo(s);
          const select = await s.until(() => document.querySelector<HTMLSelectElement>(`select[aria-label="${t("agent.approval")}"]`), "审批下拉");
          reveal(select);
          select.value = "off";
          select.dispatchEvent(new Event("change", { bubbles: true }));
          await s.see(t("agent.approvalFailed"));
        },
      },
      {
        id: "settings-domo-tidy-link", title: "整理设置入口", look: "页面最下面说明这项设置共用，带“去设置”按钮",
        async open(s) {
          await domo(s);
          reveal(await s.find("button", t("agent.tidyOpen")), "end");
        },
      },
      {
        id: "settings-domo-name-empty", title: "Domo 未命名", look: "顶栏和名称框显示“未命名”",
        async open(s) {
          const { id } = s.local.createAgent("rt-claude", ["p-tenon"]);
          await s.until(() => useApp.getState().sessions[id]?.session, "新 Domo");
          await domo(s, id);
        },
      },
      {
        id: "settings-domo-inactive", title: "Domo 插件未启用", look: "页面顶部黄条说明设置保留，启用后生效",
        setup: ({ local }) => void local.setPlugin("super-agent", { ...local.plugin("super-agent"), enabled: false, status: "disabled" }),
        async open(s) {
          await domo(s);
          await s.see(t("agent.inactive"));
        },
      },
      {
        id: "settings-domo-outdated", title: "那台电脑版本旧", look: "名称下写不能换头像，角色说明处写版本较旧、输入灰掉",
        setup: enableOnMac,
        async open(s) {
          await oldDomo(s);
          await s.see(t("agent.outdated"));
        },
      },
      {
        id: "settings-domo-offline", title: "电脑离线", look: "名称下写离线原因，名称、模型、权限整体灰掉",
        setup(s) {
          enableOnMac(s);
          Object.assign(s.host()["options"].features!, { superAgentSettings: true, topics: true });
        },
        async open(s) {
          await oldDomo(s);
          s.link(s.host(), "unreachable");
          await s.see(t("avatar.offline"));
        },
      },
    ],
  },
  {
    title: "换 Agent",
    states: [
      {
        id: "settings-handoff-pick", title: "选择换到哪个 Agent", look: "当前位置下面展开 Agent 下拉，含其他电脑一组",
        async open(s) {
          await domo(s);
          await handoffMenu(s);
          await s.see(t("composer.remoteGroup"));
        },
      },
      {
        id: "settings-handoff-pick-enable", title: "换到远程 Agent 要先开启", look: "下拉下面出现开启远程执行的确认框",
        async open(s) {
          await domo(s);
          await handoffMenu(s);
          await s.click("menuitemradio", /MacBook · grok/);
          reveal(await s.find("button", t("remote.enable")));
        },
      },
      {
        id: "settings-handoff-running", title: "正在换 Agent", look: "下拉按钮文字变成“正在换 Agent…”",
        setup: ({ on }) => on("Handoff", { hang: true }),
        async open(s) {
          await handoffToCodex(s);
          reveal(await s.find("button", t("session.handoffRunning")));
        },
      },
      {
        id: "settings-handoff-failed", title: "换 Agent 失败", look: "右下角提示没换成和原因",
        setup: ({ on }) => on("Handoff", { fail: "RuntimeFailed", message: "Agent 没有响应" }),
        async open(s) {
          await handoffToCodex(s);
          await s.see(t("error.handoff"));
        },
      },
      {
        id: "settings-handoff-blocked", title: "现在不能换 Agent", look: "换 Agent 处写这一轮结束后才能换，没有下拉",
        async open(s) {
          await domo(s, "Domo：核对安装包");
          await s.see(t("session.handoffBusy"));
          reveal(await s.until(() => [...document.querySelectorAll("p")].find((p) => p.textContent === t("session.handoffBusy")), "原因"));
        },
      },
    ],
  },
  {
    title: "Domo 头像弹窗",
    states: [
      {
        id: "settings-avatar-choose", title: "选择内置头像", look: "预览、几何和木头两页、底色圆点，没改时不能保存",
        async open(s) { await avatar(s); },
      },
      {
        id: "settings-avatar-uploaded", title: "当前是上传的图片", look: "名称写“上传的图片”，底色一栏变淡",
        async open(s) { await avatar(s, "Domo：跟进导出功能"); },
      },
      {
        id: "settings-avatar-crop", title: "裁剪上传图片", look: "裁剪画布、缩放滑杆、返回和使用按钮",
        async open(s) {
          await dropAvatar(s, new File([drawPicture("website")], "website.png", { type: "image/png" }));
          await s.find("img", t("avatar.crop"));
        },
      },
      {
        id: "settings-avatar-bad-file", title: "传的不是图片", look: "上传按钮下红字提示换一张图片",
        async open(s) {
          await dropAvatar(s, new File(["说明文字"], "notes.txt", { type: "text/plain" }));
          await s.see(t("avatar.notImage"));
        },
      },
      {
        id: "settings-avatar-locked-open", title: "打开后断线", look: "弹窗顶部黄条，里面全部灰掉",
        async open(s) {
          await avatar(s);
          s.link(s.local, "connecting");
          await s.find("button", t("display.save"));
          await s.until(() => document.querySelector('[role="dialog"] [role="status"]'), "黄条");
        },
      },
      {
        id: "settings-avatar-save-failed", title: "换头像失败", look: "右下角提示没能换，头像还是原来的",
        setup: ({ on }) => on("SetSuperAgentSettings", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
        async open(s) {
          const root = await avatar(s);
          await s.click("button", t("avatar.backgroundDefault"), { in: root });
          await s.click("button", t("display.save"), { in: root });
          await s.see(t("avatar.saveFailed"));
        },
      },
    ],
  },
  {
    title: "对话设置弹窗",
    states: [
      {
        id: "settings-injections-list", title: "对话设置与附加内容", look: "开关下面写约多少 tokens 和每项来源",
        async open(s) {
          const root = await dialog(s, "整理发布说明");
          await s.until(() => root.querySelector("li"), "附加内容明细");
        },
      },
      {
        id: "settings-unattended-intro", title: "首次开启自动放行", look: "再弹一层确认，列出五条说明",
        setup: () => localStorage.removeItem("tenon:unattended-intro-seen"),
        async open(s) {
          const root = await dialog(s, "跑一遍回归测试");
          await s.click("checkbox", t("session.unattended"), { in: root });
          await s.find("button", t("session.introConfirm"));
        },
      },
      {
        id: "settings-unattended-on", title: "自动放行已开启", look: "第一个开关是开着的",
        async open(s) { await dialog(s, "跑一遍回归测试", { unattended: true }); },
      },
      {
        id: "settings-session-no-delegate", title: "不能继续交办", look: "写着不可以，交办工具开关灰掉",
        async open(s) { await dialog(s, "受托：核对 README 测试命令", { canDelegate: false }); },
      },
      {
        id: "settings-session-readonly", title: "只读子对话", look: "自动放行写跟随所属对话且灰掉，插件不能改",
        async open(s) {
          await s.chat("子 agent：检查测试命令");
          await s.click("button", t("session.title"));
          await s.find("dialog", t("session.title"));
        },
      },
      {
        id: "settings-session-global-off", title: "交办总开关已关闭", look: "交办工具下面写全局总开关已关闭",
        setup: ({ local }) => { local.globalDelegationTools = false; },
        async open(s) {
          await dialog(s, "整理发布说明");
          await s.see(t("session.toolsGlobalOff"));
        },
      },
      {
        id: "settings-session-plugins-blocked", title: "运行中不能改插件", look: "插件区写这一轮结束后才能改，开关灰掉",
        async open(s) {
          await busyDialog(s);
          await s.see(t("binding.busy"));
        },
      },
      {
        id: "settings-session-plugins-states", title: "插件的几种特殊情况", look: "有对所有对话生效的、已停用的和本机没装的插件",
        setup({ local }) {
          local.setPlugin("memory", { ...local.plugin("memory"), enabled: true, status: "running", autoBind: true });
          local.setPlugin("checks", { ...local.plugin("checks"), enabled: false, status: "disabled", error: undefined });
        },
        async open(s) {
          await dialog(s, "整理发布说明", { plugins: [{ pluginId: "checks" }, { pluginId: "screenshots" }] });
          await s.see(t("session.pluginMissing"));
        },
      },
      {
        id: "settings-session-plugins-none", title: "没有可开的插件", look: "插件区写还没有安装插件",
        setup: ({ on }) => on("ListPlugins", { result: { type: "PluginList", plugins: [] } }),
        async open(s) {
          await dialog(s, "整理发布说明");
          await s.see(t("session.noPlugins"));
        },
      },
      {
        id: "settings-injections-loading", title: "正在读取附加内容", look: "弹窗底部一行“正在读取附加内容…”",
        setup: ({ on }) => on("GetSessionInjections", { hang: true }),
        async open(s) {
          await dialog(s, "整理发布说明");
          await s.see(t("session.injectionsLoading"));
        },
      },
      {
        id: "settings-injections-failed", title: "读取附加内容失败", look: "右下角提示读取失败，弹窗里一直是读取中",
        setup: ({ on }) => on("GetSessionInjections", { fail: "Internal", message: "读取插件清单时出错" }),
        async open(s) {
          await dialog(s, "整理发布说明");
          await s.see(t("session.injectionsFailed"));
        },
      },
      {
        id: "settings-session-change-failed", title: "开关没改成", look: "右下角提示修改失败，开关保持原样",
        setup: ({ on }) => on("SetDelegationTools", { fail: "SessionBusy", message: "会话正在运行，等这一轮结束再改" }),
        async open(s) {
          const root = await dialog(s, "整理发布说明");
          await s.click("checkbox", t("session.toolsLabel"), { in: root });
          await s.see(t("session.toolsFailed"));
        },
      },
    ],
  },
  {
    title: "插件页",
    states: [
      { id: "settings-plugin-list", title: "已安装的插件", look: "两列卡片，有内置标签、状态和启用开关", open: plugins },
      {
        id: "input-plugin-status", title: "插件的运行状态", look: "卡片上分别是运行中、启动中、使用时启动、停用和失败",
        async open(s) {
          await plugins(s);
          for (const [id, status] of [["files", "starting"], ["git", "idle"]] as const) s.local.setPlugin(id, { ...s.local.plugin(id), status });
          await s.see(t("pluginStatus.starting"));
          await s.see(t("pluginStatus.idle"));
        },
      },
      {
        id: "settings-plugin-none", title: "还没有安装插件", look: "页面里只有一句空提示",
        setup: ({ on }) => on("ListPlugins", { result: { type: "PluginList", plugins: [] } }),
        async open({ page, see }) {
          page("plugins");
          await see(t("plugin.none"));
        },
      },
      {
        id: "settings-plugin-remote-note", title: "看其他电脑的插件", look: "顶部说明能做什么，没有安装按钮",
        async open(s) {
          await plugins(s);
          pickPageHost("plugins", s.hostId(s.host()));
          await s.see(t("plugin.remoteNote", { name: "MacBook" }));
        },
      },
      {
        id: "settings-plugin-remote-note-readonly", title: "其他电脑的插件只读", look: "顶部说明只能查看，卡片没有开关",
        setup: ({ host }) => { host()["options"].features!.builtinPlugins = false; },
        async open(s) {
          await plugins(s);
          pickPageHost("plugins", s.hostId(s.host()));
          await s.see(t("plugin.readOnlyNote"));
        },
      },
      {
        id: "settings-plugin-toggle-failed", title: "启用插件失败", look: "右下角提示启用失败",
        setup: ({ on }) => on("SetPluginEnabled", { fail: "Internal", message: "插件进程没有启动起来" }),
        async open(s) {
          await toggle(s, "Memory");
          await s.see(t("plugin.enableFailed"));
        },
      },
      {
        id: "settings-plugin-detail", title: "插件详情", look: "插件名、版本和状态，下面是用途、开关、能力清单和动作",
        open: (s) => detail(s, "super-agent"),
      },
      {
        id: "settings-plugin-autobind", title: "记忆插件详情", look: "多一个对所有对话生效的开关，停用时灰掉",
        open: (s) => detail(s, "memory"),
      },
      {
        id: "settings-plugin-failed", title: "插件启动失败", look: "状态标失败，红字写原因，右上有重试",
        async open(s) {
          await detail(s, "checks");
          await s.find("button", t("common.retry"));
        },
      },
      {
        id: "panel-detail-remote", title: "其他电脑的插件详情", look: "只能查看，没有开关、移除和重试",
        setup: ({ host }) => { host()["options"].features!.builtinPlugins = false; },
        open: (s) => detail(s, "git", s.host()),
      },
      {
        id: "panel-detail-panels", title: "插件提供的面板", look: "详情里有打开面板的按钮和给已配对电脑的说明",
        async open(s) {
          await detail(s, "files");
          await s.see(t("panels.pairedNote"));
          reveal(await s.until(() => [...document.querySelectorAll("p")].find((p) => p.textContent === t("panels.pairedNote")), "面板说明"), "end");
        },
      },
      {
        id: "settings-plugin-no-contrib", title: "没有声明任何功能", look: "能力一栏只有一句说明",
        setup: ({ local }) => addPlugin(local, "notes", "Notes", {}),
        async open(s) {
          await detail(s, "notes");
          await s.see(t("plugin.noContributions"));
        },
      },
      {
        id: "settings-plugin-actions", title: "插件动作和结果", look: "动作表单，没选项目时按钮灰掉，下面一个有执行结果",
        setup: releasePlugin,
        async open(s) {
          await detail(s, "release");
          await s.fill("版本", "1.0.0");
          await s.click("button", "生成更新说明");
          await s.until(() => document.querySelector('form [role="status"]'), "执行结果");
          reveal(await s.find("button", "发布这一版"), "end");
        },
      },
      {
        id: "panel-action-confirm", title: "动作执行前确认", look: "点动作后弹出确认框",
        setup: releasePlugin,
        async open(s) {
          await detail(s, "release");
          await s.click("button", "发布这一版");
          await s.find("dialog", "发布这一版");
        },
      },
      {
        id: "settings-plugin-action-failed", title: "插件动作失败", look: "右下角提示动作失败和原因",
        setup(s) {
          releasePlugin(s);
          s.on("InvokePluginAction", { fail: "Internal", message: "插件没有响应" });
        },
        async open(s) {
          await detail(s, "release");
          await s.fill("版本", "1.0.0");
          await s.click("button", "生成更新说明");
          await s.see(t("plugin.actionFailed", { title: "生成更新说明" }));
        },
      },
      {
        id: "settings-plugin-remove-confirm", title: "确认移除插件", look: "弹窗说明会删除文件，红色按钮确认",
        async open(s) {
          await detail(s, "checks");
          await s.click("button", t("common.remove"));
          await s.find("dialog", t("plugin.removeTitle", { name: "Checks" }));
        },
      },
      {
        id: "settings-plugin-remove-failed", title: "移除插件失败", look: "右下角提示移除失败",
        setup: ({ on }) => on("RemovePlugin", { fail: "Internal", message: "文件被占用，没能删除" }),
        async open(s) {
          await detail(s, "checks");
          await s.click("button", t("common.remove"));
          await s.click("button", t("common.remove"), { in: await s.find("dialog") });
          await s.see(t("plugin.removeFailed"));
        },
      },
      {
        id: "settings-plugin-picking", title: "正在选目录", look: "“从目录安装”按钮转圈",
        main: [{ call: "dialogPickDirectory", hang: true }],
        async open(s) {
          await plugins(s);
          await s.click("button", t("plugin.installFromDir"));
        },
      },
      { id: "settings-plugin-preview", title: "安装前确认", look: "弹窗写来源、版本、估算 token、能做什么和信任提醒", open: preview },
      {
        id: "settings-plugin-preview-failed", title: "无法预览插件", look: "右下角提示无法预览和原因",
        setup: ({ on }) => on("InspectPlugin", { fail: "InvalidPlugin", message: "这个目录下没有 tenon-plugin.json" }),
        async open(s) {
          await plugins(s);
          await s.click("button", t("plugin.installFromDir"));
          await s.see(t("plugin.previewFailed"));
        },
      },
      {
        id: "panel-install-busy", title: "正在安装", look: "确认框里安装按钮转圈",
        setup: ({ on }) => on("InstallPlugin", { hang: true }),
        async open(s) {
          await preview(s);
          await s.click("button", t("common.install"));
        },
      },
      {
        id: "settings-plugin-install-failed", title: "安装失败", look: "右下角提示安装失败和原因，确认框还开着",
        setup: ({ on }) => on("InstallPlugin", { fail: "AlreadyInstalled", message: "已经装过 Probe" }),
        async open(s) {
          await preview(s);
          await s.click("button", t("common.install"));
          await s.see(t("plugin.installFailed"));
        },
      },
    ],
  },
] satisfies StateGroup[];
