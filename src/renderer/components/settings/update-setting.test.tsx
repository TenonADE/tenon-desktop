// 其他电脑按版本和安装方式显示不同内容，结果只出现在对应的那一行。
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it } from "vitest";
import type { UpdateOutcome } from "../../../shared/bridge";
import { createHost, useApp, type HostState } from "@/state/store";
import { useUpdates } from "@/state/updates";
import { UpdateSetting } from "./update-setting";

const app = { ...useApp.getInitialState() };
const updates = { ...useUpdates.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), app);
  Object.assign(useUpdates.getInitialState(), updates);
});

const latest = "0.2.0-alpha.2";
const old = "0.2.0-alpha.1+f635b8ccfa03";

function row({ daemon, online = true, checked = true, outcome, running }: {
  daemon?: HostState["daemon"]; online?: boolean; checked?: boolean; outcome?: UpdateOutcome; running?: boolean;
}) {
  const host = (id: string, patch: Partial<HostState>): HostState => ({ ...createHost({ id, name: id }), connection: { status: "open" }, ...patch });
  useApp.getInitialState().hosts = {
    local: app.hosts.local, a: host("a", { daemon, connection: { status: online ? "open" : "reconnecting" } }),
    b: host("b", { daemon: { version: old, install: "standalone" } }),
  };
  Object.assign(useUpdates.getInitialState(), {
    state: { channel: "alpha", current: latest, latest: checked ? latest : undefined, newer: false, targets: { a: "me@a" } },
    busy: running ? { action: "daemon", id: "a", target: "me@a", version: latest } : undefined,
    peers: { a: { outcome } },
  });
  const [, a, b] = renderToStaticMarkup(<UpdateSetting />).split('<div role="group"').slice(1);
  // 另一台电脑始终只有自己的版本，没有这一行的进度和结果。
  expect(b).toMatch(/<p role="status"[^>]*><\/p>/);
  const buttons = [...a!.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, text]) => text);
  return { text: a!.replace(/^[^>]*>/, "").replace(/<button.*?<\/button>/g, "").replace(/<[^>]+>/g, ""), buttons };
}

it("完整 App 只提示去那台电脑更新，没有连接设置和更新按钮", () => {
  const { text, buttons } = row({ daemon: { version: old, install: "app" } });
  expect(text).toContain("当前版本 0.2.0 内测版 1");
  expect(text).toContain("请在那台电脑的 Tenon App 里更新");
  expect(buttons).toEqual([]);
});

it.each(["standalone", undefined] as const)("独立服务或判断不了安装方式（%s）时，按版本显示已是最新或更新", install => {
  const current = row({ daemon: { version: latest + "+7ca6b8e217a6", install } });
  expect(current.text).toContain("当前版本 0.2.0 内测版 2 · 已是最新版本");
  expect(current.buttons).toEqual(["连接设置"]);
  const next = row({ daemon: { version: old, install } });
  expect(next.text).toContain("当前版本 0.2.0 内测版 1 · 最新版本 0.2.0 内测版 2");
  expect(next.buttons).toEqual(["连接设置", "更新"]);
});

it("没有检查过更新时只显示当前版本，不说已是最新", () => {
  const { text, buttons } = row({ daemon: { version: old, install: "standalone" }, checked: false });
  expect(text).toBe("a当前版本 0.2.0 内测版 1");
  expect(buttons).toEqual(["连接设置"]);
});

it("旧版电脑显示版本未知，离线时不显示版本，两者都能经 SSH 更新", () => {
  const unknown = row({});
  expect(unknown.text).toContain("版本未知");
  expect(unknown.buttons).toEqual(["连接设置", "更新"]);
  const offline = row({ online: false });
  expect(offline.text).toBe("a没有连上，暂时看不到版本");
  expect(offline.buttons).toEqual(["连接设置", "更新"]);
});

it("进度、结果和报错显示在对应的电脑那一行", () => {
  expect(row({ running: true }).text).toContain("正在更新…");
  expect(row({ outcome: { state: "login" } }).text).toContain("登录失败。请检查登录地址里的用户名，并确认在终端运行 ssh me@a");
  const done = row({ outcome: { state: "success", version: latest + "+7ca6b8e217a6" } });
  expect(done.text).toContain("更新成功 · 0.2.0 内测版 2");
  expect(done.buttons).toEqual(["连接设置"]);
  const full = row({ outcome: { state: "app" } });
  expect(full.text).toContain("请在那台电脑的 Tenon App 里更新");
  expect(full.buttons).toEqual([]);
});

it("没能确认结果的电脑重新连上后，以实际版本为准", () => {
  expect(row({ online: false, outcome: { state: "unconfirmed" } }).text).toContain("没能确认更新结果");
  expect(row({ daemon: { version: latest + "+7ca6b8e217a6" }, outcome: { state: "unconfirmed" } }).text).toBe("a当前版本 0.2.0 内测版 2 · 已是最新版本");
});
