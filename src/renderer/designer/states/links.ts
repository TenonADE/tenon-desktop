// 外出连接（Tailscale、官方辅助直连、中继），以及经普通中转连接时能力受限的画面。
import type { DirectAssistStatus, RelayStatus, ToolItem } from "@tenonade/protocol";
import { DEFAULT_RELAY_URL } from "@tenonade/protocol/connection";
import { setExpanded } from "../../components/thread/scope";
import { t } from "../../i18n";
import { MACBOOK } from "../../lib/mock/scenario";
import { updateHost, updateSlice, useApp } from "../../state/store";
import { AUTOSTART, relay, reveal } from "./computers";
import type { Stage } from "./kit/stage";
import type { Talk } from "./kit/talk";
import type { DesignState, StateGroup } from "./kit/types";

// —— 中继 ——

/** 打开设置页，把中继开关滚到中间。 */
async function showRelay({ settings, find }: Stage): Promise<void> {
  settings("computers");
  reveal(await find("checkbox", t("relay.allow")));
}

/** 中继停在一种状态上。 */
const relayState = (id: string, title: string, look: string, change: Partial<RelayStatus>, see: () => string): DesignState => ({
  id, title, look, main: [AUTOSTART],
  setup: (stage) => relay(stage, change),
  async open(stage) {
    await showRelay(stage);
    await stage.see(see());
  },
});
const stopped = (id: string, title: string, look: string, reason: NonNullable<RelayStatus["reason"]>) =>
  relayState(id, title, look, { state: "stopped", reason }, () => t(`relay.reason.${reason}`));
const keyProblem = (id: string, title: string, look: string, keyStatus: "invalid" | "disabled" | "exhausted") =>
  relayState(id, title, look, { full: true, tier: "ordinary", keyStatus }, () => t(`relay.keyStatus.${keyStatus}`));

/** 打开“设置中继”的表单。full 打开“完整中继”，domain 和 key 填进对应的框，save 点保存。停在 see 上。 */
const relayForm = (
  id: string, title: string, look: string, see: () => string,
  { saved, full, domain, key, save }: { saved?: boolean; full?: boolean; domain?: string; key?: string; save?: boolean } = {},
): DesignState => ({
  id, title, look, main: [AUTOSTART],
  ...(saved && { setup: (stage: Stage) => relay(stage, { full: true, tier: "full", keyStatus: "valid" }) }),
  async open(stage) {
    const { click, fill, find } = stage;
    await showRelay(stage);
    await click("button", t("relay.configure"));
    if (domain) await fill(t("relay.domain"), domain);
    if (full) await click("checkbox", t("relay.full"));
    if (key) await fill(t("relay.key"), key);
    if (save) await click("button", t("relay.save"));
    await stage.see(see());
    reveal(await find("button", t("relay.save")));
  },
});

// —— 外出连接 ——

/** 打开设置页，滚到某个按钮或开关。 */
async function away({ settings, find }: Stage, role: "button" | "checkbox", name: string): Promise<void> {
  settings("computers");
  reveal(await find(role, name));
}

/** Tailscale 那一行。address 表示已检测到地址，expanded 展开安装步骤。 */
const tailscale = (id: string, title: string, look: string, { lan, address, expanded }: { lan?: boolean; address?: boolean; expanded?: boolean }): DesignState => ({
  id, title, look, main: [AUTOSTART],
  setup({ local, on }) {
    local["lanEnabled"] = !!lan;
    if (address) on("GetLanStatus", { result: { type: "LanStatus", enabled: true, port: 43127, tailscaleAddress: "100.64.0.1" } });
  },
  async open(stage) {
    const { click, find, see } = stage;
    await away(stage, "button", t("network.tsHelp"));
    await see(t(!lan ? "network.tsOff" : address ? "network.observedTs" : "network.unknownTs"));
    if (!expanded) return;
    await click("button", t("network.tsHelp"));
    await see(t("network.tsOther"));
    reveal(await find("link", t("network.tsDownload")));
  },
});

/** 官方辅助直连开着时的一种状态。 */
const assist = (id: string, title: string, look: string, state: NonNullable<DirectAssistStatus["state"]>, text: "network.assistConnecting" | "network.assistWait" | "network.assistReady" | "network.assistUnavailable"): DesignState => ({
  id, title, look, main: [AUTOSTART],
  setup: ({ on }) => on("GetDirectAssist", { result: { type: "DirectAssistStatus", enabled: true, state } }),
  async open(stage) {
    await away(stage, "checkbox", t("network.assist"));
    await stage.see(t(text));
  },
});

// —— 经普通中转 ——

/** MacBook 经普通中转连接，造一个对话打开，then 做后面的事。 */
const ordinary = (id: string, title: string, look: string, chatTitle: string, fill: (it: Talk) => void, then: (stage: Stage, sessionId: string) => Promise<unknown>): DesignState => ({
  id, title, look,
  setup({ host, talk }) {
    host()["options"].relayTier = "ordinary";
    talk(chatTitle, fill, { on: host() });
  },
  async open(stage) {
    await stage.chat(chatTitle);
    await stage.until(() => useApp.getState().hosts[MACBOOK]!.relayTier, "经中转连上");
    updateHost(MACBOOK, { route: "relay" });
    const sessionId = useApp.getState().selectedId!;
    await stage.until(() => useApp.getState().sessions[sessionId]!.stream === "live", "对话读完");
    await then(stage, sessionId);
  },
});
const answered = (it: Talk) => {
  it.say("改好了，测试全部通过。");
  it.end();
};

export default [
  {
    title: "设置 · 外出连接",
    states: [
      tailscale("settings-tailscale-off", "Tailscale：没开局域网", "说明要先开启上面的局域网接入", {}),
      tailscale("settings-tailscale-unknown", "Tailscale：没检测到", "局域网开着，写着还没检测到地址", { lan: true }),
      tailscale("settings-tailscale-observed", "Tailscale：已检测到", "写着检测到地址，请在接收设备上验证", { lan: true, address: true }),
      tailscale("settings-tailscale-steps", "Tailscale 安装步骤", "展开三步安装说明、下载链接和重新检查", { lan: true, expanded: true }),
      tailscale("settings-tailscale-steps-ready", "两端装好后的步骤", "第一步换成“已装好可跳过”", { lan: true, address: true, expanded: true }),
      {
        id: "settings-direct-off", title: "辅助直连：未开启", look: "开关关着，下面说明它做什么、服务能看到什么", main: [AUTOSTART],
        async open(stage) {
          await away(stage, "checkbox", t("network.assist"));
          await stage.see(t("network.assistNote"));
        },
      },
      assist("settings-direct-connecting", "辅助直连：连接中", "开关打开，写着正在连接官方服务", "connecting", "network.assistConnecting"),
      assist("settings-direct-waiting", "辅助直连：等设备", "写着还没有支持它的已配对设备", "waiting", "network.assistWait"),
      assist("settings-direct-ready", "辅助直连：已就绪", "写着电脑已就绪，请在手机上测试", "online", "network.assistReady"),
      assist("settings-direct-unavailable", "辅助直连：服务不可用", "写着暂时不可用，不影响已有连接", "unavailable", "network.assistUnavailable"),
      {
        id: "settings-direct-failed", title: "辅助直连开启失败", look: "右下角提示没能开启，开关保持关闭", main: [AUTOSTART],
        setup: ({ on }) => on("SetDirectAssist", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
        async open(stage) {
          await away(stage, "checkbox", t("network.assist"));
          await stage.click("checkbox", t("network.assist"));
          await stage.see("磁盘空间不足");
        },
      },
      {
        id: "settings-relay-off", title: "中继：未开启", look: "开关关着，写明普通中转能做什么，下面是官方地址和“设置中继”", main: [AUTOSTART],
        async open(stage) {
          await showRelay(stage);
          await stage.find("button", t("relay.configure"));
        },
      },
      relayForm("settings-relay-form", "设置中继", "填中继域名，“完整中继”关着", () => t("relay.fullHint")),
      relayForm("settings-relay-form-full", "启用完整中继", "开关打开后多出密钥输入框和说明", () => t("relay.keyHint"), { full: true }),
      relayForm("settings-relay-form-saved", "更换中继设置", "域名已填好，密钥留空，说明写着“已保存”", () => t("relay.tokenSaved"), { saved: true }),
      relayForm("settings-relay-token-required", "完整中继没填密钥", "表单里红字要求填这个域名的密钥", () => t("relay.required"), { full: true, save: true }),
      relayForm("settings-relay-key-invalid", "密钥长度不对", "表单里红字要求填 32 位密钥", () => t("relay.invalidKey"), { full: true, key: "123456", save: true }),
      relayForm("settings-relay-invalid", "中继域名不对", "表单里红字给出域名的写法", () => t("relay.invalidDomain"), { domain: "relay example", save: true }),
      relayState("settings-relay-connecting", "中继正在连接", "地址旁有灰色的“正在连接”标签", { state: "connecting" }, () => t("relay.state.connecting")),
      {
        id: "settings-relay-unreachable", title: "中继一直连不上", look: "连了 10 秒还不行，下面出现红字让用户检查服务器", main: [AUTOSTART],
        setup: (stage) => relay(stage, { state: "connecting" }),
        async open(stage) {
          // 不让设计师干等。
          const wait = window.setTimeout;
          window.setTimeout = ((run: () => void, ms?: number) => wait(run, ms === 10_000 ? 200 : ms)) as typeof window.setTimeout;
          await showRelay(stage);
          await stage.see(t("relay.unreachable"));
        },
      },
      relayState("settings-relay-online", "普通中转", "官方地址旁绿色“已连接”，下面写普通中转", { url: DEFAULT_RELAY_URL, full: false, tier: "ordinary" }, () => t("relay.tier.ordinary")),
      relayState("settings-relay-online-full", "完整中转", "下面写完整中转和本月剩余流量", { full: true, tier: "full", keyStatus: "valid", remainingBytes: 1234.5 * 1048576 }, () => t("relay.tier.full")),
      keyProblem("settings-relay-key-rejected", "密钥无效", "已连接，写着密钥无效、当前用普通中转", "invalid"),
      keyProblem("settings-relay-key-disabled", "密钥停用或到期", "写着密钥已停用或到期、当前用普通中转", "disabled"),
      keyProblem("settings-relay-quota-exhausted", "本月额度用完", "写着额度用完、当前用普通中转", "exhausted"),
      stopped("settings-relay-stopped", "中继停下：密钥不对", "红色“已停下”，说明要重新填写，有“重试”按钮", "unauthorized"),
      stopped("settings-relay-stopped-denied", "中继停下：被拒绝", "红色“已停下”，说明去看服务器日志", "routeDenied"),
      stopped("settings-relay-stopped-version", "中继停下：版本不合", "红色“已停下”，说明两边都要更新", "unsupportedVersion"),
      stopped("settings-relay-stopped-replaced", "中继停下：被顶替", "红色“已停下”，说明另一份 Tenon 用了同样的身份", "replaced"),
      {
        id: "settings-relay-failed", title: "修改中继失败", look: "右下角提示没改成，开关保持原样", main: [AUTOSTART],
        setup(stage) {
          relay(stage);
          stage.on("SetRelay", { fail: "Internal", message: "磁盘空间不足，没能保存" });
        },
        async open(stage) {
          await showRelay(stage);
          await stage.click("checkbox", t("relay.allow"));
          await stage.see(t("relay.changeFailed"));
        },
      },
      {
        id: "settings-relay-failed-status", title: "查询中继失败", look: "右下角提示查不到状态，中继开关不能点",
        setup: ({ on }) => on("GetRelayStatus", { fail: "Internal", message: "读取 relay 设置时出错" }),
        async open(stage) {
          await showRelay(stage);
          await stage.see(t("relay.statusFailed"));
        },
      },
    ],
  },
  {
    title: "经普通中转连接",
    states: [
      ordinary("input-relay-no-attach", "中转下不能加附件", "拖进文件后提示普通中转不支持附件", "调整移动端首页", answered, async ({ find, drag, see }) => {
        drag(await find("textbox", t("composer.messageLabel")), [new File(["演示"], "首页.png", { type: "image/png" })], true);
        await see(t("attach.ordinary"));
      }),
      ordinary("thread-relay-approval", "审批内容显示不全", "审批卡写明看不全，只能拒绝", "清理旧的构建目录", (it) => {
        it.say("旧的构建目录还占着空间，删之前需要你确认。");
        it.approve({ tool: { command: "rm -rf build/ios build/android" } });
      }, async ({ until, see }, id) => {
        await until(() => useApp.getState().sessions[id]!.pendingRequests.length, "审批卡");
        updateSlice(id, (slice) => ({ ...slice, truncatedItems: slice.pendingRequests }));
        await see(t("relay.incomplete"));
      }),
      ordinary("thread-relay-clipped-output", "工具输出只显示首尾", "展开步骤看到工具输入，写明输出只有首尾", "跑一遍移动端测试", (it) => {
        const step: Partial<ToolItem> = { command: "pnpm test", outputTruncated: true, exitCode: 0, output: " ✓ login.test.ts (12)\n ✓ home.test.ts (8)\n…\n ✓ settings.test.ts (21)\n Tests  184 passed\n" };
        const tool = it.tool(step);
        setExpanded(it.id, `steps:${tool}`, true);
        setExpanded(it.id, tool, true);
        answered(it);
      }, async ({ see }) => {
        await see(t("relay.clipped"));
        await see(t("relay.input"));
      }),
      ordinary("thread-relay-earlier", "查看更早的消息", "对话顶部有“查看更早的消息”按钮，只读了最近一段", "修复启动白屏", answered, async ({ find }, id) => {
        updateSlice(id, (slice) => ({ ...slice, before: "earlier" }));
        await find("button", t("relay.earlier"));
      }),
      ordinary("thread-relay-unattended", "中转下不能开自动放行", "对话设置里开关灰掉，说明要直连或完整中转", "整理发布清单", answered, async ({ click, find, see }) => {
        await click("button", t("session.title"));
        await find("dialog", t("session.title"));
        await see(t("session.unattendedRelay"));
      }),
    ],
  },
] satisfies StateGroup[];
