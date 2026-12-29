// 设置页重构测试：3 档额度色、两段导航、电脑选择器与离线可选、二级钻入与 Esc 返回、切电脑退回一级、Domo tidyHost 跳转。
import type { Runtime } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bar, tone } from "@/components/composer/usage";
import { useShell } from "@/state/shell";
import { createHost, LOCAL_HOST, useApp, type HostState } from "@/state/store";
import { RuntimeDetail, RuntimePanel, runtimeDisplayName, sortRuntimes } from "./runtime-panel";
import { escapeSettings, SettingsNav, SettingsPage } from "./settings-page";

vi.mock("@/theme", () => ({}));

const initialApp = { ...useApp.getInitialState() };
const initialShell = { ...useShell.getInitialState() };

beforeEach(() => {
  vi.stubGlobal("window", { innerWidth: 1280, addEventListener: () => {}, removeEventListener: () => {} });
});

afterEach(() => {
  Object.assign(useApp.getInitialState(), initialApp);
  Object.assign(useShell.getInitialState(), initialShell);
  useApp.setState({ page: undefined });
  useShell.setState({ ...initialShell, settings: "general", settingsHost: LOCAL_HOST, settingsDetail: undefined, tidyHost: undefined });
  vi.unstubAllGlobals();
});

function makeRuntime(patch: Partial<Runtime>): Runtime {
  return {
    type: "Runtime",
    id: "rt-1",
    deviceId: "local",
    harness: "claude",
    accountId: "default",
    models: [{ id: "opus", label: "Opus 5.6", optionDescriptors: [] }],
    defaultModelId: "opus",
    capabilities: { quotaReport: true, refreshQuota: true, checkCliUpdate: true, updateCli: true } as Runtime["capabilities"],
    ...patch,
  };
}

function seedHosts(hosts: Record<string, HostState> & { local: HostState }) {
  useApp.getInitialState().hosts = hosts;
}

function seedShell(patch: Partial<ReturnType<typeof useShell.getState>>) {
  Object.assign(useShell.getInitialState(), patch);
  useShell.setState(patch);
}

describe("3 档额度颜色（对话用量 + Agent 页共用）", () => {
  it("Bar 与 tone 在 70% / 95% 边界按 3 档着色", () => {
    expect(renderToStaticMarkup(<Bar ratio={0.5} />)).toContain("text-status-normal");
    expect(renderToStaticMarkup(<Bar ratio={0.7} />)).toContain("text-status-normal");
    expect(renderToStaticMarkup(<Bar ratio={0.71} />)).toContain("text-status-caution");
    expect(renderToStaticMarkup(<Bar ratio={0.95} />)).toContain("text-status-caution");
    expect(renderToStaticMarkup(<Bar ratio={0.96} />)).toContain("text-status-error");

    expect(tone(0.7)).toBe(false);
    expect(tone(0.75)).toBe("text-status-caution");
    expect(tone(0.95)).toBe("text-status-caution");
    expect(tone(0.96)).toBe("text-status-error");
  });

  it("Agent 列表与详情页对 60% / 75% / 98% 的进度条和数值均按 3 档着色", () => {
    const cases = [
      { ratio: 0.6, pct: "60%", used: "已用 60%", cls: "text-status-normal" },
      { ratio: 0.75, pct: "75%", used: "已用 75%", cls: "text-status-caution" },
      { ratio: 0.98, pct: "98%", used: "已用 98%", cls: "text-status-error" },
    ] as const;

    for (const { ratio, pct, used, cls } of cases) {
      const rt = makeRuntime({
        id: `rt-${pct}`,
        discoveryStatus: "ready",
        quota: { windows: [{ id: "5h", label: "5 小时", usedRatio: ratio, source: "response", updatedAt: Date.now() }] },
      });
      const host: HostState = { ...initialApp.hosts.local, connection: { status: "open" }, runtimes: [rt] };

      const listHtml = renderToStaticMarkup(<RuntimePanel host={host} onOpen={() => {}} />);
      expect(listHtml).toMatch(new RegExp(`bg-field ${cls}[^>]*>`));
      expect(listHtml).toMatch(new RegExp(`class="[^"]*${cls}[^"]*">${pct}</span>`));

      const detailHtml = renderToStaticMarkup(<RuntimeDetail host={host} runtime={rt} onBack={() => {}} />);
      expect(detailHtml).toMatch(new RegExp(`bg-field ${cls}[^>]*>`));
      expect(detailHtml).toMatch(new RegExp(`class="[^"]*${cls}[^"]*">${used}</span>`));
    }
  });
});

describe("Agent 一级列表与二级详情", () => {
  it("Cursor 详情显示品牌图标、安装和登录指引以及已上报的额度", () => {
    const render = (discoveryStatus: Runtime["discoveryStatus"]) => {
      const runtime = makeRuntime({
        harness: "cursor", discoveryStatus,
        quota: { windows: [{ id: "weekly", label: "Weekly", usedRatio: 0.75, source: "response", updatedAt: 1 }] },
      });
      const host = { ...initialApp.hosts.local, runtimes: [runtime] };
      return renderToStaticMarkup(<RuntimeDetail host={host} runtime={runtime} onBack={() => {}} />);
    };
    expect(render("not-installed")).toContain("https://cursor.com/cli");
    expect(render("not-logged-in")).toContain("cursor-agent login");
    const ready = render("ready");
    expect(ready).toContain('data-mark="cursor"');
    expect(ready).toContain(">Cursor<");
    expect(ready).toContain("每周");
    expect(ready).toContain("已用 75%");
  });

  it("按状态排序、易读命名，列表静默呈现正常状态，异常各带对应标识", () => {
    const runtimes: Runtime[] = [
      makeRuntime({ id: "r-uninstalled", harness: "grok", accountId: "default", discoveryStatus: "not-installed", models: [] }),
      makeRuntime({ id: "r-failed", harness: "pi", accountId: "default", discoveryStatus: "failed", discoveryError: "timeout", models: [] }),
      makeRuntime({ id: "r-login", harness: "codex", accountId: "work", discoveryStatus: "not-logged-in", models: [] }),
      makeRuntime({
        id: "r-ready-ratio", harness: "claude", accountId: "default", discoveryStatus: "ready", cliVersion: "2.1.0",
        quota: { windows: [{ id: "5h", label: "5 hours", usedRatio: 0.82, source: "response", updatedAt: 1 }] },
      }),
      makeRuntime({
        id: "r-ready-remaining", harness: "agy", accountId: "default", discoveryStatus: "ready",
        quota: { windows: [{ id: "c", label: "余额", remaining: 120, unit: "credits", source: "query", updatedAt: 1 }] },
      }),
      makeRuntime({
        id: "r-ready-nodata", harness: "codex", accountId: "personal", discoveryStatus: "ready",
        capabilities: { quotaReport: true, refreshQuota: false } as Runtime["capabilities"],
      }),
      makeRuntime({
        id: "r-ready-noquota", harness: "demo", accountId: "default", discoveryStatus: "ready",
        capabilities: { quotaReport: false, refreshQuota: false } as Runtime["capabilities"],
      }),
    ];
    expect(sortRuntimes(runtimes).map((item) => item.id)).toEqual([
      "r-ready-ratio", "r-ready-remaining", "r-ready-nodata", "r-ready-noquota", "r-login", "r-failed", "r-uninstalled",
    ]);
    // 同一 harness 有多账号时拼 accountId，唯一且为 default 时不拼。
    expect(runtimeDisplayName(runtimes[3]!, runtimes)).toBe("Claude");
    expect(runtimeDisplayName(runtimes[2]!, runtimes)).toBe("Codex · work");

    const host: HostState = { ...initialApp.hosts.local, connection: { status: "open" }, runtimes };
    const html = renderToStaticMarkup(<RuntimePanel host={host} onOpen={() => {}} />);
    expect(html).toContain("已发现的 Agent (7)");
    expect(html).toContain("text-status-caution");
    expect(html).toContain("5 小时");
    expect(html).toContain("82%");
    expect(html).toContain("剩余 120 credits");
    expect(html).toContain("暂无数据");
    expect(html).toContain("bg-status-waiting-dot");
    expect(html).toContain("未登录");
    expect(html).toContain("检测失败");
    expect(html).toContain("未安装");
    // 列表上不贴“可用”胶囊。
    expect(html).not.toContain(">可用<");
  });

  it("二级详情页保留明确状态胶囊、额度说明与默认模型标记", () => {
    const rt = makeRuntime({
      id: "r-auto", harness: "claude", accountId: "personal", discoveryStatus: "ready", cliVersion: "2.1.0",
      capabilities: { quotaReport: true, refreshQuota: false, checkCliUpdate: false, updateCli: false } as Runtime["capabilities"],
      quota: { windows: [{ id: "5h", label: "5 小时", usedRatio: 0.98, source: "response", updatedAt: Date.now() }] },
    });
    const host: HostState = { ...initialApp.hosts.local, connection: { status: "open" }, runtimes: [rt] };
    const html = renderToStaticMarkup(<RuntimeDetail host={host} runtime={rt} onBack={() => {}} />);
    expect(html).toContain(">可用<");
    expect(html).toContain("text-status-error");
    expect(html).toContain("随对话返回自动更新，暂不支持手动刷新");
    expect(html).toContain("此 Agent 暂不支持检查更新");
    expect(html).toContain("Opus 5.6");
    expect(html).toContain("默认");
  });
});

describe("设置导航、电脑选择器、二级返回与 tidyHost", () => {
  it("左侧导航分此客户端与后台服务两段，单机隐藏电脑选择器，多机显示且离线可选", () => {
    const local: HostState = { ...initialApp.hosts.local, connection: { status: "open" } };
    seedHosts({ local });
    const single = renderToStaticMarkup(<SettingsNav />);
    expect(single).toContain("此客户端");
    expect(single).toContain("后台服务");
    expect(single).toContain("更新");
    expect(single).not.toContain("更新与日志");
    expect(single).toContain("日志");
    expect(single).not.toContain("设置哪台电脑");

    const offlineMac: HostState = { ...createHost({ id: "macbook", name: "MacBook" }), connection: { status: "reconnecting" } };
    seedHosts({ local, macbook: offlineMac });
    seedShell({ settingsHost: "macbook" });
    const multi = renderToStaticMarkup(<SettingsNav />);
    expect(multi).toContain('aria-label="设置哪台电脑"');
    expect(multi).toContain('data-value="macbook"');
    expect(multi).toContain("MacBook");
    expect(multi).toContain("离线");
  });

  it("二级详情页渲染详情视图，Esc 先退回一级列表，再按才退出设置页", () => {
    const rt = makeRuntime({ id: "r1", harness: "claude", accountId: "default", discoveryStatus: "ready" });
    const local: HostState = { ...initialApp.hosts.local, connection: { status: "open" }, runtimes: [rt] };
    seedHosts({ local });
    useApp.setState({ page: "settings" });
    seedShell({ settings: "assistant", settingsDetail: { section: "assistant", kind: "runtime", runtimeId: "r1" } });

    const detailHtml = renderToStaticMarkup(<SettingsPage />);
    expect(detailHtml).toContain("可用模型");

    escapeSettings(true);
    expect(useShell.getState().settingsDetail).toBeUndefined();
    expect(useApp.getState().page).toBe("settings");

    escapeSettings(false);
    expect(useApp.getState().page).toBeUndefined();
  });

  it("Domo 设置页通过 tidyHost 跳转时，立即选中对应远端电脑", () => {
    const local: HostState = { ...initialApp.hosts.local, connection: { status: "open" } };
    const mac: HostState = {
      ...createHost({ id: "macbook", name: "MacBook" }),
      connection: { status: "open" },
      features: { ...local.features, contextRefresh: true },
      autoRefreshPercent: 80,
    };
    seedHosts({ local, macbook: mac });
    seedShell({ settings: "delegation", settingsHost: LOCAL_HOST, tidyHost: "macbook" });

    const navHtml = renderToStaticMarkup(<SettingsNav />);
    const pageHtml = renderToStaticMarkup(<SettingsPage />);
    expect(navHtml).toContain('data-value="macbook"');
    expect(pageHtml).toContain("Domo 自动整理上下文");
    expect(pageHtml).toContain('data-value="80"');
  });

  it("选中离线电脑时，顶部展示离线提示且写操作禁用", () => {
    const local: HostState = { ...initialApp.hosts.local, connection: { status: "open" } };
    const mac: HostState = {
      ...createHost({ id: "macbook", name: "MacBook" }),
      connection: { status: "reconnecting" },
      features: { ...local.features, instructionSettings: true },
      instructionSettings: { type: "InstructionSettings", base: true, questionCards: false },
    };
    seedHosts({ local, macbook: mac });
    seedShell({ settings: "assistant", settingsHost: "macbook" });

    const html = renderToStaticMarkup(<SettingsPage />);
    expect(html).toContain("“MacBook”当前离线，以下设置暂不可修改。");
    expect(html).toMatch(/aria-label="附上基础说明"[^>]*disabled=""/);
  });

  it("系统代理开关只在协商后显示，读到取值前不能点", () => {
    const { local } = initialApp.hosts;
    const render = (patch: Partial<HostState>) => {
      seedHosts({ local: { ...local, connection: { status: "open" }, ...patch } });
      seedShell({ settings: "assistant", settingsHost: LOCAL_HOST });
      return renderToStaticMarkup(<SettingsPage />);
    };
    const features = { ...local.features, proxySettings: true };
    expect(render({})).not.toContain("使用系统代理");
    expect(render({ features })).toMatch(/aria-label="使用系统代理"[^>]*disabled=""/);
    expect(render({ features, systemProxy: true })).toMatch(/aria-label="使用系统代理"[^>]*checked=""/);
    expect(render({ features, systemProxy: false })).not.toMatch(/aria-label="使用系统代理"[^>]*(checked|disabled)=""/);
  });
});
