// 切换语言后界面文案随之变化：组件、纯函数和日期格式化都跟随当前语言。
import type { Runtime } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LanguagePreference, LanguageState } from "../shared/i18n";
import { StatusSlot } from "@/components/sidebar/status-slot";
import { ConnectionBanner } from "@/components/connection-banner";
import { LanguageSetting } from "@/components/settings/language-setting";
import { useApp } from "@/state/store";
import { applyLanguage, chooseLanguage, loadLanguage, t } from "./i18n";
import { formatTime, runtimeDetail, turnErrorText } from "./lib/runtime-status";

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
  applyLanguage({ preference: "system", locale: "zh" });
  vi.unstubAllGlobals();
});

const runtime = { id: "r", harness: "claude", cliVersion: "2.1.0", discoveryStatus: "not-logged-in" } as Runtime;

describe("切换语言", () => {
  it("组件重新渲染后显示新语言", () => {
    Object.assign(useApp.getInitialState(), { hosts: { local: { ...initial.hosts.local, connection: { status: "reconnecting" } } } });
    expect(renderToStaticMarkup(<ConnectionBanner />)).toContain("正在重连");
    applyLanguage({ preference: "en", locale: "en" });
    expect(renderToStaticMarkup(<ConnectionBanner />)).toContain("Lost connection to 本机. Reconnecting…");
    expect(renderToStaticMarkup(<StatusSlot status="waiting" />)).toContain('aria-label="Waiting for you"');
  });

  it("设置里的选项显示当前偏好", () => {
    applyLanguage({ preference: "system", locale: "en" });
    const html = renderToStaticMarkup(<LanguageSetting />);
    expect(html).toContain("Follow system");
    expect(html).toContain('data-value="system"');
    applyLanguage({ preference: "zh", locale: "zh" });
    const zhHtml = renderToStaticMarkup(<LanguageSetting />);
    expect(zhHtml).toContain('data-value="zh"');
    expect(zhHtml).toContain("中文");
  });

  it("纯函数生成的文案和日期格式跟随语言", () => {
    const at = new Date(2026, 11, 24, 20, 30).getTime();
    const now = new Date(2026, 11, 20, 9, 0).getTime();
    expect(runtimeDetail(runtime)).toBe("未登录 · v2.1.0");
    expect(formatTime(at, now)).toBe("12月24日 20:30");
    applyLanguage({ preference: "en", locale: "en" });
    expect(runtimeDetail(runtime)).toBe("Not signed in · v2.1.0");
    expect(formatTime(at, now)).toBe("Dec 24, 8:30 PM");
    expect(turnErrorText({ kind: "quota_exhausted", retryAt: at }, now)).toBe("Quota used up. Expected back Dec 24, 8:30 PM");
    expect(t("steps.commands", { count: 2 })).toBe("Ran 2 commands");
  });
});

describe("语言来源", () => {
  it("启动时采用主进程解析出的语言，切换时交给主进程保存", async () => {
    const setLanguage = vi.fn<(preference: LanguagePreference) => Promise<LanguageState>>(
      async (preference) => ({ preference, locale: preference === "zh" ? "zh" : "en" }),
    );
    vi.stubGlobal("window", { tenon: { getLanguage: async () => ({ preference: "system", locale: "en" }), setLanguage } });
    await loadLanguage();
    expect(t("app.newSession")).toBe("New chat");
    await chooseLanguage("zh");
    expect(setLanguage).toHaveBeenCalledWith("zh");
    expect(t("app.newSession")).toBe("新对话");
  });

  it("不在桌面端内时按浏览器语言", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { languages: ["zh-CN"] });
    await loadLanguage();
    expect(t("app.newSession")).toBe("新对话");
    vi.stubGlobal("navigator", { languages: ["fr-FR"] });
    await chooseLanguage("system");
    expect(t("app.newSession")).toBe("New chat");
  });
});
