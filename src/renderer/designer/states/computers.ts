// 设置里的“电脑与连接”和“更新”，添加、编辑、移除电脑和项目的弹窗。
import type { PeerGrant, PeerTarget, RelayStatus, StartUpdate, UpdateRecord, UpdateStatus } from "@tenonade/protocol";
import type { UpdateOutcome, UpdateState } from "../../../shared/bridge";
import type { MainReply } from "../../../shared/design";
import type { MessageKey } from "../../../shared/i18n";
import { t } from "../../i18n";
import { commandError, type MockDaemon } from "../../lib/mock/mock-daemon";
import { centerOf, encodeAvatar } from "../../lib/avatar-image";
import { MACBOOK } from "../../lib/mock/scenario";
import { useShell } from "../../state/shell";
import { LOCAL_HOST, updateHost, useApp } from "../../state/store";
import { drawPicture } from "../pictures";
import type { Stage } from "./kit/stage";
import type { DesignState, StateGroup } from "./kit/types";

// 没有添加的电脑。编号的长度要和真的一样，不然会被当成坏数据丢掉。
const STUDIO = "D".repeat(42) + "A";
const SERVER = "E".repeat(42) + "A";
const SELF = "C".repeat(42) + "A";
const INVITE = `tenon://pair?v=1&id=studio&pk=${STUDIO}&secret=AAECAwQFBgcICQoLDA0ODw&addr=127.0.0.1%3A43127`;
const RELAY = "wss://relay.example.com";
const TOKEN = "demo-token-".repeat(3);

const reveal = (node: Element) => node.scrollIntoView({ block: "center" });

/** 之后开始的、正好 from 毫秒的等待改成 to 毫秒。 */
function hurry(from: number, to: number): void {
  const wait = window.setTimeout;
  window.setTimeout = ((run: () => void, ms?: number) => wait(run, ms === from ? to : ms)) as typeof window.setTimeout;
}

// —— 接入 ——

/** 已经开机自启，不再出现那条建议。 */
const AUTOSTART: MainReply = { call: "backgroundGet", result: { keepRunning: true, autostart: true, tool: { installed: false, path: "~/.local/bin/tenon" } } };

function relay({ local }: Stage, change: Partial<RelayStatus> = {}): void {
  local["relay"] = { type: "RelayStatus", enabled: true, url: RELAY, state: "online", ...change };
  local["relayToken"] = TOKEN;
}

const relayStopped = (id: string, title: string, look: string, reason: NonNullable<RelayStatus["reason"]>): DesignState => ({
  id, title, look, main: [AUTOSTART],
  setup: (stage) => relay(stage, { state: "stopped", reason }),
  async open({ settings, see }) {
    settings("computers");
    await see(t(`relay.reason.${reason}`));
  },
});

/** 生成邀请，滚到二维码。 */
async function showOffer({ settings, click, find }: Stage): Promise<void> {
  settings("computers");
  await click("button", t("network.generate"));
  reveal(await find("img", t("host.qrLabel")));
}

/** 打开 relay 的表单，填好后保存。 */
async function saveRelay({ settings, click, fill }: Stage, open: "checkbox" | "button", url: string, token: string): Promise<void> {
  settings("computers");
  await click(open, t(open === "checkbox" ? "relay.allow" : "relay.edit"));
  await fill(t("relay.url"), url);
  if (token) await fill(t("relay.token"), token);
  await click("button", t("relay.save"));
}

// —— 电脑之间的交办 ——

/** 只允许它向本机交办，本机没有连接它。 */
const SOURCE = { state: "disabled", outboundEnabled: false, outboundRegistered: false } as const;

type Peer = Pick<PeerTarget, "peerId" | "name"> & Partial<PeerTarget> & { grant?: Partial<PeerGrant> };

/**
 * 本机登记过的电脑，默认在线、可以向它交办。grant 是它向本机交办的权限，没写就是没有。
 * 演示的后台服务没有这一块，这里照真的规则回应，开关和档位都能点。
 */
export function peers({ local, on }: Stage, ...list: Peer[]): void {
  local["options"].features!.peerBinding = true;
  const targets = new Map(list.map(({ grant: _grant, ...peer }): [string, PeerTarget] => [peer.peerId, {
    type: "PeerTarget", deviceId: peer.name, state: "online", outboundEnabled: true, outboundRegistered: true,
    features: { peerBinding: true, remoteDelegation: true, delegationSync: true, remoteAttention: true }, ...peer,
  }]));
  const grants = new Map(list.flatMap(({ peerId, grant }): [string, PeerGrant][] => grant ? [[peerId, {
    type: "PeerGrant", peerId, enabled: true, access: "full", projectOverrides: [], policyRevision: 0, ...grant,
  }]] : []));
  const grantOf = (peerId: string) => {
    const grant = grants.get(peerId);
    if (!grant) throw commandError("NotFound", "它不能向本机交办");
    return grant;
  };
  on("GetPeerIdentity", { result: { type: "PeerIdentity", peerId: SELF, deviceId: "dev-local", name: "本机" } });
  on("ListPeers", () => ({ type: "PeerList", peers: [...targets.values()] }));
  on("SetPeerEnabled", ({ peerId, enabled }) => {
    const next: PeerTarget = { ...targets.get(peerId)!, outboundEnabled: enabled, state: enabled ? "online" : "disabled" };
    targets.set(peerId, next);
    return next;
  });
  on("GetPeerGrant", ({ peerId }) => grantOf(peerId));
  on("SetPeerGrant", ({ type: _type, peerId, ...change }) => {
    const old = grantOf(peerId);
    const next = { ...old, ...change, policyRevision: old.policyRevision + 1 };
    grants.set(peerId, next);
    return next;
  });
  on("ForgetPeer", ({ peerId }) => {
    targets.delete(peerId);
    grants.delete(peerId);
    return { type: "Ok" };
  });
}

const macbook = { peerId: MACBOOK, name: "MacBook" };
const computer = ({ settings }: Stage, id = MACBOOK) => settings("computers", { section: "computers", kind: "computer", id });

// —— 弹窗 ——

/** 先点一下左栏。弹窗是直接打开的，之前没点过的话，关闭按钮上会有键盘的焦点框。 */
const tap = ({ click }: Stage) => click("button", t("sidebar.byFolder"));
/** 连上以后再断开，之前读到的内容还在。 */
async function lose({ link, until }: Stage, daemon: MockDaemon, id: string): Promise<void> {
  await until(() => useApp.getState().hosts[id]?.projects.length, "电脑连上");
  link(daemon, "unreachable");
  await until(() => useApp.getState().hosts[id]!.connection.status === "reconnecting", "断开");
}
async function addHost({ settings, click }: Stage): Promise<void> {
  settings("computers");
  await click("button", t("host.add"));
}
/** 要打开的对话在没有连接的电脑上。 */
const connectHost = (hostId: string, name: string, role: "source" | "target") => useApp.setState({ connectHost: { hostId, name, sessionId: "demo", role } });
async function pair(stage: Stage, link = INVITE): Promise<void> {
  const { fill, click } = stage;
  await addHost(stage);
  await fill(t("pair.label"), link);
  await click("button", t("host.pairSubmit"));
}
const browse = () => useShell.setState({ browsingHost: MACBOOK });
async function editComputer(stage: Stage): Promise<void> {
  computer(stage);
  await stage.click("button", t("display.editOf", macbook));
}
/** 编辑本机的 website 项目，换到一种头像。 */
async function editProject({ click }: Stage, kind: "text" | "icon" | "emoji" | "image"): Promise<void> {
  useShell.setState({ editing: { hostId: LOCAL_HOST, projectId: "p-site" } });
  await click("radio", t(`project.kind.${kind}`));
}
const photo = () => new File([drawPicture("website")], "website.png", { type: "image/png" });
async function removeProject(stage: Stage, projectId: string): Promise<void> {
  await tap(stage);
  useShell.setState({ removingProject: { hostId: LOCAL_HOST, projectId } });
}

// —— 更新 ——

const DIGEST = "+f635b8ccfa03";
const LATEST: Partial<UpdateState> = { latest: "0.2.1", newer: true };
const SSH = { [MACBOOK]: "demo@macbook.example.com" };

/** 主进程的回应：打开时是 0.2.0 正式版，检查之后变成 after。 */
function updates(after: Partial<UpdateState> = LATEST, before: Partial<UpdateState> = {}): MainReply[] {
  const state: UpdateState = { channel: "stable", current: "0.2.0" + DIGEST, newer: false, targets: SSH, ...before };
  return [
    { call: "updates", when: { action: "get" }, result: state },
    { call: "updates", when: { action: "check" }, result: { ...state, ...after } },
  ];
}
const UPDATES = updates();

/** 打开更新页，点“检查更新”，等到有结果。 */
async function check({ settings, click, find, until }: Stage): Promise<void> {
  settings("updates");
  await click("button", t("update.check"));
  const button = await find("button", t("update.check"));
  await until(() => !button.matches(":disabled"), "检查完");
}
/** 检查之后更新本机。 */
async function updateLocal(stage: Stage): Promise<void> {
  const { click, find } = stage;
  await check(stage);
  await click("button", t("update.apply"), { in: await find("main"), nth: 0 });
}
/** 检查之后更新 MacBook 的后台服务或 App。 */
async function updatePeer(stage: Stage, part: "service" | "app" = "service"): Promise<void> {
  const { click, find } = stage;
  await check(stage);
  const row = await find("group", t(`update.${part}`), { in: await find("group", "MacBook") });
  await click("button", t("update.apply"), { in: row });
}

/** 本机更新失败的一种原因。 */
const localError = (id: string, title: string, look: string, key: MessageKey): DesignState => ({
  id, title, look,
  // 切换语言后重新取。
  get main(): MainReply[] {
    const [get, found] = updates();
    return [get!, found!, { call: "updates", when: { action: "app" }, result: { ...found!.result as UpdateState, error: t(key) } }];
  },
  async open(stage) {
    await updateLocal(stage);
    await stage.see(t(key));
  },
});

/** 换掉一台电脑报告的版本。它写成了只读的，只能重新定义。 */
const setVersion = (daemon: MockDaemon, version: string, install: "app" | "standalone") =>
  Object.defineProperty(daemon["options"], "daemon", { value: { version, install }, configurable: true });

/** 经 SSH 更新得到的一种结果。成功时带上新版本。 */
const sshResult = (id: string, title: string, look: string, state: UpdateOutcome["state"], version?: string): DesignState => ({
  id, title, look,
  main: [...UPDATES, { call: "updates", when: { action: "daemon" }, result: { outcome: { state, version } } }],
  async open(stage) {
    await updatePeer(stage);
    await stage.see(t(`update.peer.${state}`, { target: SSH[MACBOOK]! }));
    if (!version) return;
    // 重新连上后是新版。
    setVersion(stage.host(), version, "standalone");
    stage.link(stage.host());
    await stage.until(() => useApp.getState().hosts[MACBOOK]!.daemon?.version === version, "新版连上");
  },
});

/**
 * 让 MacBook 能直接远程更新，装的是完整 App。点更新后停在 record，不写时对方查不到这次更新。
 * info 是查到的版本和不能更新的原因。
 */
function managed({ host, on }: Stage, record?: Partial<UpdateRecord>, info: Partial<UpdateStatus> = {}, install: "app" | "standalone" = "app"): void {
  const daemon = host();
  daemon["options"].features!.remoteUpdate = true;
  setVersion(daemon, "0.2.0" + DIGEST, install);
  let started: StartUpdate | undefined;
  const status = (updateId?: string): UpdateStatus => {
    const updated = started && (record?.result === "succeeded" || record?.result === "upToDate");
    return {
      type: "UpdateStatus", daemon: { version: (updated ? "0.2.1" : "0.2.0") + DIGEST, install }, app: { version: "0.2.0", running: true }, ...info,
      ...(updateId && started && record && { update: { updateId, component: started.component, targetVersion: started.targetVersion, updatedAt: Date.now(), ...record } }),
    };
  };
  on("StartUpdate", (command) => {
    started = command;
    return status(command.updateId);
  }, {}, daemon);
  on("GetUpdateStatus", ({ updateId }) => status(updateId), {}, daemon);
}

/** 点更新之后停在一种进度或结果上。 */
const remote = (id: string, title: string, look: string, record: Partial<UpdateRecord>, text: MessageKey, part?: "service" | "app"): DesignState => ({
  id, title, look, main: UPDATES,
  setup: (stage) => managed(stage, record),
  async open(stage) {
    await updatePeer(stage, part);
    await stage.see(t(text, { percent: 45 }));
  },
});
/** 对方不能在这里更新的一种原因。 */
const blocked = (id: string, title: string, look: string, text: MessageKey, info: Partial<UpdateStatus>): DesignState => ({
  id, title, look, main: UPDATES,
  setup: (stage) => managed(stage, undefined, info),
  async open(stage) {
    await check(stage);
    await stage.see(t(text));
  },
});
const blockedService = (blockedReason: string): Partial<UpdateStatus> => ({ daemon: { version: "0.2.0" + DIGEST, install: "app", blockedReason } });
const blockedApp = (blockedReason: string): Partial<UpdateStatus> => ({ app: { version: "0.2.0", running: true, blockedReason } });

export default [
  {
    title: "设置 · 电脑与连接",
    states: [
      {
        id: "settings-lan-off", title: "没有开启接入", look: "局域网和 relay 两个开关都关着，没有生成邀请的地方",
        async open({ settings, see }) {
          settings("computers");
          await see(t("relay.allow"));
        },
      },
      {
        id: "settings-lan-on-offer", title: "开启后可生成邀请", look: "局域网开关打开，下面多出安全说明和“生成邀请”",
        main: [AUTOSTART],
        setup: ({ local }) => { local["lanEnabled"] = true; },
        async open({ settings, find }) {
          settings("computers");
          await find("button", t("network.generate"));
        },
      },
      {
        id: "settings-autostart-hint", title: "建议打开开机自启", look: "开关下面多一行提示和“打开开机自启”按钮",
        setup: ({ local }) => { local["lanEnabled"] = true; },
        async open({ settings, find }) {
          settings("computers");
          await find("button", t("background.lanEnable"));
        },
      },
      {
        id: "settings-lan-failed", title: "端口被占用", look: "右下角提示局域网开关没打开，写明是哪个端口",
        setup: ({ on }) => on("SetLanEnabled", { fail: "LanListenFailed" }),
        async open({ settings, click, see }) {
          settings("computers");
          await click("checkbox", t("network.allow"));
          await see(t("network.changeFailed"));
        },
      },
      {
        id: "settings-lan-failed-save", title: "局域网设置没保存", look: "右下角提示没能保存，让用户检查磁盘空间和权限",
        setup: ({ on }) => on("SetLanEnabled", { fail: "LanConfigFailed" }),
        async open({ settings, click, see }) {
          settings("computers");
          await click("checkbox", t("network.allow"));
          await see(t("error.lanConfig"));
        },
      },
      {
        id: "settings-offer-qr", title: "邀请二维码（局域网）", look: "用法说明、二维码、链接、倒计时和复制按钮",
        main: [AUTOSTART],
        setup: ({ local }) => { local["lanEnabled"] = true; },
        open: showOffer,
      },
      {
        id: "settings-offer-qr-relay", title: "邀请二维码（relay）", look: "说明写经 relay 连接，多一行旧版要先升级",
        main: [AUTOSTART],
        setup: relay,
        open: showOffer,
      },
      {
        id: "settings-offer-qr-both", title: "邀请二维码（两种都开）", look: "说明写能直连就直连，否则经 relay",
        main: [AUTOSTART],
        setup(stage) {
          stage.local["lanEnabled"] = true;
          relay(stage);
        },
        open: showOffer,
      },
      {
        id: "settings-offer-copied", title: "邀请链接已复制", look: "按钮变成对勾和“已复制”",
        main: [AUTOSTART],
        setup({ local }) {
          local["lanEnabled"] = true;
          // 不动用户剪贴板里的内容。
          navigator.clipboard.writeText = async () => {};
        },
        async open(stage) {
          await showOffer(stage);
          await stage.click("button", t("host.copyLink"));
          await stage.see(t("host.copied"));
        },
      },
      {
        id: "settings-offer-expired", title: "邀请已过期", look: "二维码的位置只剩一行红字，让用户重新生成",
        main: [AUTOSTART],
        setup({ local, on }) {
          local["lanEnabled"] = true;
          on("CreatePairingOffer", { result: { type: "PairingOfferResult", link: INVITE, expiresAt: Date.now() - 1000 } });
        },
        async open({ settings, click, see }) {
          settings("computers");
          await click("button", t("network.generate"));
          await see(t("host.expired"));
        },
      },
      {
        id: "settings-offer-failed", title: "生成邀请失败", look: "右下角提示没能生成，写明原因",
        main: [AUTOSTART],
        setup({ local, on }) {
          local["lanEnabled"] = true;
          on("CreatePairingOffer", { fail: "NoLanAddress", message: "这台电脑没有连上网络，找不到可用的地址" });
        },
        async open({ settings, click, see }) {
          settings("computers");
          await click("button", t("network.generate"));
          await see(t("host.offerFailed"));
        },
      },
      {
        id: "settings-relay-form", title: "第一次填写 relay", look: "开关下面展开地址和令牌两个输入框，没填时不能保存",
        async open({ settings, click, see }) {
          settings("computers");
          await click("checkbox", t("relay.allow"));
          await see(t("relay.tokenNew"));
        },
      },
      {
        id: "settings-relay-form-saved", title: "更换 relay 设置", look: "地址已填好，令牌留空，说明写着“已保存”",
        main: [AUTOSTART],
        setup: relay,
        async open({ settings, click, see }) {
          settings("computers");
          await click("button", t("relay.edit"));
          await see(t("relay.tokenSaved"));
        },
      },
      {
        id: "settings-relay-form-changed", title: "改了 relay 地址", look: "地址一改，说明就换成要重新填写令牌",
        main: [AUTOSTART],
        setup: relay,
        async open({ settings, click, fill, see }) {
          settings("computers");
          await click("button", t("relay.edit"));
          await fill(t("relay.url"), "wss://relay-2.example.com");
          await see(t("relay.tokenChanged"));
        },
      },
      {
        id: "settings-relay-invalid", title: "relay 地址或令牌不对", look: "表单里红字说明地址和令牌的格式",
        async open(stage) {
          await saveRelay(stage, "checkbox", "http://relay.example.com", "123456");
          await stage.see(t("relay.invalid"));
        },
      },
      {
        id: "settings-relay-token-required", title: "换地址没填令牌", look: "表单里红字提示需要填写访问令牌",
        main: [AUTOSTART],
        setup: relay,
        async open(stage) {
          await saveRelay(stage, "button", "wss://relay-2.example.com", "");
          await stage.see(t("error.relayToken"));
        },
      },
      {
        id: "settings-relay-connecting", title: "relay 正在连接", look: "地址旁有灰色的“正在连接”标签",
        main: [AUTOSTART],
        setup: (stage) => relay(stage, { state: "connecting" }),
        async open({ settings, see }) {
          // 停在 10 秒之内的样子。
          hurry(10_000, 3_600_000);
          settings("computers");
          await see(t("relay.state.connecting"));
        },
      },
      {
        id: "settings-relay-unreachable", title: "relay 一直连不上", look: "连了 10 秒还不行，下面出现红字让用户检查服务器",
        main: [AUTOSTART],
        setup: (stage) => relay(stage, { state: "connecting" }),
        async open({ settings, see }) {
          hurry(10_000, 0);
          settings("computers");
          await see(t("relay.unreachable"));
        },
      },
      {
        id: "settings-relay-online", title: "relay 已连接", look: "地址旁有绿色的“已连接”标签",
        main: [AUTOSTART],
        setup: relay,
        async open({ settings, see }) {
          settings("computers");
          await see(t("relay.state.online"));
        },
      },
      relayStopped("settings-relay-stopped", "relay 停下：令牌不对", "红色“已停下”，说明要重新填令牌，有“重试”按钮", "unauthorized"),
      relayStopped("settings-relay-stopped-denied", "relay 停下：被拒绝", "红色“已停下”，说明去看服务器日志", "routeDenied"),
      relayStopped("settings-relay-stopped-version", "relay 停下：版本不合", "红色“已停下”，说明两边都要更新", "unsupportedVersion"),
      relayStopped("settings-relay-stopped-replaced", "relay 停下：被顶替", "红色“已停下”，说明另一份 Tenon 用了同样的身份", "replaced"),
      {
        id: "settings-relay-failed", title: "修改 relay 失败", look: "右下角提示没改成，开关保持原样",
        main: [AUTOSTART],
        setup(stage) {
          relay(stage);
          stage.on("SetRelay", { fail: "Internal", message: "磁盘空间不足，没能保存" });
        },
        async open({ settings, click, see }) {
          settings("computers");
          await click("checkbox", t("relay.allow"));
          await see(t("relay.changeFailed"));
        },
      },
      {
        id: "settings-relay-failed-status", title: "查询 relay 失败", look: "右下角提示查不到状态，relay 开关不能点",
        setup: ({ on }) => on("GetRelayStatus", { fail: "Internal", message: "读取 relay 设置时出错" }),
        async open({ settings, see }) {
          settings("computers");
          await see(t("relay.statusFailed"));
        },
      },
      {
        id: "settings-computers-online", title: "电脑在线", look: "列表里一台电脑，写着“直连”和绿色“在线”",
        async open({ settings, find }) {
          settings("computers");
          await find("button", new RegExp(`MacBook.*${t("peer.state.online")}`));
        },
      },
      {
        id: "settings-computers-offline", title: "电脑离线", look: "右侧灰色“离线”，名称下面写连不上的原因",
        setup: ({ link, host }) => link(host(), "unreachable"),
        async open({ settings, see }) {
          settings("computers");
          await see(t("main.dial.unreachable"));
        },
      },
      {
        id: "settings-computers-route", title: "直连和经 relay", look: "三台电脑，名称下面分别写着直连或经 relay", mode: "many",
        async open({ settings, see }) {
          updateHost("studio", { route: "relay" });
          settings("computers");
          await see(t("host.via.relay"));
        },
      },
      {
        id: "settings-computers-revoked", title: "需要重新配对", look: "对方取消信任后，右侧变成红色“需要重新配对”",
        setup: ({ link, host }) => link(host(), "rejected"),
        async open({ settings, see }) {
          settings("computers");
          await see(t("network.revokedBadge"));
        },
      },
      {
        id: "settings-computers-inbound-summary", title: "列表里的交办权限", look: "名称下面写能不能向本机交办、到哪一档，或交办不了的原因",
        setup: (stage) => peers(stage, { ...macbook, grant: {} }, { peerId: STUDIO, name: "studio", ...SOURCE, grant: { enabled: false } }, { peerId: SERVER, name: "build-server", state: "offline" }),
        async open({ settings, see }) {
          settings("computers");
          await see(t("network.sourceDenied"));
        },
      },
      {
        id: "settings-computers-source-only", title: "只向本机交办的电脑", look: "本机没连接它，右侧标着“仅来源”",
        setup: (stage) => peers(stage, macbook, { peerId: STUDIO, name: "studio", ...SOURCE, grant: { access: "collaborate" } }),
        async open({ settings, see }) {
          settings("computers");
          await see(t("network.sourceOnly"));
        },
      },
      {
        id: "settings-computers-not-connected", title: "登记过但没连接", look: "右侧标着灰色“未连接”，不写离线",
        setup: (stage) => peers(stage, macbook, { peerId: SERVER, name: "build-server" }),
        async open({ settings, see }) {
          settings("computers");
          await see(t("network.notConnected"));
        },
      },
      {
        id: "settings-computers-empty", title: "还没连接其他电脑", look: "“已连接的电脑”里只有一句空提示", mode: "fresh",
        async open({ settings, see }) {
          settings("computers");
          await see(t("network.noConnected"));
        },
      },
      {
        id: "settings-clients-list", title: "能访问本机的设备", look: "每台设备写着配对日期，右侧是“撤销”",
        setup({ local }) {
          const [client] = local["trustedClients"];
          local["trustedClients"] = ["iPhone", "MacBook", "iPad"].map((name, index) => ({ ...client!, clientId: name, name, pairedAt: Date.now() - index * 9 * 86_400_000 }));
        },
        async open({ settings, find }) {
          settings("computers");
          reveal(await find("list", t("network.clients")));
        },
      },
      {
        id: "settings-clients-empty", title: "没有设备能访问", look: "“能访问这台的设备”里只有一句空提示",
        setup: ({ local }) => { local["trustedClients"] = []; },
        async open({ settings, see }) {
          settings("computers");
          await see(t("network.noClients"));
        },
      },
      {
        id: "settings-clients-revoke-confirm", title: "确认撤销访问", look: "弹窗说明会立即断开，红色按钮确认",
        async open({ settings, click, see }) {
          settings("computers");
          await click("button", t("network.revokeOf", { name: "Demo tablet" }));
          await see(t("network.revokeDesc"));
        },
      },
      {
        id: "settings-clients-failed", title: "读取设备失败", look: "右下角提示读取失败，设备那一栏是空的",
        setup: ({ on }) => on("ListTrustedClients", { fail: "Internal", message: "读取设备列表时出错" }),
        async open({ settings, see }) {
          settings("computers");
          await see(t("network.readClientsFailed"));
        },
      },
      {
        id: "settings-clients-failed-revoke", title: "撤销设备失败", look: "右下角提示撤销失败，设备还在列表里",
        setup: ({ on }) => on("RevokeTrustedClient", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
        async open({ settings, click, find, see }) {
          settings("computers");
          await click("button", t("network.revokeOf", { name: "Demo tablet" }));
          await click("button", t("network.revoke"), { in: await find("dialog") });
          await see(t("network.revokeFailed"));
        },
      },
      {
        id: "settings-computer-grant-read-failed", title: "读取交办权限失败", look: "右下角提示读取失败，列表里不写交办权限",
        setup(stage) {
          peers(stage, { ...macbook, grant: {} });
          stage.on("GetPeerGrant", { fail: "Internal", message: "读取权限设置时出错" });
        },
        async open({ settings, see }) {
          settings("computers");
          await see(t("peer.readGrantFailed"));
        },
      },
      {
        id: "settings-need-connection", title: "没连上后台服务", look: "整页只有一句“还没连上 Tenon 的后台服务”",
        async open({ link, local, settings, see }) {
          link(local, "connecting");
          settings("computers");
          await see(t("peer.needsConnection"));
        },
      },
    ],
  },
  {
    title: "设置 · 单台电脑",
    states: [
      {
        id: "settings-computer-detail", title: "电脑详情", look: "名称和状态、连接状态、“向此电脑交办”开关、移除连接",
        setup: (stage) => peers(stage, macbook),
        async open(stage) {
          computer(stage);
          await stage.see(t("peer.outbound"));
        },
      },
      {
        id: "settings-computer-outbound", title: "没开向它交办", look: "“向此电脑交办”关着",
        setup: (stage) => peers(stage, { ...macbook, outboundEnabled: false, state: "disabled" }),
        async open(stage) {
          computer(stage);
          await stage.see(t("peer.outbound"));
        },
      },
      {
        id: "settings-computer-outbound-denied", title: "对方没允许交办", look: "开关开着，下面红字说明去对方电脑上允许",
        setup: (stage) => peers(stage, { ...macbook, state: "error", error: "RemoteDelegationDisabled" }),
        async open(stage) {
          computer(stage);
          await stage.see(t("peer.problem.notGranted"));
        },
      },
      {
        id: "settings-computer-outbound-only", title: "登记过但没连接", look: "说明本机没连接它，交办开关还在，下面红字写它离线",
        setup: (stage) => peers(stage, { peerId: SERVER, name: "build-server", state: "offline" }),
        async open(stage) {
          computer(stage, SERVER);
          await stage.see(t("network.notConnectedDetail"));
        },
      },
      {
        id: "settings-computer-outbound-unpaired", title: "要先连接才能交办", look: "打开交办失败，红字让用户先在这里添加它",
        setup(stage) {
          peers(stage, { peerId: SERVER, name: "build-server", state: "disabled", outboundEnabled: false, outboundRegistered: undefined });
          stage.on("SetPeerEnabled", { fail: "NotFound" });
        },
        async open(stage) {
          const { click, see } = stage;
          computer(stage, SERVER);
          await click("checkbox", t("peer.outbound"));
          await see(t("peer.notPairedBack"));
        },
      },
      {
        id: "settings-computer-peer-upgrade", title: "本机要先升级", look: "连接状态下面写着更新后才能经 relay 交办",
        async open(stage) {
          updateHost(MACBOOK, { route: "relay", peerNeedsUpgrade: true });
          computer(stage);
          await stage.see(t("host.peerUpgradeDetail"));
        },
      },
      {
        id: "settings-computer-inbound", title: "它能向本机交办", look: "开关下面有完全、协作、只读三档和各自的说明",
        setup: (stage) => peers(stage, { ...macbook, grant: { access: "collaborate" } }),
        async open(stage) {
          const { find } = stage;
          computer(stage);
          reveal(await find("radiogroup", t("peer.levelGroup")));
        },
      },
      {
        id: "settings-computer-full-risk", title: "完全档的风险提示", look: "选“完全”后，下面出现黄色的风险说明",
        setup: (stage) => peers(stage, { ...macbook, grant: {} }),
        async open(stage) {
          const { find, see } = stage;
          computer(stage);
          await see(t("peer.risk"));
          reveal(await find("radiogroup", t("peer.levelGroup")));
        },
      },
      {
        id: "settings-computer-project-override", title: "按项目调低权限", look: "每个项目一行下拉，有的跟随上面，有的调低了",
        setup: (stage) => peers(stage, { ...macbook, grant: { projectOverrides: [{ projectId: "p-tenon", access: "collaborate" }, { projectId: "p-site", access: "read-only" }] } }),
        async open(stage) {
          const { find } = stage;
          computer(stage);
          reveal(await find("combobox", t("peer.projectGrant", { name: "tenon" })));
        },
      },
      {
        id: "settings-computer-inbound-off", title: "不让它向本机交办", look: "开关关着，下面的档位都收起来",
        setup: (stage) => peers(stage, { ...macbook, grant: { enabled: false } }),
        async open(stage) {
          const { find } = stage;
          computer(stage);
          reveal(await find("checkbox", t("peer.inbound", macbook)));
        },
      },
      {
        id: "settings-computer-source-only", title: "只向本机交办的电脑", look: "说明本机没连接它，给出“添加电脑”，没有移除",
        setup: (stage) => peers(stage, { peerId: STUDIO, name: "studio", ...SOURCE, grant: { access: "collaborate" } }),
        async open(stage) {
          computer(stage, STUDIO);
          await stage.see(t("network.notConnectedDetail"));
        },
      },
      {
        id: "settings-computer-grant-failed", title: "修改交办权限失败", look: "右下角提示没改成，档位保持原样",
        setup(stage) {
          peers(stage, { ...macbook, grant: { access: "collaborate" } });
          stage.on("SetPeerGrant", { fail: "Internal", message: "磁盘空间不足，没能保存" });
        },
        async open(stage) {
          const { click, see } = stage;
          computer(stage);
          await click("radio", t("peer.access.full"));
          await see(t("peer.changeFailed"));
        },
      },
      {
        id: "settings-computer-revoked", title: "对方取消了信任", look: "红色标签，右侧是“重新配对”主按钮",
        setup: ({ link, host }) => link(host(), "rejected"),
        async open(stage) {
          computer(stage);
          await stage.find("button", t("network.pairAgain"));
        },
      },
      {
        id: "settings-pair-again-dialog", title: "重新配对", look: "弹窗说明去对方电脑上生成邀请，粘贴到这里",
        setup: ({ link, host }) => link(host(), "rejected"),
        async open(stage) {
          const { click, see } = stage;
          computer(stage);
          await click("button", t("network.pairAgain"));
          await see(t("network.pairAgainDesc", macbook));
        },
      },
      {
        id: "settings-pair-again-wrong", title: "重新配对连错电脑", look: "表单里红字写明连上的是另一台",
        setup: ({ link, host }) => link(host(), "rejected"),
        async open(stage) {
          const { click, fill, see } = stage;
          computer(stage);
          await click("button", t("network.pairAgain"));
          await fill(t("pair.label"), INVITE);
          await click("button", t("host.pairSubmit"));
          await see(t("error.wrongHostDetail", { connected: "studio", expected: "MacBook" }));
        },
      },
      {
        id: "settings-computer-remove-confirm", title: "确认移除电脑", look: "弹窗说明移除后会怎样，红色按钮确认",
        setup: (stage) => peers(stage, macbook),
        async open(stage) {
          const { click, find } = stage;
          computer(stage);
          await click("button", t("host.removeTitle", macbook));
          await find("button", t("host.remove"));
        },
      },
      {
        id: "settings-computer-remove-keeps", title: "移除后仍能交办", look: "弹窗多一段：它向本机交办的权限会保留",
        setup: (stage) => peers(stage, { ...macbook, grant: {} }),
        async open(stage) {
          const { click, find, see } = stage;
          computer(stage);
          await click("button", t("host.removeTitle", macbook));
          await find("dialog");
          await see(t("network.removeKeepsInbound"));
        },
      },
      {
        id: "settings-computer-remove-forget", title: "移除登记过的电脑", look: "没连接的电脑，弹窗说明双方的交办会一起取消",
        setup: (stage) => peers(stage, { peerId: SERVER, name: "build-server" }),
        async open(stage) {
          const { click, find } = stage;
          computer(stage, SERVER);
          await click("button", t("host.removeTitle", { name: "build-server" }));
          await find("button", t("host.remove"));
        },
      },
      {
        id: "settings-computer-remove-failed", title: "移除电脑失败", look: "右下角提示移除失败，确认弹窗还开着",
        setup(stage) {
          peers(stage, macbook);
          stage.on("ForgetPeer", { fail: "Internal", message: "磁盘空间不足，没能保存" });
        },
        async open(stage) {
          const { click, see } = stage;
          // 演示时移除不经过后台服务，换回真的流程。
          useApp.setState({ mock: false });
          computer(stage);
          await click("button", t("host.removeTitle", macbook));
          await click("button", t("host.remove"));
          await see(t("host.removeFailed"));
        },
      },
    ],
  },
  {
    title: "添加电脑",
    states: [
      {
        id: "settings-add-host", title: "添加电脑", look: "弹窗里粘贴邀请的输入框，没填时按钮不能点",
        async open(stage) {
          await addHost(stage);
          await stage.find("textbox", t("pair.label"));
        },
      },
      {
        id: "settings-add-host-shown", title: "显示邀请内容", look: "点了眼睛按钮，粘贴的链接能看见，按钮可以点",
        async open(stage) {
          const { fill, click, find } = stage;
          await addHost(stage);
          await fill(t("pair.label"), INVITE);
          await click("button", t("pair.show"));
          await find("button", t("pair.hide"));
        },
      },
      {
        id: "settings-add-host-error", title: "邀请格式不对", look: "输入框下面红字说明这不是有效的邀请",
        async open(stage) {
          await pair(stage, "https://example.com/invite");
          await stage.see(t("main.invalidLink"));
        },
      },
      {
        id: "settings-add-host-expired", title: "邀请已失效", look: "输入框下面红字说明邀请过期，要重新生成",
        get main(): MainReply[] { return [{ call: "hostsPair", result: { ok: false, error: t("main.pairingExpired") } }]; },
        async open(stage) {
          // 演示时配对不经过主进程，换回真的流程。
          useApp.setState({ mock: false });
          await pair(stage);
          await stage.see(t("main.pairingExpired"));
        },
      },
      {
        id: "settings-add-host-busy", title: "正在配对", look: "按钮转圈写着“正在配对…”，输入框不能改",
        main: [{ call: "hostsPair", hang: true }],
        async open(stage) {
          // 演示时配对不经过主进程，换回真的流程。
          useApp.setState({ mock: false });
          await pair(stage);
          await stage.see(t("pair.busy"));
        },
      },
    ],
  },
  {
    title: "打开另一台电脑的对话",
    states: [
      {
        id: "settings-connect-host", title: "要先连接那台电脑", look: "弹窗说明任务在那台电脑上，三步引导加邀请输入框",
        async open(stage) {
          await stage.chat("跨机委派（卡片状态）");
          await tap(stage);
          connectHost(STUDIO, "studio", "target");
          await stage.find("button", t("connectHost.submit"));
        },
      },
      {
        id: "settings-connect-host-source", title: "要先连接发起的电脑", look: "同样的弹窗，说明变成对话是从那台电脑发起的",
        async open(stage) {
          await stage.chat("受托：真机安装测试");
          await tap(stage);
          connectHost(STUDIO, "studio", "source");
          await stage.find("button", t("connectHost.submit"));
        },
      },
      {
        id: "settings-connect-wrong-host", title: "邀请连到了别的电脑", look: "右上提示连错了，写明连上的和要连的是哪台",
        async open({ chat, fill, click, see }) {
          await chat("跨机委派（卡片状态）");
          connectHost(SERVER, "build-server", "target");
          await fill(t("pair.label"), INVITE);
          await click("button", t("connectHost.submit"));
          await see(t("error.wrongHostDetail", { connected: "studio", expected: "build-server" }));
        },
      },
    ],
  },
  {
    title: "左栏 · 远程连接菜单",
    states: [
      {
        id: "settings-hosts-menu-status", title: "各电脑的状态", look: "每行末尾写着在做几件、连接中、离线或直连", mode: "many",
        setup: ({ link, host }) => link(host("studio"), "connecting"),
        async open(stage) {
          const { host, click, see } = stage;
          await lose(stage, host("build-server"), "build-server");
          await click("button", t("hosts.title", { shown: 4, total: 4 }));
          await see(t("peer.state.offline"));
        },
      },
      {
        id: "settings-hosts-menu-local-failed", title: "本机没能启动", look: "本机那一行末尾写着“没能启动”",
        async open({ link, local, click, see }) {
          link(local, "unreachable");
          await click("button", t("hosts.title", { shown: 2, total: 2 }));
          await see(t("hosts.notStarted"));
        },
      },
      {
        id: "settings-hosts-menu-hidden-needs", title: "没显示的电脑有事", look: "图标有黄点，没勾选的 MacBook 写着几件需要你",
        async open({ click, see }) {
          useShell.setState({ hiddenHosts: [MACBOOK] });
          await click("button", t("hosts.title", { shown: 1, total: 2 }));
          await see(t("needs.count", { count: 1 }));
        },
      },
    ],
  },
  {
    title: "插件和用量页 · 电脑选择",
    states: [
      {
        id: "settings-host-picker", title: "选择看哪台电脑", look: "标题右侧的下拉打开着，离线的电脑标着“离线”",
        async open(stage) {
          const { page, find, click, see } = stage;
          await lose(stage, stage.host(), MACBOOK);
          page("plugins");
          await find("heading", t("pages.plugins"));
          await click("button", new RegExp(`^${t("input.computer", { name: "" })}`));
          await see(t("peer.state.offline"));
        },
      },
    ],
  },
  {
    title: "在其他电脑上添加项目",
    states: [
      {
        id: "settings-dir-list", title: "浏览文件夹", look: "当前路径、上一级和文件夹列表，Git 仓库有标记",
        async open({ click, see }) {
          browse();
          await click("button", "Developer");
          await see(t("directory.git"));
        },
      },
      {
        id: "settings-dir-loading", title: "正在读取文件夹", look: "右上转圈，原来的列表变淡，添加按钮不能点",
        setup: ({ on }) => on("ListDirectory", { hang: true }, { path: "/Users/demo/Developer" }),
        async open({ click, find }) {
          browse();
          await click("button", "Developer");
          await find("status", t("directory.loading"));
        },
      },
      {
        id: "settings-dir-empty", title: "里面没有文件夹", look: "列表中间一句空提示，仍可添加当前文件夹",
        async open({ click, see }) {
          browse();
          await click("button", "Documents");
          await see(t("directory.empty"));
        },
      },
      {
        id: "settings-dir-error", title: "读取文件夹失败", look: "列表的位置是红字原因和“重试”，添加按钮不能点",
        setup: ({ on }) => on("ListDirectory", { fail: "Internal", message: "没有权限读取这个文件夹" }, { path: "/Users/demo/Documents" }),
        async open({ click, find }) {
          browse();
          await click("button", "Documents");
          await find("button", t("directory.retry"));
        },
      },
      {
        id: "settings-dir-add-failed", title: "添加文件夹失败", look: "列表下面红字写明原因，按钮可以再点",
        setup: ({ on }) => on("AddProject", { fail: "Internal", message: "磁盘空间不足，没能保存" }),
        async open({ click, see }) {
          browse();
          await click("button", "Developer");
          await see(t("directory.git"));
          await click("button", t("directory.add"));
          await see("磁盘空间不足");
        },
      },
    ],
  },
  {
    title: "编辑电脑",
    states: [
      {
        id: "settings-display-computer", title: "改电脑名称和图标", look: "名称、图标和表情，选了内置图标后多一行颜色",
        async open(stage) {
          const { click, find } = stage;
          await editComputer(stage);
          await click("button", t("display.icon.laptop"));
          await click("button", t("display.color.blue"), { in: await find("group", t("display.color")) });
        },
      },
      {
        id: "settings-display-locked", title: "电脑离线不能改", look: "弹窗顶部黄条说明离线，下面都不能改",
        setup: ({ link, host }) => link(host(), "unreachable"),
        async open(stage) {
          const { see } = stage;
          await editComputer(stage);
          await see(t("display.offline"));
        },
      },
      {
        id: "settings-display-locked-unsupported", title: "版本旧不能改", look: "弹窗顶部黄条说明要先更新，下面都不能改",
        setup: ({ host }) => { host()["options"].features!.displaySettings = false; },
        async open(stage) {
          const { see } = stage;
          await editComputer(stage);
          await see(t("display.unsupported"));
        },
      },
      {
        id: "settings-display-failed", title: "保存失败", look: "红字写明原因，改的内容恢复成原来的",
        setup: ({ on }) => on("UpdateDevice", { fail: "Internal", message: "磁盘空间不足。" }),
        async open(stage) {
          const { fill, click, see } = stage;
          await editComputer(stage);
          await fill(t("display.name"), "我的笔记本");
          await click("button", t("display.save"));
          await see("磁盘空间不足");
        },
      },
    ],
  },
  {
    title: "编辑项目",
    states: [
      {
        id: "settings-project-edit", title: "文字头像", look: "头像大图、名称，四种头像样式和背景色",
        async open(stage) {
          await editProject(stage, "text");
          await stage.fill(t("project.text"), "官网");
        },
      },
      {
        id: "settings-project-edit-icon", title: "图标头像", look: "图标格子，选中的有蓝框，大图跟着变",
        async open(stage) {
          const { click } = stage;
          await editProject(stage, "icon");
          await click("button", t("display.icon.rocket"));
        },
      },
      {
        id: "settings-project-edit-emoji", title: "表情头像", look: "表情格子，下面可以输入别的表情",
        async open(stage) {
          await editProject(stage, "emoji");
          await stage.click("button", "🎨");
        },
      },
      {
        id: "settings-project-image", title: "还没选图片", look: "虚线框提示选择或拖入图片，保存不能点",
        open: (stage) => editProject(stage, "image"),
      },
      {
        id: "settings-project-image-crop", title: "裁剪图片", look: "裁剪框、缩放滑杆和压缩后的大小，大图跟着变",
        async open(stage) {
          await editProject(stage, "image");
          stage.drag(await stage.find("dialog"), [photo()], true);
          await stage.see("KB");
        },
      },
      {
        id: "settings-project-image-saved", title: "已有图片头像", look: "大图是现在的头像，虚线框里写着“更换图片”",
        async open(stage) {
          const { local, find, until } = stage;
          const image = await createImageBitmap(photo());
          const { data } = await encodeAvatar(image, centerOf(image));
          local.updateProject({ projectId: "p-site", avatar: { type: "image", data } });
          await until(() => Object.keys(useApp.getState().hosts[LOCAL_HOST]!.avatars).length, "头像图片");
          await editProject(stage, "image");
          await find("button", new RegExp(t("project.changeImage")));
        },
      },
      {
        id: "settings-project-image-bad", title: "选的不是图片", look: "虚线框下面红字说明要选哪些格式",
        async open(stage) {
          await editProject(stage, "image");
          stage.drag(await stage.find("dialog"), [new File(["笔记"], "笔记.txt", { type: "text/plain" })], true);
          await stage.see(t("avatar.notImage"));
        },
      },
      {
        id: "settings-project-image-bad-unreadable", title: "读不出图片", look: "虚线框下面红字建议换一张或换格式",
        async open(stage) {
          await editProject(stage, "image");
          stage.drag(await stage.find("dialog"), [new File(["照片"], "照片.heic", { type: "image/heic" })], true);
          await stage.see(t("avatar.unreadable"));
        },
      },
      {
        id: "settings-project-outdated", title: "对方版本旧", look: "头像只有图标和表情两种，底部说明更新后才有别的",
        async open(stage) {
          await tap(stage);
          useShell.setState({ editing: { hostId: MACBOOK, projectId: "p-tenon" } });
          await stage.see(t("project.outdated"));
        },
      },
      {
        id: "settings-project-locked-failed", title: "电脑离线不能改", look: "顶部黄条说明离线，下面都不能改",
        async open(stage) {
          await lose(stage, stage.host(), MACBOOK);
          await tap(stage);
          useShell.setState({ editing: { hostId: MACBOOK, projectId: "p-tenon" } });
          await stage.see(t("display.offline"));
        },
      },
      {
        id: "settings-project-locked-failed-save", title: "保存失败", look: "底部红字写明原因，改的内容恢复成原来的",
        setup: ({ on }) => on("UpdateProject", { fail: "Internal", message: "磁盘空间不足。" }),
        async open(stage) {
          const { click, see } = stage;
          await editProject(stage, "icon");
          await click("button", t("display.icon.rocket"));
          await click("button", t("display.save"));
          await see("磁盘空间不足");
        },
      },
    ],
  },
  {
    title: "移除项目",
    states: [
      {
        id: "settings-project-remove", title: "确认移除项目", look: "说明不会删文件，写着项目路径，红色按钮确认",
        async open(stage) {
          await removeProject(stage, "p-tenon-ui");
          await stage.find("button", t("project.remove"));
        },
      },
      {
        id: "settings-project-remove-domo", title: "有 Domo 负责的项目", look: "多一行，写明哪个 Domo 将不再负责它",
        async open(stage) {
          await removeProject(stage, "p-site");
          await stage.see(/Domo .*不再负责/);
        },
      },
      {
        id: "settings-project-remove-busy", title: "有任务不能移除", look: "弹窗里红字写明是哪个对话还没停下",
        async open(stage) {
          await removeProject(stage, "p-site");
          await stage.click("button", t("project.remove"));
          await stage.see("再移除项目");
        },
      },
    ],
  },
  {
    title: "设置 · 更新",
    states: [
      {
        id: "settings-update-available", title: "本机有新版本", look: "写着当前版本和最新版本，右侧是“更新”按钮", main: UPDATES,
        open: check,
      },
      {
        id: "settings-update-latest", title: "本机已是最新", look: "版本后面写着“已是最新版本”，没有按钮",
        main: updates({ latest: "0.2.0" }),
        async open(stage) {
          await check(stage);
          await stage.see(t("update.upToDate"));
        },
      },
      {
        id: "settings-update-checking", title: "正在检查更新", look: "本机下面写着“正在查询…”，按钮和通道不能点",
        main: [...UPDATES, { call: "updates", when: { action: "check" }, hang: true }],
        async open({ settings, click, see }) {
          settings("updates");
          await click("button", t("update.check"));
          await see(t("update.checking"));
        },
      },
      {
        id: "settings-update-unchecked", title: "换通道后还没查询", look: "通道下面提示点“检查更新”看有没有新版本",
        main: updates(LATEST, { channel: "beta" }),
        async open({ settings, see }) {
          settings("updates");
          await see(t("update.unchecked", { channel: t("update.beta") }));
        },
      },
      {
        id: "settings-update-downloading", title: "正在下载本机更新", look: "写着下载进度，按钮不可点",
        main: [...UPDATES, { call: "updates", when: { action: "app" }, progress: 45, hang: true }],
        async open(stage) {
          await updateLocal(stage);
          await stage.see(t("update.progress", { percent: 45 }));
        },
      },
      {
        id: "settings-update-installing", title: "正在安装本机更新", look: "写着“正在更新…”，没有百分比",
        main: [...UPDATES, { call: "updates", when: { action: "app" }, hang: true }],
        async open(stage) {
          await updateLocal(stage);
          await stage.see(t("update.running"));
        },
      },
      {
        id: "settings-update-empty", title: "通道里没有版本", look: "本机下面写着这个通道暂无可用版本",
        get main() { return updates({ message: t("update.empty") }); },
        async open(stage) {
          await check(stage);
          await stage.see(t("update.empty"));
        },
      },
      localError("settings-update-local-error", "下载失败", "本机下面红字让用户检查网络", "update.download"),
      localError("settings-update-local-error-stalled", "下载停住了", "红字说明长时间没有收到数据", "update.stalled"),
      localError("settings-update-local-error-location", "安装位置不对", "红字说明要装到“应用程序”文件夹", "update.location"),
      localError("settings-update-local-error-signature", "签名没通过", "红字说明 App 签名校验失败，已取消", "update.signature"),
      localError("settings-update-local-error-checksum", "文件校验没通过", "红字说明下载的文件不对，已取消", "update.checksum"),
      localError("settings-update-local-error-invalid", "更新信息变了", "红字让用户重新检查更新", "update.invalid"),
      {
        id: "settings-update-dev-build", title: "本机是开发版", look: "当前版本后面标着“开发版”",
        main: updates(LATEST, { current: "0.2.0" }),
        open: check,
      },
      {
        id: "settings-update-service-version", title: "后台服务版本不同", look: "本机那一行多写一段后台服务的版本", main: UPDATES,
        setup: ({ local }) => { local["options"].daemon = { version: "0.1.9" + DIGEST, install: "app" }; },
        async open(stage) {
          await check(stage);
          await stage.see("0.1.9");
        },
      },
      {
        id: "settings-update-no-others", title: "没有其他电脑", look: "只有“这台电脑”，没有“其他电脑”一段", mode: "fresh", main: UPDATES,
        open: check,
      },
      {
        id: "settings-update-managed", title: "三种电脑的更新方式", look: "build-server 能直接更新，studio 要先在那边更新，MacBook 经 SSH", mode: "many", main: UPDATES,
        async open(stage) {
          await check(stage);
          reveal(await stage.find("group", "build-server"));
        },
      },
      {
        id: "settings-update-managed-app", title: "后台服务和 App 分开更新", look: "MacBook 下面两行，各有自己的版本和按钮", main: UPDATES,
        setup: managed,
        async open(stage) {
          await check(stage);
          await stage.see(t("update.app"));
        },
      },
      {
        id: "settings-update-remote-starting", title: "远程更新：正在开始", look: "后台服务那一行写着“正在开始…”", main: UPDATES,
        setup(stage) {
          managed(stage);
          stage.on("StartUpdate", { hang: true });
        },
        async open(stage) {
          await updatePeer(stage);
          await stage.see(t("update.remote.starting"));
        },
      },
      remote("settings-update-remote-progress", "远程更新：下载中", "后台服务那一行写着下载百分比", { phase: "downloading", downloadedBytes: 45, totalBytes: 100 }, "update.remote.percent"),
      remote("settings-update-remote-installing", "远程更新：安装中", "后台服务那一行写着“正在安装…”", { phase: "installing" }, "update.remote.installing"),
      remote("settings-update-remote-restarting", "远程更新：重启后台服务", "说明会断开几秒再自动连上", { phase: "restarting" }, "update.remote.restarting.daemon"),
      remote("settings-update-remote-app", "远程更新：完成 App 更新", "桌面 App 那一行写着“正在完成更新…”", { phase: "restarting" }, "update.remote.restarting.app", "app"),
      {
        id: "settings-update-remote-reconnecting", title: "更新中断线", look: "写着连接断开了，重新连上后继续显示进度", main: UPDATES,
        setup: (stage) => managed(stage, { phase: "downloading", downloadedBytes: 45, totalBytes: 100 }),
        async open(stage) {
          await updatePeer(stage);
          await stage.see(t("update.remote.percent", { percent: 45 }));
          stage.link(stage.host(), "unreachable");
          await stage.see(t("update.remote.reconnecting"));
        },
      },
      {
        id: "settings-update-remote-overdue", title: "一分钟没连回来", look: "让用户确认那台电脑开着，下面多出 SSH 更新", main: UPDATES,
        // 只装后台服务的电脑才能经 SSH 修复。
        setup: (stage) => managed(stage, { phase: "restarting" }, { app: undefined }, "standalone"),
        async open(stage) {
          hurry(60_000, 0);
          await updatePeer(stage);
          await stage.see(t("update.remote.restarting.daemon"));
          stage.link(stage.host(), "unreachable");
          await stage.see(t("update.remote.overdue"));
        },
      },
      remote("settings-update-remote-success", "远程更新成功", "写着“更新成功”，按钮消失", { result: "succeeded" }, "update.result.succeeded"),
      remote("settings-update-remote-success-uptodate", "不用更新", "写着已经是这个版本或更新的版本", { result: "upToDate" }, "update.result.upToDate"),
      remote("settings-update-remote-busy-ask", "对方有任务在跑", "弹窗问要不要中断，可选稍后或现在更新", { result: "busy" }, "update.interrupt"),
      {
        id: "settings-update-remote-busy-later", title: "选了稍后更新", look: "行内灰字说明那边有任务，这次没有更新", main: UPDATES,
        setup: (stage) => managed(stage, { result: "busy" }),
        async open(stage) {
          await updatePeer(stage);
          await stage.click("button", t("update.later"));
          await stage.see(t("update.result.busy"));
        },
      },
      remote("settings-update-remote-rolledback", "新版没启动，已恢复", "红字说明恢复了原来的版本，后面带详情", { result: "rolledBack", message: "后台服务 30 秒内没有启动" }, "update.result.rolledBack"),
      remote("settings-update-remote-failed", "远程更新：下载失败", "红字说明仍在用原来的版本", { result: "downloadFailed" }, "update.result.downloadFailed"),
      remote("settings-update-remote-failed-verification", "远程更新：校验没通过", "红字说明文件没通过安全检查，没有安装", { result: "verificationFailed" }, "update.result.verificationFailed"),
      remote("settings-update-remote-failed-confirmation", "远程更新：要对方确认", "红字让用户到那台电脑上确认", { result: "confirmationRequired" }, "update.result.confirmationRequired", "app"),
      remote("settings-update-remote-failed-other", "远程更新：没有完成", "红字让用户去那台电脑上看看，后面带详情", { result: "failed", message: "没能替换原来的文件" }, "update.result.failed"),
      {
        id: "settings-update-remote-missing", title: "查不到更新结果", look: "红字让用户看版本号，需要时再更新一次", main: UPDATES,
        setup: managed,
        async open(stage) {
          await updatePeer(stage);
          await stage.see(t("update.remote.missing"));
        },
      },
      {
        id: "settings-update-remote-missing-other", title: "对方正在另一次更新", look: "App 那一行红字让用户等，后台服务正在下载", main: UPDATES,
        setup(stage) {
          // 别的设备刚发起了后台服务的更新。
          managed(stage, { updateId: crypto.randomUUID(), component: "daemon", phase: "downloading", downloadedBytes: 45, totalBytes: 100 });
        },
        async open(stage) {
          await updatePeer(stage, "app");
          await stage.see(t("update.remote.other"));
        },
      },
      {
        id: "settings-update-remote-start-error", title: "没能开始更新", look: "红字写着没能开始，后面是原因", main: UPDATES,
        setup(stage) {
          managed(stage);
          stage.on("StartUpdate", { fail: "Internal", message: "磁盘空间不足" });
        },
        async open(stage) {
          await updatePeer(stage);
          await stage.see(t("update.remote.error", { message: "磁盘空间不足" }));
        },
      },
      {
        id: "settings-update-remote-start-error-unavailable", title: "现在不能从这里更新", look: "红字让用户到那台电脑上更新", main: UPDATES,
        setup(stage) {
          managed(stage);
          stage.on("StartUpdate", { fail: "UpdateUnavailable" });
        },
        async open(stage) {
          await updatePeer(stage);
          await stage.see(t("update.blocked.other"));
        },
      },
      blocked("settings-update-remote-blocked", "对方从源码运行", "后台服务下面说明是开发版，没有按钮", "update.blocked.sourceRun", { daemon: { version: "0.2.0", blockedReason: "sourceRun" }, app: undefined }),
      blocked("settings-update-remote-blocked-location", "对方装的位置不对", "App 下面说明要先移进“应用程序”文件夹", "update.blocked.notInApplications", blockedApp("notInApplications")),
      blocked("settings-update-remote-blocked-permission", "没有权限替换", "App 下面让用户到那台电脑上更新", "update.blocked.notWritable", blockedApp("notWritable")),
      blocked("settings-update-remote-blocked-platform", "没有对应的安装包", "后台服务下面说明没有适合那台电脑的安装包", "update.blocked.unsupportedPlatform", blockedService("unsupportedPlatform")),
      blocked("settings-update-remote-blocked-updating", "对方正在更新", "后台服务下面让用户等它完成", "update.remote.other", blockedService("updating")),
      blocked("settings-update-remote-blocked-other", "其他不能更新的原因", "后台服务下面让用户到那台电脑上更新", "update.blocked.other", blockedService("unknown")),
      {
        id: "settings-update-remote-ssh", title: "旧版电脑经 SSH 更新", look: "写着能更新到哪版，有“连接设置”和“更新”两个按钮", main: UPDATES,
        open: check,
      },
      {
        id: "settings-update-ssh-address", title: "填写登录地址", look: "展开了登录地址输入框和说明",
        main: updates({ ...LATEST, targets: {} }, { targets: {} }),
        async open(stage) {
          await check(stage);
          await stage.click("button", t("update.connection"));
          await stage.see(t("update.addressHint"));
        },
      },
      {
        id: "settings-update-ssh-running", title: "经 SSH 更新中", look: "写着“正在更新…”，按钮和登录地址不能改",
        main: [...UPDATES, { call: "updates", when: { action: "daemon" }, hang: true }],
        async open(stage) {
          await check(stage);
          await stage.click("button", t("update.connection"));
          await stage.click("button", t("update.apply"), { in: await stage.find("group", "MacBook") });
          await stage.see(t("update.running"));
        },
      },
      sshResult("settings-update-ssh-success", "经 SSH 更新成功", "写着“更新成功”和新版本，“更新”按钮消失", "success", "0.2.1" + DIGEST),
      sshResult("settings-update-ssh-success-current", "SSH：已是最新", "写着“已是最新版本”，“更新”按钮消失", "current", "0.2.1" + DIGEST),
      sshResult("settings-update-ssh-failed", "SSH：有任务在跑", "红字说明这次没有更新", "busy"),
      sshResult("settings-update-ssh-failed-restored", "SSH：新版没启动", "红字说明已恢复上一版", "restored"),
      sshResult("settings-update-ssh-failed-checksum", "SSH：下载不完整", "红字让用户重试", "checksum"),
      sshResult("settings-update-ssh-failed-invalid", "SSH：安装不完整", "红字说明安装或安装包有问题", "invalid"),
      sshResult("settings-update-ssh-failed-incomplete", "SSH：更新没完成", "红字让用户确认网络和后台服务", "failed"),
      sshResult("settings-update-ssh-failed-missing", "SSH：没装后台服务", "红字说明没有单独安装后台服务", "missing"),
      sshResult("settings-update-ssh-failed-device", "SSH：连到别的电脑", "红字让用户改登录地址", "device"),
      sshResult("settings-update-ssh-failed-unreachable", "SSH：连不上", "红字让用户检查开机、网络和远程登录", "unreachable"),
      sshResult("settings-update-ssh-failed-hostkey", "SSH：没确认过身份", "红字带一条要在终端运行的命令", "hostKey"),
      sshResult("settings-update-ssh-failed-hostchanged", "SSH：对方身份变了", "红字最长的一种，提醒先弄清原因", "hostChanged"),
      sshResult("settings-update-ssh-failed-login", "SSH：登录失败", "红字让用户检查用户名和免密码登录", "login"),
      sshResult("settings-update-ssh-failed-unconfirmed", "SSH：结果没确认", "红字说明连接中断，让用户等连上再看", "unconfirmed"),
      sshResult("settings-update-ssh-failed-unknown", "SSH：原因不明", "红字让用户在终端试着登录", "unknown"),
      {
        id: "settings-update-ssh-error", title: "登录地址格式不对", look: "红字说明登录地址应该怎么写",
        get main(): MainReply[] {
          return [
            ...updates({ ...LATEST, targets: { [MACBOOK]: "macbook 桌面" } }, { targets: { [MACBOOK]: "macbook 桌面" } }),
            { call: "updates", when: { action: "daemon" }, result: { error: t("update.target") } },
          ];
        },
        async open(stage) {
          await updatePeer(stage);
          await stage.see(t("update.target"));
        },
      },
      {
        id: "settings-update-peer-offline", title: "其他电脑离线", look: "两台写着暂时看不到版本，只装后台服务的那台可以改连接设置", mode: "many", main: UPDATES,
        async open(stage) {
          await lose(stage, stage.host("studio"), "studio");
          await lose(stage, stage.host(), MACBOOK);
          await check(stage);
          await stage.see(t("update.offline"));
        },
      },
      {
        id: "settings-update-peer-unknown", title: "对方版本未知", look: "写着版本未知，那台电脑上的 Tenon 较旧", main: UPDATES,
        setup: ({ host }) => { Object.defineProperty(host()["options"], "daemon", { value: undefined }); },
        async open(stage) {
          await check(stage);
          await stage.see(t("update.unknownVersion"));
        },
      },
      {
        id: "settings-update-peer-rejected", title: "对方不再信任本机", look: "那台电脑下面只写着原因，没有按钮", main: UPDATES,
        setup: ({ link, host }) => link(host(), "rejected"),
        async open(stage) {
          await check(stage);
          await stage.see(t("main.unknownClient"));
        },
      },
    ],
  },
] satisfies StateGroup[];
