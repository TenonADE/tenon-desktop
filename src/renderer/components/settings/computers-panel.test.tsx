// 电脑与连接页的静态渲染：relay 设置按能力显示，邀请说明能怎么连。
import type { RelayStatus } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { useApp, type HostState } from "@/state/store";
import { ComputersPanel, Offer } from "./computers-panel";
import { RelayState } from "./relay-setting";

// 主题模块加载时就要 document，这里的测试没有页面。
vi.mock("@/theme", () => ({}));

const initial = useApp.getInitialState().hosts;
afterEach(() => { useApp.getInitialState().hosts = initial; });

const url = "wss://relay.example.com";
const RELAY = "&relay=wss%3A%2F%2Frelay.example.com&route=rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq";
const ADDR = "&addr=192.0.2.10%3A4040";

function panel(relayControl: boolean, host: Partial<HostState> = {}) {
  const { local } = initial;
  useApp.getInitialState().hosts = {
    local: { ...local, connection: { status: "open" }, features: { ...local.features, relayControl }, lanStatus: { type: "LanStatus", enabled: false, port: 43127 }, ...host },
  };
  return renderToStaticMarkup(<ComputersPanel />);
}

it("后台服务不支持时不显示 relay 设置，内网开关照常", () => {
  const html = panel(false);
  expect(html).toContain("允许其他设备通过局域网连接这台");
  expect(html).not.toContain("relay");
});

it("内网和 relay 任一开启就能生成邀请", () => {
  const relayStatus: RelayStatus = { type: "RelayStatus", enabled: true, url, state: "online" };
  expect(panel(true)).not.toContain("生成邀请");
  expect(panel(true, { lanStatus: { type: "LanStatus", enabled: true, port: 43127 } })).toContain("生成邀请");
  const html = panel(true, { relayStatus });
  expect(html).toContain("生成邀请");
  expect(html).toContain("已连接");
  expect(html).not.toContain("重试");
  expect(panel(true, { relayStatus: { ...relayStatus, state: "stopped", reason: "replaced" } })).toContain("重试");
});

it("每种停下的原因都说明怎么处理", () => {
  const hints = { unauthorized: "重新填写", routeDenied: "日志", unsupportedVersion: "更新到最新版", replaced: "退出其中一个" } as const;
  for (const reason of ["unauthorized", "routeDenied", "unsupportedVersion", "replaced"] as const) {
    const html = renderToStaticMarkup(<RelayState status={{ type: "RelayStatus", enabled: true, url, state: "stopped", reason }} />);
    expect(html).toContain("已停下");
    expect(html).toContain(hints[reason]);
  }
});

it("邀请带二维码，按链接说明能怎么连，过期后都不显示", () => {
  const offer = (query: string, expiresAt = Date.now() + 60_000) =>
    renderToStaticMarkup(<Offer offer={{ type: "PairingOfferResult", link: "tenon://pair?v=1&id=a&pk=b&secret=c" + query, expiresAt }} />);
  const lan = offer(ADDR);
  expect(lan).toContain("配对二维码");
  expect(lan).toContain("同一网络或 VPN 里的手机和电脑");
  expect(lan).not.toContain("旧版 Tenon");
  expect(offer(RELAY)).toMatch(/手机和其他电脑都可以用这份邀请，经 relay 连接.*旧版 Tenon/);
  expect(offer(ADDR + RELAY)).toMatch(/直接连接，否则经 relay 连接.*旧版 Tenon/);
  const expired = offer(ADDR, Date.now() - 1);
  expect(expired).toContain("链接已过期");
  expect(expired).not.toMatch(/svg|tenon:/);
});
