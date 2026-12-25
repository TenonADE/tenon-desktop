// 其他电脑按版本和安装方式显示不同内容，结果只出现在对应的那一行。
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it } from "vitest";
import type { UpdateRecord, UpdateStatus } from "@tenonade/protocol";
import type { UpdateOutcome } from "../../../shared/bridge";
import type { Attempt, PeerUpdates } from "@/state/peer-updates";
import { createHost, useApp, type HostState } from "@/state/store";
import { useUpdates } from "@/state/updates";
import { UpdateSetting } from "./update-setting";

const app = { ...useApp.getInitialState() };
const initialUpdates = { ...useUpdates.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), app);
  Object.assign(useUpdates.getInitialState(), initialUpdates);
});

const latest = "0.2.0-alpha.2";
const old = "0.2.0-alpha.1+f635b8ccfa03";

function render({ daemon, online = true, checked = true, outcome, running, patch, local }: {
  daemon?: HostState["daemon"]; online?: boolean; checked?: boolean; outcome?: UpdateOutcome; running?: boolean;
  patch?: Partial<HostState>; local?: string;
}) {
  const host = (id: string, fields: Partial<HostState>): HostState => ({ ...createHost({ id, name: id }), connection: { status: "open" }, ...fields });
  useApp.getInitialState().hosts = {
    local: { ...app.hosts.local, ...(local && { daemon: { version: local } }) },
    a: host("a", { daemon, connection: { status: online ? "open" : "reconnecting" }, ...patch }),
    b: host("b", { daemon: { version: old, install: "standalone" } }),
  };
  Object.assign(useUpdates.getInitialState(), {
    state: { channel: "alpha", current: latest, latest: checked ? latest : undefined, newer: false, targets: { a: "me@a" } },
    peers: { a: { running, outcome } },
  });
  return renderToStaticMarkup(<UpdateSetting />).split('<div role="group" aria-label="').slice(1);
}

const read = (html: string) => ({
  text: html.replace(/^[^>]*>/, "").replace(/<button.*?<\/button>/g, "").replace(/<[^>]+>/g, ""),
  buttons: [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, text]) => text),
  failed: html.includes("text-status-error"),
});

function row(options: Parameters<typeof render>[0]) {
  const all = render(options);
  const index = all.findIndex((html) => html.startsWith("b\""));
  const [a, b] = [all.slice(1, index).join("<i "), all.slice(index).join("<i ")];
  // 另一台电脑始终只有自己的版本，没有这一行的进度和结果。
  expect(b).toMatch(/<p role="status"[^>]*><\/p>/);
  return read(a);
}

it("旧版的完整 App 只提示先去那台电脑更新一次，没有连接设置和更新按钮", () => {
  const { text, buttons } = row({ daemon: { version: old, install: "app" } });
  expect(text).toContain("当前版本 0.2.0 内测版 1");
  expect(text).toContain("请先在那台电脑上更新一次");
  expect(buttons).toEqual([]);
});

it.each(["standalone", undefined] as const)("独立服务或判断不了安装方式（%s）时，按版本显示已是最新或更新", install => {
  const current = row({ daemon: { version: latest + "+7ca6b8e217a6", install } });
  expect(current.text).toContain("当前版本 0.2.0 内测版 2 · 已是最新版本");
  expect(current.buttons).toEqual(["连接设置"]);
  const next = row({ daemon: { version: old, install } });
  expect(next.text).toContain("当前版本 0.2.0 内测版 1 → 0.2.0 内测版 2");
  expect(next.buttons).toEqual(["连接设置", "更新"]);
});

it("没有检查过更新时只显示当前版本，不说已是最新", () => {
  const { text, buttons } = row({ daemon: { version: old, install: "standalone" }, checked: false });
  expect(text).toBe("a后台服务当前版本 0.2.0 内测版 1");
  expect(buttons).toEqual(["连接设置"]);
});

it("旧版电脑显示版本未知，离线时不显示版本，两者都能经 SSH 更新", () => {
  const unknown = row({});
  expect(unknown.text).toContain("版本未知");
  expect(unknown.buttons).toEqual(["连接设置", "更新"]);
  const offline = row({ online: false });
  expect(offline.text).toBe("a后台服务没有连上，暂时看不到版本");
  expect(offline.buttons).toEqual(["连接设置", "更新"]);
});

it("进度、结果和报错显示在对应的电脑那一行", () => {
  expect(row({ running: true }).text).toContain("正在更新…");
  expect(row({ outcome: { state: "login" } }).text).toContain("登录失败。请检查登录地址里的用户名，并确认在终端运行 ssh me@a");
  const done = row({ outcome: { state: "success", version: latest + "+7ca6b8e217a6" } });
  expect(done.text).toContain("更新成功 · 0.2.0 内测版 2");
  expect(done.buttons).toEqual(["连接设置"]);
  const full = row({ outcome: { state: "app" } });
  expect(full.text).toContain("请先在那台电脑上更新一次");
  expect(full.buttons).toEqual([]);
});

it("没能确认结果的电脑重新连上后，以实际版本为准", () => {
  expect(row({ online: false, outcome: { state: "unconfirmed" } }).text).toContain("没能确认更新结果");
  expect(row({ daemon: { version: latest + "+7ca6b8e217a6" }, outcome: { state: "unconfirmed" } }).text).toBe("a后台服务当前版本 0.2.0 内测版 2 · 已是最新版本");
});

// —— 经连接更新 ——

const status: UpdateStatus = { type: "UpdateStatus", daemon: { version: old, install: "app" }, app: { version: "0.2.0-alpha.1", running: false } };
const attempt = (component: "daemon" | "app", record?: Partial<UpdateRecord>, extra: Partial<Attempt> = {}): Attempt => ({
  request: { updateId: "u", component, targetVersion: latest },
  ...(record && { record: { updateId: "u", component, targetVersion: latest, updatedAt: 1, ...record } }), ...extra,
});

/** 支持远程更新的电脑，返回后台服务和 App 各自那一行。 */
function remote(updates: PeerUpdates, { online = true, checked = true } = {}) {
  const features = { ...app.hosts.local.features, remoteUpdate: true };
  const all = render({ daemon: online ? status.daemon : undefined, online, checked, patch: { features, updates: { status, install: "app", ...updates } } });
  const find = (label: string) => all.filter((html) => html.startsWith(label)).map(read)[0];
  const html = all.join("");
  return { daemon: find('后台服务"'), app: find('桌面 App"'), html: html.slice(html.indexOf('a"'), html.indexOf('b"')) };
}

it("后台服务和 App 各一行，写明当前和可更新到的版本；没装 App 不显示那一行，也没有 SSH 设置", () => {
  const both = remote({});
  for (const item of [both.daemon, both.app]) {
    expect(item!.text).toContain("当前版本 0.2.0 内测版 1 → 0.2.0 内测版 2");
    expect(item!.buttons).toEqual(["更新"]);
  }
  expect(both.html).not.toContain("连接设置");
  const only = remote({ install: "standalone", status: { type: "UpdateStatus", daemon: { version: old, install: "standalone" } } });
  expect(only.app).toBeUndefined();
  expect(only.html).not.toContain("连接设置");
  expect(remote({}, { checked: false }).daemon!.buttons).toEqual([]);
});

it.each([
  ["succeeded", "更新成功", false], ["upToDate", "已经是这个版本或更新的版本", false], ["busy", "仍有对话或后台命令在运行", false],
  ["downloadFailed", "下载失败，仍在用原来的版本", true], ["verificationFailed", "没有通过安全检查", true],
  ["rolledBack", "已恢复原来的版本。请稍后再试。详情：boom", true], ["confirmationRequired", "请到那台电脑上确认", true],
  ["failed", "更新没有完成。请到那台电脑上看看 Tenon 是否正常。详情：boom", true],
] as const)("结果 %s 只显示在对应的那一行", (result, text, failed) => {
  for (const component of ["daemon", "app"] as const) {
    const rows = remote({ [component]: attempt(component, { result, message: "boom" }) });
    expect(rows[component]!.text).toContain(text);
    expect(rows[component]!.failed).toBe(failed);
    expect(rows[component === "app" ? "daemon" : "app"]!.text).not.toContain(text);
    expect(rows[component]!.text.includes("boom")).toBe(["rolledBack", "failed"].includes(result));
  }
});

it.each([
  ["sourceRun", "从源码运行"], ["notInApplications", "“应用程序”文件夹"], ["notWritable", "没有权限"], ["unsupportedPlatform", "没有适合那台电脑的安装包"],
  ["updating", "正在进行另一次更新"],
  ["somethingNew", "现在不能从这里更新"], ["toString", "现在不能从这里更新"],
])("不能更新的原因 %s 有说明，没有更新按钮", (blockedReason, text) => {
  const { app: blocked, daemon } = remote({ status: { ...status, app: { ...status.app!, blockedReason } } });
  expect(blocked!.text).toContain(text);
  expect(blocked!.text).not.toContain("→");
  expect(blocked!.buttons).toEqual([]);
  expect(daemon!.buttons).toEqual(["更新"]);
});

it("进度显示百分比、安装和重启，进行中另一项不能点", () => {
  const text = (record?: Partial<UpdateRecord>, online = true) => {
    const rows = remote({ daemon: attempt("daemon", record) }, { online });
    expect(rows.daemon!.failed).toBe(false);
    expect(rows.daemon!.buttons).toEqual([]);
    // 断线时两行都还在，版本照常显示。
    expect(rows.html.match(/<button[^>]*disabled=""/g)).toHaveLength(1);
    expect(rows.app!.text).toContain("当前版本 0.2.0 内测版 1");
    // 更新引起的断线不是错误，也不引导去用 SSH。
    expect(rows.html).not.toMatch(/没有连上，暂时|连接设置/);
    return rows.daemon!.text;
  };
  expect(text()).toContain("正在开始…");
  expect(text({ phase: "downloading" })).toContain("正在下载…");
  expect(text({ phase: "downloading", downloadedBytes: 21, totalBytes: 50 })).toContain("正在下载 · 42%");
  expect(text({ phase: "installing" })).toContain("正在安装…");
  expect(text({ phase: "restarting" })).toContain("正在重启，会断开几秒");
  expect(text({ phase: "installing" }, false)).toContain("正在重启，会断开几秒");
  expect(text({ phase: "downloading" }, false)).toContain("重新连上后继续显示进度");
});

it("没得到结果时说明原因，版本已经够新就不再提之前的失败", () => {
  expect(remote({ daemon: attempt("daemon", undefined, { error: "other" }) }).daemon!.text).toContain("正在进行另一次更新");
  expect(remote({ daemon: attempt("daemon", undefined, { error: "missing" }) }).daemon!.text).toContain("没有查到这次更新的结果");
  expect(remote({ daemon: attempt("daemon", undefined, { error: "UpdateUnavailable", message: "x" }) }).daemon!.text).toContain("现在不能从这里更新");
  const updated = remote({ status: { ...status, daemon: { version: latest + "+7ca6b8e217a6" } }, daemon: attempt("daemon", { result: "failed" }) });
  expect(updated.daemon!.text).toContain("已是最新版本");
  expect(updated.daemon!.failed).toBe(false);
});

it("离线时，只装后台服务的保留 SSH，装了 App 的只说明没连上", () => {
  const standalone = remote({ install: "standalone" }, { online: false });
  expect(standalone.html).toContain("连接设置");
  const full = remote({}, { online: false });
  expect(full.html).toContain("没有连上，暂时看不到版本");
  expect(full.html).not.toContain("连接设置");
  // 之前的结果离线时也看得到。
  expect(remote({ app: attempt("app", { result: "rolledBack" }) }, { online: false }).app!.text).toContain("已恢复原来的版本");
});

it("协议不兼容时说明要更新这台电脑的 App", () => {
  const all = render({ patch: { connection: { status: "rejected", detail: "请更新这台电脑上的 Tenon App" } } });
  expect(read(all[1]!)).toMatchObject({ text: "a请更新这台电脑上的 Tenon App", buttons: [] });
  // 更新还没得到结果时，只留这一条说明，不再说“正在重启”。
  const updating = render({ patch: { connection: { status: "rejected", detail: "请更新这台电脑上的 Tenon App" }, updates: { status, install: "app", daemon: attempt("daemon", { phase: "restarting" }) } } });
  expect(read(updating[1]!)).toMatchObject({ text: "a请更新这台电脑上的 Tenon App", buttons: [] });
});

it("本机的后台服务和 App 版本不同时才写出来", () => {
  expect(read(render({ local: latest })[0]!).text).not.toContain("后台服务");
  expect(read(render({ local: "0.2.0-alpha.3+7ca6b8e217a6" })[0]!).text).toContain("当前版本 0.2.0 开发版 2 · 后台服务 0.2.0 内测版 3");
});
