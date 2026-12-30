// 电脑与连接页的静态渲染：relay 设置按能力显示、无卡片套娃、未连接来源不误标离线、单台电脑详情分开三种关系。
import type { PeerGrant, PeerTarget, RelayStatus } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { createHost, useApp, type HostState } from "@/state/store";
import { Offer } from "../computers/invitation";
import { ComputerDetail, ComputersPanel } from "./computers-panel";
import { RelayState } from "./relay-setting";

// 主题模块加载时就要 document，这里的测试没有页面。
vi.mock("@/theme", () => ({}));

const initial = useApp.getInitialState().hosts;
afterEach(() => { useApp.getInitialState().hosts = initial; });

const url = "wss://relay.example.com";
const RELAY = "&relay=wss%3A%2F%2Frelay.example.com&route=rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq";
const ADDR = "&addr=192.0.2.10%3A4040";

function panel(relayControl: boolean, host: Partial<HostState> = {}, extraHosts: Record<string, HostState> = {}, detailId?: string) {
  const { local } = initial;
  useApp.getInitialState().hosts = {
    local: { ...local, connection: { status: "open" }, features: { ...local.features, relayControl }, lanStatus: { type: "LanStatus", enabled: false, port: 43127 }, ...host },
    ...extraHosts,
  };
  return renderToStaticMarkup(<ComputersPanel detailId={detailId} />);
}

it("后台服务不支持时不显示 relay 设置，内网开关照常，且无 bg-sunken 嵌套", () => {
  const html = panel(false);
  expect(html).toContain("允许其他设备通过局域网连接这台");
  expect(html).not.toContain("relay");
  expect(html).not.toContain("官方辅助直连");
  expect(html).not.toContain("bg-sunken");
});

it("本机能识别 Tailscale 时只提示接收方验证，不展示地址或宣称已连接", () => {
  const lanStatus = { type: "LanStatus", enabled: true, port: 43127 } as const;
  expect(panel(false, { lanStatus })).toContain("尚未检测到这台电脑的 Tailscale 地址");
  const html = panel(false, { lanStatus: { ...lanStatus, tailscaleAddress: "100.80.1.1:43127" } });
  expect(html).toContain("请在接收设备上验证能否连通");
  expect(html).not.toContain("100.80.1.1");
});

it("加载完本机接入设置后，未开启监听也能进入邀请页", () => {
  const relayStatus: RelayStatus = { type: "RelayStatus", enabled: true, url, state: "online" };
  expect(panel(false)).toContain("邀请连接本机");
  expect(panel(true)).not.toContain("邀请连接本机");
  expect(panel(true, { relayStatus: { type: "RelayStatus", enabled: false } })).toContain("邀请连接本机");
  expect(panel(true, { lanStatus: { type: "LanStatus", enabled: true, port: 43127 } })).toContain("邀请连接本机");
  const html = panel(true, { relayStatus });
  expect(html).toContain("邀请连接本机");
  expect(html).toContain("已连接");
  expect(html).not.toContain("重试");
  expect(panel(true, { relayStatus: { ...relayStatus, state: "stopped", reason: "replaced" } })).toContain("重试");
});

it("仅在后台服务登记、本机未连接的电脑不误标为离线", () => {
  const peer: PeerTarget = {
    type: "PeerTarget", peerId: "peer-only", deviceId: "peer-only", name: "来源电脑",
    state: "offline", outboundEnabled: false, features: { peerBinding: true },
  };
  const html = panel(false, { peers: [peer] });
  expect(html).toContain("来源电脑");
  expect(html).toContain("未连接");
  expect(html).not.toContain(">离线<");
});

it("单台电脑详情页清晰区分本机连接它与移除连接，且无 bg-sunken 嵌套", () => {
  const remote: HostState = { ...createHost({ id: "macbook", name: "MacBook" }), connection: { status: "open" }, route: "direct" };
  const html = panel(false, {}, { macbook: remote }, "macbook");
  expect(html).toContain("本机连接它（我 → 它）");
  expect(html).toContain("移除连接");
  expect(html).not.toContain("邀请连接本机");
  expect(html).toContain("MacBook");
  expect(html).not.toContain("bg-sunken");
});

it("仅来源电脑（无 host、有 grant、outboundRegistered=false）不显示向此电脑委派任务开关和移除连接，改为提供添加电脑入口", () => {
  const { local } = initial;
  useApp.getInitialState().hosts = {
    local: { ...local, connection: { status: "open" }, projects: [] },
  };
  const peer: PeerTarget = {
    type: "PeerTarget", peerId: "peer-source", deviceId: "peer-source", name: "B 机",
    state: "offline", outboundEnabled: false, outboundRegistered: false, features: { peerBinding: true },
  };
  const grant: PeerGrant = {
    type: "PeerGrant", peerId: "peer-source", enabled: true, access: "full", projectOverrides: [], policyRevision: 1,
  };
  const html = renderToStaticMarkup(
    <ComputerDetail id="peer-source" peer={peer} grant={grant} onGrantChange={() => {}} onBack={() => {}} />,
  );
  expect(html).toContain("仅对方连本机");
  expect(html).toContain("本机未连接这台电脑");
  expect(html).toContain("添加电脑");
  expect(html).toContain("它向本机委派任务（它 → 我）");
  expect(html).toContain("允许 B 机 向本机委派任务");
  expect(html).toContain("不能把它和系统隔开");
  expect(html).not.toMatch(/radio|combobox/);
  expect(html).not.toContain("向此电脑委派任务");
  expect(html).not.toContain("移除连接");
});

it("每种停下的原因都说明怎么处理", () => {
  const hints = { unauthorized: "重新填写", routeDenied: "重试", unsupportedVersion: "更新到最新版", replaced: "退出其中一个" } as const;
  for (const reason of ["unauthorized", "routeDenied", "unsupportedVersion", "replaced"] as const) {
    const html = renderToStaticMarkup(<RelayState status={{ type: "RelayStatus", enabled: true, url, state: "stopped", reason }} />);
    expect(html).toContain("已停止");
    expect(html).toContain(hints[reason]);
  }
});

it("邀请带二维码，按链接说明能怎么连，过期后都不显示", () => {
  const offer = (query: string, expiresAt = Date.now() + 60_000) =>
    renderToStaticMarkup(<Offer offer={{ type: "PairingOfferResult", link: "tenon://pair?v=1&id=a&pk=NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc&secret=AAECAwQFBgcICQoLDA0ODw" + query, expiresAt }} />);
  const lan = offer(ADDR);
  expect(lan).toContain("配对二维码");
  expect(lan).toContain("同一网络或 VPN 里的手机和电脑");
  for (const html of [offer(RELAY), offer(ADDR + RELAY)]) {
    expect(html).toContain("无需连接同一 Wi-Fi");
    expect(html).not.toMatch(/textarea|secret=|tenon:\/\/pair/);
  }
  const expired = offer(ADDR, Date.now() - 1);
  expect(expired).toContain("链接已过期");
  expect(expired).not.toMatch(/svg|tenon:/);
});
