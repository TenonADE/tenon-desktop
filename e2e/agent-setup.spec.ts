// 安装和登录 Agent：引导第 1 步和首页提示。安装走真实的主进程，运行的是假程序；登录换成只记下参数。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { fakeInstaller, withDesktop, withoutAssistants } from "./desktop";

const none = { agy: "not-installed", grok: "not-installed" };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const row = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });
const setAgent = (page: Page, harness: string, status: string) => page.evaluate(([key, value]) => { window.agents[key] = value; }, [harness, status] as const);

/** 退出引导后仍在设置里，这时不用再打开。 */
async function openSettings(page: Page, section: string) {
  const sections = page.getByRole("group", { name: "设置分类" });
  if (!await sections.isVisible()) await page.keyboard.press("ControlOrMeta+,");
  await sections.getByRole("button", { name: section, exact: true }).click();
}

async function openGuide(page: Page) {
  await openSettings(page, "通用");
  await button(page, "重新打开").click();
}

async function setProxy(page: Page, on: boolean) {
  await openSettings(page, "Agent");
  const toggle = page.getByRole("checkbox", { name: "使用系统代理" });
  await toggle.setChecked(on);
  await expect(toggle).toBeEnabled();
}

/** 模拟 daemon，agents 是各 Agent 的状态，没写的能用的都算没装。 */
async function desktop(agents: Record<string, string>, run: (page: Page, bin: string, app: ElectronApplication) => Promise<void>) {
  await withDesktop("mock", async (start, home, electron) => {
    const page = await start();
    const bin = await fakeInstaller(electron(), home);
    await withoutAssistants(page, agents);
    await expect(page.getByRole("region", { name: "这台电脑上还没有能用的 Agent" })).toBeVisible();
    await run(page, bin, electron());
  });
}

/** 开始用官方脚本安装。npm 显示未检测到，说明用的是假的登录 shell。 */
async function install(page: Page, name: string) {
  await button(page, `安装 ${name}`).click();
  const dialog = page.getByRole("dialog", { name: `安装 ${name.split(" · ")[0]}`, exact: true });
  await expect(dialog.getByRole("radio", { name: /npm/ })).toBeDisabled();
  await expect(dialog.getByText("未检测到")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "官方脚本（推荐）" })).toBeChecked();
  await button(page, "查看安装命令").click();
  await expect(dialog.getByText(/^curl -fsSL/)).toBeVisible();
  await dialog.getByRole("button", { name: "安装", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("安装成功后自动变为可用，能进下一步", async () => {
  await desktop(none, async (page, bin) => {
    await openGuide(page);
    await expect(heading(page, "先安装一个 Agent")).toBeVisible();
    await expect(button(page, "下一步")).toBeDisabled();
    await expect(button(page, "跳过")).toBeEnabled();
    await button(page, "更多：Antigravity、Cursor、Grok、Pi").click();
    await expect(button(page, "安装 Pi")).toBeVisible();
    await install(page, "Codex");
    await expect(row(page, "Codex")).toContainText("正在安装，跳过后会继续");
    // 可以同时装几个。
    await install(page, "Claude Code · personal");
    await expect(button(page, "取消 Claude Code · personal")).toBeVisible();
    await setAgent(page, "codex", "ready");
    await setAgent(page, "claude", "not-logged-in");
    writeFileSync(join(bin, "outcome"), "echo exit 0");
    writeFileSync(join(bin, "release"), "");
    await expect(row(page, "Codex")).toContainText("已登录");
    await expect(row(page, "Claude Code · personal")).toContainText("未登录");
    await expect(heading(page, "这台电脑上的 Agent")).toBeVisible();
    await expect(button(page, "跳过")).toHaveCount(0);
    await button(page, "下一步").click();
    await expect(heading(page, "选择外观和功能")).toBeFocused();
  });
});

test("可以取消，网络失败后重试或换种方式，其他失败能看输出", async () => {
  await desktop(none, async (page, bin) => {
    await openGuide(page);
    await install(page, "Codex");
    await expect.poll(() => existsSync(join(bin, "proxies"))).toBe(true);
    await button(page, "取消 Codex").click();
    await expect(row(page, "Codex")).toContainText("未安装 · 使用 ChatGPT 账号");

    writeFileSync(join(bin, "release"), "");
    writeFileSync(join(bin, "outcome"), "echo 'curl: (6) Could not resolve host: chatgpt.com' >&2; exit 6");
    await install(page, "Codex");
    await expect(row(page, "Codex")).toContainText("安装失败：无法连接下载地址，请检查网络或代理");
    writeFileSync(join(bin, "outcome"), "echo 'echo preparing; echo Error: disk is full; exit 1'");
    await button(page, "重试 Codex").click();
    await expect(row(page, "Codex")).toContainText("安装失败：Error: disk is full");
    await row(page, "Codex").getByRole("button", { name: "详情" }).click();
    await expect(row(page, "Codex").getByText(/preparing/)).toBeVisible();

    await button(page, "换种方式 Codex").click();
    const dialog = page.getByRole("dialog", { name: "安装 Codex" });
    await expect(dialog.getByRole("radio", { name: "Homebrew" })).toBeChecked();
    await setAgent(page, "codex", "ready");
    await dialog.getByRole("button", { name: "安装", exact: true }).click();
    await expect(row(page, "Codex")).toContainText("已登录");
  });
});

test("跳过和退出引导后继续安装，首页提示里能看到，装好后恢复输入框", async () => {
  await desktop(none, async (page, bin) => {
    await openGuide(page);
    await install(page, "Codex");
    await button(page, "跳过").click();
    await expect(heading(page, "选择外观和功能")).toBeFocused();
    await button(page, "上一步").click();
    await expect(row(page, "Codex")).toContainText("正在安装，跳过后会继续");
    await button(page, "退出引导").click();
    await page.keyboard.press("ControlOrMeta+n");
    const setup = page.getByRole("region", { name: "这台电脑上还没有能用的 Agent" });
    await expect(setup).toContainText("正在安装，可以先去做别的");
    await setAgent(page, "codex", "ready");
    writeFileSync(join(bin, "outcome"), "echo exit 0");
    writeFileSync(join(bin, "release"), "");
    await expect(setup).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "消息" })).toBeVisible();
  });
});

test("点登录后切回窗口自动检测，安装和登录都跟随系统代理开关", async () => {
  await desktop({ ...none, codex: "not-logged-in", pi: "not-logged-in" }, async (page, bin, app) => {
    await app.evaluate(({ ipcMain }) => {
      const calls: unknown[] = [];
      Object.assign(globalThis, { calls });
      ipcMain.removeHandler("desktop:agent:login");
      ipcMain.handle("desktop:agent:login", (_event, ...args) => { calls.push(args); });
    });
    const calls = () => app.evaluate(() => (globalThis as unknown as { calls: unknown[] }).calls);
    writeFileSync(join(bin, "release"), "");
    writeFileSync(join(bin, "outcome"), "exit 1");

    await setProxy(page, false);
    await openGuide(page);
    await expect(heading(page, "登录你的 Agent")).toBeVisible();
    await expect(row(page, "Pi")).toContainText("再输入 /login");
    await button(page, "登录 Codex").click();
    await expect.poll(calls).toEqual([["codex", false]]);
    await install(page, "Claude Code · personal");
    await expect(row(page, "Claude Code · personal")).toContainText("安装失败");
    expect(readFileSync(join(bin, "proxies"), "utf8")).toBe("[]\n");
    await button(page, "退出引导").click();

    await setProxy(page, true);
    await openGuide(page);
    await button(page, "登录 Codex").click();
    await expect.poll(calls).toEqual([["codex", false], ["codex", true]]);
    await button(page, "重试 Claude Code · personal").click();
    await expect.poll(() => readFileSync(join(bin, "proxies"), "utf8")).toBe("[]\n[http://127.0.0.1:7890]\n");

    await setAgent(page, "codex", "ready");
    await expect(row(page, "Codex")).toContainText("未登录");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(row(page, "Codex")).toContainText("已登录");
    await expect(button(page, "下一步")).toBeEnabled();
  });
});
