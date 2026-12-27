// 设置里的通用、Agent、交办与审批、日志、外观。
import type { LogStatus, PeerTarget, RemoteRuntime, Runtime } from "@tenonade/protocol";
import type { MainReply } from "../../../shared/design";
import type { MessageKey } from "../../../shared/i18n";
import { DEFAULT_THEME, type ThemeState } from "../../../shared/theme";
import { t } from "../../i18n";
import { MACBOOK } from "../../lib/mock/scenario";
import type { SettingsDetail, SettingsSection } from "../../state/shell";
import { LOCAL_HOST, updateHost, useApp } from "../../state/store";
import { drawPicture } from "../pictures";
import type { Stage } from "./kit/stage";
import type { DesignState, StateGroup } from "./kit/types";

const reveal = (node: Element) => node.scrollIntoView({ block: "center" });

/** 滚到一张卡片。 */
const show = async ({ find }: Stage, title: MessageKey) => reveal(await find("region", t(title)));

/** 看着 MacBook 的设置页时它掉线：先等内容读到，再断开。 */
async function lose(stage: Stage, section: SettingsSection, ready: () => unknown, detail?: SettingsDetail): Promise<void> {
  const { settings, host, link, until, see } = stage;
  settings(section, detail, host());
  await until(ready, "内容读到");
  link(host(), "unreachable");
  await see(t("settings.hostOffline", { name: "MacBook" }));
}
const checked = () => document.querySelector("main input:checked, section input:checked");

// —— Agent ——

const detail = ({ settings }: Stage, runtimeId: string) => settings("assistant", { section: "assistant", kind: "runtime", runtimeId });
const assist = ({ settings }: Stage, kind: "naming" | "suggestion" = "naming") => settings("assistant", { section: "assistant", kind });

/** 打开一个 Agent 的详情，点“检查更新”。 */
async function checkUpdate(stage: Stage, runtimeId = "rt-claude"): Promise<void> {
  detail(stage, runtimeId);
  await stage.click("button", t("runtime.check"));
}
/** 检查出来的“更新”按钮。左栏也有一个叫“更新”的，限定在卡片里找。 */
const updateButton = async ({ find }: Stage) => find("button", t("runtime.update"), { in: await find("region", t("runtime.cliUpdate")) });
/** 检查后点“更新”。 */
async function update(stage: Stage): Promise<void> {
  await checkUpdate(stage);
  await updateButton(stage);
  await stage.click("button", t("runtime.update"), { in: await stage.find("region", t("runtime.cliUpdate")) });
}
async function updateFailed(stage: Stage): Promise<void> {
  await update(stage);
  reveal(await stage.find("button", t("runtime.handToAgent")));
}

/** 详情页上的一种异常提示。 */
const hinted = (id: string, title: string, look: string, runtimeId: string, text: MessageKey): DesignState => ({
  id, title, look,
  async open(stage) {
    detail(stage, runtimeId);
    await stage.see(t(text, { harness: runtimeId.slice(3) }));
  },
});

const PEER_FEATURES = { peerBinding: true, remoteDelegation: true, delegationSync: true, remoteAttention: true };
const peer = (peerId: string, name: string, change: Partial<PeerTarget>): PeerTarget => ({
  type: "PeerTarget", peerId, name, deviceId: name, state: "online", outboundEnabled: true, outboundRegistered: true, features: PEER_FEATURES, ...change,
});

// —— 日志 ——

const logStatus = (change: Partial<LogStatus> = {}): LogStatus => ({ type: "LogStatus", testEnabled: false, sizeBytes: 3_400_000, writeStopped: false, ...change });

async function clearLogs({ settings, click, find }: Stage): Promise<void> {
  settings("logs");
  await click("button", t("logs.clear"));
  await find("button", t("common.cancel"));
}

// —— 外观 ——

const DAWN = { id: "demo-dawn", name: "晨雾", light: { "accent.default": "#7a5ea8", "wall.base": "#efe9f5" } };
const PINE = { id: "demo-pine", name: "松林", light: { "accent.default": "#2f6f4f", "wall.base": "#e6efe8" }, dark: { "accent.default": "#4f9e77", "wall.base": "#14201a" } };

const themeState = (change: Partial<ThemeState>): ThemeState => ({ ...DEFAULT_THEME, ...change });
/** 打开外观页时主进程给出的样子，不改设计师自己的设置。 */
const themed = (change: Partial<ThemeState>): MainReply => ({ call: "themeGet", result: themeState(change) });

export default [
  {
    title: "设置 · 通用",
    states: [
      {
        id: "settings-computer-select", title: "电脑下拉", look: "左侧下拉打开着，本机有标记，离线的电脑写着“离线”",
        setup: ({ link, host }) => link(host(), "unreachable"),
        async open({ settings, click, see }) {
          settings("general");
          await click("combobox", t("assist.computer"));
          await see(t("peer.state.offline"));
        },
      },
      {
        id: "settings-tool-not-installed", title: "命令行工具未安装", look: "卡片标题右侧有“安装命令行工具”按钮",
        async open({ settings, find }) {
          settings("general");
          reveal(await find("button", t("tool.install")));
        },
      },
      {
        id: "settings-tool-installed", title: "命令行工具已安装", look: "写着安装位置、路径提示和一条可复制的命令",
        async open(stage) {
          const { settings, click, see } = stage;
          settings("general");
          await click("button", t("tool.install"));
          await see("export PATH");
          await show(stage, "tool.title");
        },
      },
      {
        id: "settings-tool-failed", title: "安装命令行工具失败", look: "右下角提示安装失败，写明原因",
        main: [{ call: "backgroundInstallTool", fail: "没有权限写入 ~/.local/bin" }],
        async open({ settings, click, see }) {
          settings("general");
          await click("button", t("tool.install"));
          await see(t("tool.failed"));
        },
      },
      {
        id: "settings-background-failed", title: "后台设置修改失败", look: "右下角提示失败，开关保持原样",
        main: [{ call: "backgroundSet", fail: "没有权限修改登录项" }],
        async open({ settings, click, see }) {
          settings("general");
          await click("checkbox", t("background.autostart"));
          await see(t("background.failed"));
        },
      },
      {
        id: "settings-background-hidden", title: "从源码运行", look: "只有语言和通知，没有后台运行和命令行工具两组",
        main: [{ call: "backgroundGet", result: null }],
        async open({ settings, see }) {
          settings("general");
          await see(t("notifications.enable"));
        },
      },
      {
        id: "settings-language-failed", title: "切换语言失败", look: "右下角提示没能切换语言",
        main: [{ call: "languageSet", fail: "磁盘空间不足，没能保存" }],
        async open({ settings, click, see }) {
          settings("general");
          await click("combobox", t("language.title"));
          await click("option", t("language.en"));
          await see("磁盘空间不足");
        },
      },
    ],
  },
  {
    title: "设置 · Agent",
    states: [
      {
        id: "settings-runtime-list-mixed", title: "Agent 各种探测状态", look: "列表里分别是可用、探测中、未登录、探测失败和未安装",
        async open({ settings, see }) {
          settings("assistant");
          await see(t("runtime.probeFailed"));
        },
      },
      {
        id: "settings-runtime-first-use", title: "只装了部分 Agent", look: "Claude、Codex 可用，其余都是未安装", mode: "fresh",
        async open({ settings, see }) {
          settings("assistant");
          await see(t("discovery.not-installed"));
        },
      },
      {
        id: "settings-runtime-all-signed-out", title: "Agent 全部未登录", look: "原本可用的行都变成黄点“未登录”", switches: { loggedOut: true },
        async open({ settings, see }) {
          settings("assistant");
          await see(t("discovery.not-logged-in"));
        },
      },
      {
        id: "settings-runtime-none", title: "没有发现 Agent", look: "卡片里只有一句空提示，重新探测按钮不能点",
        setup: ({ on, local }) => on("ListRuntimes", { result: { type: "ListRuntimesResult", runtimes: [] } }, {}, local),
        async open({ settings, see }) {
          settings("assistant");
          await see(t("runtime.none"));
        },
      },
      {
        id: "settings-runtime-reprobing", title: "正在重新探测", look: "按钮转圈不能点，各行变成“探测中”",
        setup: ({ on, local }) => on("RefreshRuntime", ({ runtimeId }) => {
          const { discoveryError: _, ...rest } = local.runtime(runtimeId);
          local.setRuntime({ ...rest, discoveryStatus: "discovering" });
          return new Promise(() => {});
        }),
        async open({ settings, click, see }) {
          settings("assistant");
          await click("button", t("runtime.reprobe"));
          await see(t("discovery.discovering"));
        },
      },
      {
        id: "settings-runtime-reprobe-failed", title: "重新探测失败", look: "右下角提示刷新失败，写明原因",
        setup: ({ on }) => on("RefreshRuntime", { fail: "Internal", message: "Agent 进程没有响应" }),
        async open({ settings, click, see }) {
          settings("assistant");
          await click("button", t("runtime.reprobe"));
          await see(t("common.refreshFailed"));
        },
      },
      {
        id: "settings-host-offline", title: "所选电脑离线", look: "顶部黄色横条写着那台电脑离线，设置暂不可修改",
        open: (stage) => lose(stage, "assistant", () => useApp.getState().hosts[MACBOOK]!.runtimes.length && document.querySelector("li[aria-label]")),
      },
      {
        id: "settings-runtime-detail-ready", title: "Agent 详情（可用）", look: "绿色“可用”标签，下面是额度、程序更新和模型列表",
        async open(stage) {
          detail(stage, "rt-claude");
          await stage.see(t("runtime.defaultModel"));
        },
      },
      hinted("settings-runtime-detail-hint", "详情：探测失败", "红色标签和红色提示条写着失败原因", "rt-grok", "runtime.probeFailed"),
      hinted("settings-runtime-detail-hint-signed-out", "详情：未登录", "黄色提示条说明怎么登录", "rt-agy", "discovery.hintNotLoggedIn"),
      hinted("settings-runtime-detail-hint-not-installed", "详情：未安装", "灰色提示条说明怎么安装，下面没有别的卡片", "rt-pi", "discovery.hintNotInstalled"),
      {
        id: "settings-runtime-quota-tones", title: "额度偏高与将用完", look: "额度条过七成变黄，快用完变红",
        setup({ runtime }) {
          const base = { label: "每 5 小时", durationMinutes: 300, resetsAt: Date.now() + 90 * 60_000, source: "query" as const, updatedAt: Date.now() };
          runtime("rt-claude", { quota: { windows: [{ ...base, id: "5h", usedRatio: 0.98 }, { ...base, id: "weekly", label: "每周", usedRatio: 0.8 }] } });
        },
        open: (stage) => detail(stage, "rt-claude"),
      },
      {
        id: "settings-runtime-quota-remaining", title: "额度按剩余次数显示", look: "额度只写剩多少次，没有进度条",
        setup({ runtime }) {
          const window = { id: "weekly", label: "每周", remaining: 27, unit: "requests", resetsAt: Date.now() + 4 * 86_400_000, source: "query" as const, updatedAt: Date.now() };
          runtime("rt-claude", { quota: { windows: [window] } });
        },
        async open(stage) {
          detail(stage, "rt-claude");
          await stage.see(/27 requests/);
        },
      },
      {
        id: "settings-runtime-quota-auto", title: "额度只能自动更新", look: "没有刷新按钮，写着暂无数据，下方说明随对话自动更新",
        async open(stage) {
          detail(stage, "rt-codex");
          await stage.see(t("runtime.quotaAutoOnly"));
        },
      },
      {
        id: "settings-runtime-quota-empty", title: "没有额度窗口", look: "额度卡片里只有一句“当前没有额度窗口”",
        setup: ({ runtime }) => runtime("rt-claude", { quota: { windows: [] } }),
        async open(stage) {
          detail(stage, "rt-claude");
          await stage.see(t("runtime.noWindows"));
        },
      },
      {
        id: "settings-runtime-quota-unsupported", title: "不提供额度和更新", look: "额度和程序更新两张卡片各只有一句不支持的说明",
        setup: ({ runtime }) => runtime("rt-claude-work", { discoveryStatus: "ready", cliVersion: "2.1.0" }),
        async open(stage) {
          detail(stage, "rt-claude-work");
          await stage.see(t("runtime.checkUnsupportedNote"));
        },
      },
      {
        id: "settings-runtime-quota-refreshing", title: "正在刷新额度", look: "刷新额度按钮转圈，不能点",
        setup: ({ on }) => on("RefreshQuota", { hang: true }),
        async open(stage) {
          detail(stage, "rt-claude");
          await stage.click("button", t("runtime.refreshQuota"));
        },
      },
      {
        id: "settings-runtime-quota-failed", title: "刷新额度失败", look: "右下角提示刷新额度失败",
        setup: ({ on }) => on("RefreshQuota", { fail: "Internal", message: "查询额度超时" }),
        async open(stage) {
          detail(stage, "rt-claude");
          await stage.click("button", t("runtime.refreshQuota"));
          await stage.see(t("runtime.refreshQuotaFailed"));
        },
      },
      {
        id: "settings-runtime-update-native", title: "有新版可直接更新", look: "写着新版和当前版本，有“更新”主按钮",
        async open(stage) {
          await checkUpdate(stage);
          reveal(await updateButton(stage));
        },
      },
      {
        id: "settings-runtime-update-manual", title: "有新版需手动更新", look: "新版信息下面是手动升级说明，没有更新按钮",
        async open(stage) {
          await checkUpdate(stage, "rt-codex");
          await stage.see("brew upgrade codex");
          await show(stage, "runtime.cliUpdate");
        },
      },
      {
        id: "settings-runtime-up-to-date", title: "Agent 已是最新", look: "程序更新卡片写着“已是最新”",
        setup: ({ on }) => on("CheckRuntimeUpdate", {
          result: { type: "RuntimeUpdateInfo", runtimeId: "rt-claude", currentVersion: "2.1.0", latestVersion: "2.1.0", canUpdate: false, method: "native" },
        }),
        async open(stage) {
          await checkUpdate(stage);
          await stage.see(t("runtime.upToDate", { current: "2.1.0" }));
          await show(stage, "runtime.cliUpdate");
        },
      },
      {
        id: "settings-runtime-check-failed", title: "检查更新失败", look: "右下角提示检查更新失败",
        setup: ({ on }) => on("CheckRuntimeUpdate", { fail: "Internal", message: "连不上更新服务器" }),
        async open(stage) {
          await checkUpdate(stage);
          await stage.see(t("runtime.checkFailed"));
        },
      },
      {
        id: "settings-runtime-updating", title: "正在更新 Agent 程序", look: "更新按钮转圈，两个按钮都不能点",
        setup: ({ on }) => on("UpdateRuntime", { hang: true }),
        async open(stage) {
          await update(stage);
          await show(stage, "runtime.cliUpdate");
        },
      },
      {
        id: "settings-runtime-updated", title: "Agent 更新成功", look: "程序更新卡片写着已更新到新版本",
        setup: ({ on, local }) => on("UpdateRuntime", () => local.setRuntime({ ...local.runtime("rt-claude"), cliVersion: "2.1.3" }) as Runtime),
        async open(stage) {
          await update(stage);
          await stage.see(t("runtime.updatedTo", { version: "2.1.3" }));
          await show(stage, "runtime.cliUpdate");
        },
      },
      {
        id: "settings-runtime-update-failed", title: "Agent 更新失败", look: "红色区块展开报错原文，有“交给 Agent 处理”按钮",
        async open(stage) {
          await updateFailed(stage);
          await show(stage, "runtime.cliUpdate");
        },
      },
      {
        id: "settings-runtime-hand-dialog", title: "交给 Agent 处理", look: "弹窗里单选一个可用 Agent，新建对话并发送",
        async open(stage) {
          await updateFailed(stage);
          await stage.click("button", t("runtime.handToAgent"));
          await stage.find("button", t("runtime.handSubmit"));
        },
      },
      {
        id: "settings-runtime-hand-none", title: "没有 Agent 可交办", look: "弹窗只写着没有可用的 Agent，提交按钮不能点",
        async open(stage) {
          const { runtime, click, see } = stage;
          await updateFailed(stage);
          for (const id of ["rt-claude", "rt-codex", "rt-claude-work", "rt-cursor"]) runtime(id, { discoveryStatus: "not-logged-in", models: [], defaultModelId: undefined, quota: undefined });
          await click("button", t("runtime.handToAgent"));
          await see(t("runtime.noRuntime"));
        },
      },
      {
        id: "settings-remote-assistants", title: "其他电脑使用本机 Agent", look: "按电脑分组的开关，有开有关，只读权限的不能点并写原因",
        async open(stage) {
          stage.settings("assistant");
          await show(stage, "remote.title");
        },
      },
      {
        id: "settings-remote-assistants-away", title: "其他电脑连不上", look: "电脑名下只有一行原因：离线、连接中、未允许",
        setup({ on, local }) {
          local["options"].features!.peerBinding = true;
          on("GetPeerIdentity", { result: { type: "PeerIdentity", peerId: "C".repeat(42) + "A", deviceId: "dev-local", name: "本机" } });
          on("ListPeers", { result: { type: "PeerList", peers: [
            peer(MACBOOK, "MacBook", { state: "offline" }),
            peer("D".repeat(42) + "A", "studio", { state: "connecting" }),
            peer("E".repeat(42) + "A", "build-server", { state: "error", error: "RemoteDelegationDisabled" }),
          ] } });
        },
        async open(stage) {
          stage.settings("assistant");
          await stage.see(t("peer.problem.notGranted"));
          await show(stage, "remote.title");
        },
      },
      {
        id: "settings-remote-assistants-readonly", title: "在别的电脑上只读", look: "开关全部不能点，下面说明只能在那台电脑上改",
        setup({ on, host, local }) {
          host()["options"].features!.remoteRun = true;
          const runtimes: RemoteRuntime[] = ["rt-claude", "rt-codex"].map((id, at) => ({
            peerId: "D".repeat(42) + "A", name: "studio", runtime: local.runtime(id), access: "full", remoteExecution: true, remoteExecutionEnabled: at === 0,
          }));
          on("ListRemoteRuntimes", { result: { type: "RemoteRuntimes", runtimes } }, {}, host());
        },
        async open(stage) {
          stage.settings("assistant", undefined, stage.host());
          await stage.see(t("remote.settingsReadOnly", { host: "MacBook" }));
          await show(stage, "remote.title");
        },
      },
      {
        id: "settings-assist-summary", title: "自动辅助摘要", look: "两行右侧分别写着模型名和“关闭”",
        setup({ local }) {
          local["assistSettings"] = { type: "AssistSettings", title: { mode: "model", runtimeId: "rt-claude", model: "opus" }, suggestion: { mode: "off" } };
        },
        async open(stage) {
          stage.settings("assistant");
          await stage.see("Opus 5.6");
          await show(stage, "assist.sectionTitle");
        },
      },
      {
        id: "settings-assist-detail-modes", title: "命名方式详情", look: "三个单选，选中“指定”后出现 Agent 和模型两个下拉",
        setup({ local }) {
          local["assistSettings"] = { type: "AssistSettings", title: { mode: "model", runtimeId: "rt-claude", model: "opus" } };
        },
        async open(stage) {
          assist(stage);
          await stage.find("combobox", t("naming.modelName"));
        },
      },
      {
        id: "settings-assist-no-model", title: "没有可指定的模型", look: "“指定 Agent 和模型”这一项不能选", switches: { loggedOut: true },
        async open(stage) {
          assist(stage);
          await stage.until(checked, "读到设置");
        },
      },
      {
        id: "settings-assist-save-failed", title: "保存辅助设置失败", look: "右下角提示保存失败，选项回到原值",
        setup: ({ on }) => on("SetAssistSettings", { fail: "Internal", message: "磁盘空间不足" }),
        async open(stage) {
          assist(stage);
          await stage.click("radio", t("assist.off"));
          await stage.see(t("naming.saveFailed"));
        },
      },
      {
        id: "settings-assist-read-failed", title: "读取辅助设置失败", look: "右下角提示读取失败，单选都不能点",
        setup: ({ on }) => on("GetAssistSettings", { fail: "Internal", message: "读取设置文件时出错" }),
        async open(stage) {
          assist(stage);
          await stage.see(t("assist.readFailed"));
        },
      },
      {
        id: "settings-assist-disabled", title: "离线时不能改命名", look: "顶部离线横条，单选和下拉都不能点",
        open: (stage) => lose(stage, "assistant", checked, { section: "assistant", kind: "naming" }),
      },
      {
        id: "settings-suggestion-outdated", title: "版本旧：建议行", look: "输入建议一行变淡，写着“不支持”和更新提示",
        setup: ({ local }) => { local["options"].features!.inputSuggestions = false; },
        async open(stage) {
          stage.settings("assistant");
          await stage.see(t("suggestion.outdated"));
          await show(stage, "assist.sectionTitle");
        },
      },
      {
        id: "settings-suggestion-outdated-detail", title: "版本旧：建议详情", look: "详情页只有一句更新提示",
        setup: ({ local }) => { local["options"].features!.inputSuggestions = false; },
        async open(stage) {
          assist(stage, "suggestion");
          await stage.see(t("suggestion.outdated"));
        },
      },
      {
        id: "settings-instructions", title: "基础说明与提问卡", look: "“附上基础说明”和“使用统一提问卡”两个开关",
        async open(stage) {
          stage.settings("assistant");
          await stage.see(t("instructions.cards"));
          await show(stage, "instructions.groupTitle");
        },
      },
      {
        id: "settings-instructions-save-failed", title: "保存基础说明失败", look: "右下角提示保存失败，开关保持原样",
        setup: ({ on }) => on("SetInstructionSettings", { fail: "Internal", message: "磁盘空间不足" }),
        async open(stage) {
          stage.settings("assistant");
          await stage.click("checkbox", t("instructions.base"));
          await stage.see(t("instructions.saveFailed"));
          await show(stage, "instructions.groupTitle");
        },
      },
    ],
  },
  {
    title: "设置 · 交办与审批",
    states: [
      {
        id: "settings-delegation-off", title: "交办总开关关闭", look: "“允许 Agent 交办任务”关着",
        setup: ({ local }) => { local["globalDelegationTools"] = false; },
        async open({ settings, see }) {
          settings("delegation");
          await see(t("settings.delegationTools"));
        },
      },
      {
        id: "settings-delegation-failed", title: "修改交办开关失败", look: "右下角提示没改成，开关保持原样",
        setup: ({ on }) => on("SetGlobalDelegationTools", { fail: "Internal", message: "磁盘空间不足" }),
        async open({ settings, click, see }) {
          settings("delegation");
          await click("checkbox", t("settings.delegationTools"));
          await see(t("error.setDelegationTools"));
        },
      },
      {
        id: "settings-delegation-offline", title: "离线时开关禁用", look: "顶部离线横条，开关和整理下拉都不能点",
        open: (stage) => lose(stage, "delegation", checked),
      },
      {
        id: "settings-approval-readonly", title: "没有权限改审批", look: "两个审批开关不能点，下面说明只能查看",
        setup: ({ on }) => on("GetAgentApproval", { fail: "PermissionDenied" }),
        async open({ settings, see }) {
          settings("delegation");
          await see(t("settings.agentApprovalDenied"));
        },
      },
      {
        id: "settings-approval-hidden", title: "旧版没有审批开关", look: "交办卡片里只剩总开关",
        setup: ({ local }) => { local["options"].features!.agentApproval = false; },
        async open({ settings, see }) {
          settings("delegation");
          await see(t("settings.delegationTools"));
        },
      },
      {
        id: "settings-tidy-off", title: "整理阈值下拉", look: "下拉打开着，有命令行设的 72% 和“关闭”",
        setup: ({ local }) => { local["autoRefreshPercent"] = 72; },
        async open(stage) {
          const { settings, click, find } = stage;
          settings("delegation");
          await show(stage, "tidy.title");
          await click("combobox", t("tidy.percent"));
          reveal(await find("option", "72%"));
        },
      },
      {
        id: "settings-tidy-save-failed", title: "保存整理设置失败", look: "右下角提示保存失败，数值保持原样",
        setup: ({ on }) => on("SetContextSettings", { fail: "Internal", message: "磁盘空间不足" }),
        async open(stage) {
          const { settings, click, see } = stage;
          settings("delegation");
          await click("combobox", t("tidy.percent"));
          await click("option", "60%");
          await see(t("tidy.saveFailed"));
        },
      },
    ],
  },
  {
    title: "设置 · 日志",
    states: [
      {
        id: "settings-logs-test-on", title: "测试日志开启中", look: "开关打开，下面写着剩余多少分钟",
        async open({ settings, click, see }) {
          settings("logs");
          await click("checkbox", t("logs.test"));
          await see(t("logs.remaining", { count: 120 }));
        },
      },
      {
        id: "settings-logs-test-partial", title: "测试日志部分开启", look: "开关下面多一行“仅部分开启”",
        main: [{ call: "logStatus", result: logStatus({ testEnabled: true }) }],
        async open({ settings, see }) {
          settings("logs");
          await see(t("logs.partial"));
        },
      },
      {
        id: "settings-logs-test-hidden", title: "正式版无测试日志", look: "卡片只有大小和清空按钮，没有测试日志开关",
        setup: ({ local }) => { local["options"].daemon = { version: "0.2.0+f635b8ccfa03", install: "app" }; },
        async open({ settings, find }) {
          settings("logs");
          await find("button", t("logs.clear"));
        },
      },
      {
        id: "settings-logs-clear-confirm", title: "确认清空日志", look: "弹窗说明删除后无法恢复，红色按钮确认",
        open: clearLogs,
      },
      {
        id: "settings-logs-empty-size", title: "日志已清空", look: "日志大小变成 0",
        async open(stage) {
          await clearLogs(stage);
          await stage.click("button", t("logs.clear"), { in: await stage.find("dialog") });
          await stage.see(/\b0 ?B\b/);
        },
      },
      {
        id: "settings-logs-stopped", title: "日志已停写", look: "红字提示检查磁盘空间和写入权限",
        setup: ({ on }) => on("GetLogStatus", { result: logStatus({ writeStopped: true }) }),
        async open({ settings, see }) {
          settings("logs");
          await see(t("logs.stopped"));
        },
      },
      {
        id: "settings-logs-failed", title: "日志操作失败", look: "红字让用户检查连接后重试",
        setup: ({ on }) => on("ClearLogs", { fail: "Internal", message: "磁盘空间不足" }),
        async open(stage) {
          await clearLogs(stage);
          await stage.click("button", t("logs.clear"), { in: await stage.find("dialog") });
          await stage.see(t("logs.failed"));
        },
      },
      {
        id: "settings-logs-offline", title: "离线电脑的日志", look: "离线横条，卡片只有电脑名和“离线”",
        open: (stage) => lose(stage, "logs", () => document.body.innerText.includes(t("logs.writing"))),
      },
      {
        id: "settings-logs-old-version", title: "本机版本旧", look: "大小后标着“仅桌面端”，下面提示更新",
        async open({ settings, find, see }) {
          settings("logs");
          await find("button", t("logs.clear"));
          updateHost(LOCAL_HOST, (host) => ({ features: { ...host.features, logManagement: false } }));
          await see(t("logs.desktop"));
        },
      },
      {
        id: "settings-logs-old-version-remote", title: "其他电脑版本旧", look: "卡片只有电脑名和更新提示，没有大小和按钮",
        async open({ settings, host, find, see }) {
          settings("logs", undefined, host());
          await find("button", t("logs.clear"));
          updateHost(MACBOOK, (item) => ({ features: { ...item.features, logManagement: false } }));
          await see(t("client.upgrade"));
        },
      },
    ],
  },
  {
    title: "设置 · 外观",
    states: [
      {
        id: "settings-theme-dark-tone", title: "深色底调", look: "深色下多一行“深色底调”可选", appearance: "dark",
        main: [themed({ appearance: "dark" })],
        async open({ settings, see }) {
          settings("appearance");
          await see(t("theme.tone"));
        },
      },
      {
        id: "settings-theme-custom-accent", title: "自选强调色", look: "彩色圆点变成所选颜色并描边",
        main: [themed({ accent: "#c2410c" })],
        async open(stage) {
          stage.settings("appearance");
          await show(stage, "theme.custom");
        },
      },
      {
        id: "settings-theme-wall-image", title: "使用图片背景", look: "背景选着“换一张图”，多一条图片淡化滑杆",
        get main(): MainReply[] {
          return [themed({ background: "image", hasImage: true }), { call: "themeImageGet", result: drawPicture("背景") }];
        },
        async open(stage) {
          stage.settings("appearance");
          await stage.see(t("theme.veil"));
          await show(stage, "theme.custom");
        },
      },
      {
        id: "settings-theme-wall-unreadable", title: "背景图打不开", look: "右下角提示这张图片打不开",
        async open({ settings, until, see }) {
          settings("appearance");
          const input = await until(() => document.querySelector<HTMLInputElement>("input[type=file][accept^='image/png']"), "选图框");
          const files = new DataTransfer();
          files.items.add(new File(["不是图片"], "背景.png", { type: "image/png" }));
          input.files = files.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
          await see(t("theme.wall.unreadable"));
        },
      },
      {
        id: "settings-theme-imported-tile", title: "导入的主题卡片", look: "主题格多出两张，悬停的那张有删除按钮",
        main: [themed({ themes: [DAWN, PINE] })],
        async open(stage) {
          stage.settings("appearance");
          await show(stage, "theme.theme");
          await stage.hover("button", t("theme.removeOf", { name: PINE.name }));
        },
      },
      {
        id: "settings-theme-fixed-mode", title: "主题只有浅色", look: "外观模式不能点，下面写着原因", appearance: "light",
        main: [themed({ themeId: DAWN.id, themes: [DAWN], theme: DAWN })],
        async open({ settings, see }) {
          settings("appearance");
          await see(t("theme.modeFixed"));
        },
      },
      {
        id: "settings-theme-remove-confirm", title: "确认移除主题", look: "弹窗说明正在用它，移除后换回晴空",
        main: [themed({ themeId: PINE.id, themes: [PINE], theme: PINE })],
        async open({ settings, click, see }) {
          settings("appearance");
          await click("button", t("theme.removeOf", { name: PINE.name }));
          await see(t("theme.removeSelected", { name: t("theme.sky") }));
        },
      },
      {
        id: "settings-theme-imported-toast", title: "导入主题成功", look: "右下角提示已启用主题，列出跳过的项",
        main: [{ call: "themeImport", result: { ok: true, state: themeState({ themeId: PINE.id, themes: [PINE], theme: PINE }), ignored: ["panel.glow", "surface.glass"] } }],
        async open({ settings, click, see }) {
          settings("appearance");
          await click("button", t("theme.import"));
          await see(t("theme.imported", { name: PINE.name }));
        },
      },
      {
        id: "settings-theme-import-failed", title: "导入主题失败", look: "右下角提示没能导入，写明原因",
        get main(): MainReply[] { return [{ call: "themeImport", result: { ok: false, error: t("theme.notJson") } }]; },
        async open({ settings, click, see }) {
          settings("appearance");
          await click("button", t("theme.import"));
          await see(t("theme.importFailed"));
        },
      },
      {
        id: "settings-theme-failed", title: "修改外观失败", look: "右下角提示没能修改外观",
        main: [{ call: "themeSet", fail: "磁盘空间不足，没能保存" }],
        async open({ settings, click, see }) {
          settings("appearance");
          await click("radio", t("theme.size.large"));
          await see(t("theme.failed"));
        },
      },
    ],
  },
] satisfies StateGroup[];
