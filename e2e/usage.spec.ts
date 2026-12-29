import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseOption, seedLanguage, withDesktop } from "./desktop";

const shots = "/tmp/tn-w2-usage";
mkdirSync(shots, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, name + ".png"), animations: "disabled" });

async function open(page: Page, title: string) {
  await page.getByRole("button", { name: /^(搜索|Search)$/ }).click();
  await page.getByRole("combobox").last().fill(title);
  await page.getByRole("option", { name: new RegExp(title) }).first().click();
  await expect(page.locator("[data-turn-stats]").last()).toBeVisible();
}
/** 模拟 daemon 没有“请求”插件，直接加进它返回的列表。 */
async function addRequestsPanel(page: Page) {
  await page.addInitScript(() => {
    const parse = JSON.parse;
    JSON.parse = (text: string, ...rest) => {
      const message = parse(text, ...rest);
      if (message?.result?.type === "PluginList") message.result.plugins.push({ type: "PluginInfo", builtin: true, enabled: true, status: "idle", manifest: {
        id: "requests", name: "Requests", version: "0.1.0", api: 1, entry: "dist/main.mjs", activation: "onDemand",
        contributes: { panels: [{ id: "requests", title: "请求", icon: "activity", kind: "web", entry: "ui/index.html", requires: "session" }] },
      } });
      return message;
    };
  });
  await page.reload();
}
const agent = "Domo：跟进导出功能";
const stats = (page: Page) => page.locator("[data-turn-stats]").last();

async function details(page: Page, button: RegExp) {
  await page.getByRole("main").getByRole("button", { name: button }).click();
  const popup = page.getByRole("dialog");
  await expect(popup).toHaveCSS("opacity", "1");
  return popup;
}

test("模拟 daemon · 用量明细按 Agent 报告的数据显示，缺的不写 0", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await open(page, "Claude 用量");
    await expect(stats(page)).toHaveText(/^\d\d:\d\d · 用时 48 秒 · 本对话累计 \$1\.28$/);
    await expect(page.locator("[data-turn-stats]").first()).toHaveText(/^\d\d:\d\d · 用时 1 分 35 秒$/);
    // 主行只显示时间和累计费用。悬停仍可查 4 次请求共生成 30 秒的输出速度。
    await stats(page).hover();
    const output = page.getByText("输出 3.5K token · 118 token/秒", { exact: true });
    await expect(output).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(output).toBeHidden();
    await shot(page, "turn-end");
    let popup = await details(page, /^上下文 37%/);
    for (const text of ["73.6K / 200K", "Claude 额度", "更新于", "$1.28", "有些请求没有报告输出"]) await expect(popup).toContainText(text);
    await expect(popup.getByRole("row")).toHaveText([/^token 用量输入输出缓存命中token\/秒$/, /^本轮.+%118$/, /^整个对话.+%118$/]);
    // 分类占用、缓存到期和附加内容平时收起。
    await expect(popup).not.toContainText("对话消息");
    await popup.getByRole("button", { name: "明细" }).click();
    for (const text of ["系统提示3.1K", "对话消息48.4K", "后过期", "Tenon 附加的内容"]) await expect(popup).toContainText(text);
    // 没有“请求”面板时不能打开，仍能逐次查看。
    await expect(popup.getByRole("button", { name: "全部" })).toHaveCount(0);
    await expect(popup).toContainText(/ · 180 token\/秒 · 等首字 0\.5 秒 · claude-opus-5-6输入 72\.4K（命中 93%） · 输出 1,350 · 共 8\.0 秒/);
    await expect(popup.locator("[data-request]")).toHaveCount(11);
    await shot(page, "details-light");
    // 悬停和方向键都能逐条看。
    await popup.locator("[data-request]").nth(6).hover();
    await expect(popup).toContainText("子 Agent · claude-haiku-5-5输入 7.3K（命中 29%）");
    await shot(page, "details-hover");
    const chart = popup.getByRole("listbox", { name: "最近的请求" });
    await page.mouse.move(0, 0);
    await chart.focus();
    await chart.press("ArrowLeft");
    await expect(chart.getByRole("option").nth(9)).toHaveAttribute("aria-selected", "true");
    await chart.press("Enter");
    await expect(popup).toBeVisible();
    await page.keyboard.press("Escape");

    await open(page, "Codex 用量");
    await expect(stats(page)).toHaveText(/^\d\d:\d\d · 用时 48 秒$/);
    popup = await details(page, /^上下文/);
    await expect(popup.getByRole("row").first()).toHaveText("token 用量输入输出缓存命中");
    await expect(popup).not.toContainText("速度");
    await expect(popup).not.toContainText("费用");
    await expect(popup).not.toContainText("过期");
    await page.keyboard.press("Escape");

    await open(page, "Pi 用量");
    await expect(stats(page)).toHaveText(/ · 本次运行 \$0\.083$/);
    popup = await details(page, /^上下文/);
    await expect(popup).toContainText("费用（本次运行）$0.083");
    await page.keyboard.press("Escape");

    await open(page, "agy 用量");
    popup = await details(page, /^上下文/);
    await expect(popup).toContainText("26K / 1M");
    await page.keyboard.press("Escape");

    // Grok 没有占用，每条是一整轮的合计。
    await open(page, "Grok 用量");
    await expect(page.getByRole("button", { name: /^上下文/ })).toHaveCount(0);
    popup = await details(page, /^用量$/);
    await expect(popup).toContainText("4 次请求合计 · grok-5");
    await expect(popup.getByRole("region", { name: "上下文" })).toHaveText("上下文明细");
    await shot(page, "details-grok");
  });
});

test("模拟 daemon · 从用量明细打开请求面板", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await addRequestsPanel(page);
    await open(page, "Claude 用量");
    const tab = page.getByRole("tab", { name: "请求" });
    const chart = page.getByRole("dialog").getByRole("listbox", { name: "最近的请求" });
    const ways = [
      (popup: Locator) => popup.getByRole("button", { name: "全部" }).click(),
      () => chart.getByRole("option").nth(6).click(),
      () => chart.press("Enter"),
    ];
    for (const go of ways) {
      const popup = await details(page, /^上下文 37%/);
      await go(popup);
      await expect(popup).toHaveCount(0);
      await expect(tab).toBeVisible();
      await tab.hover();
      await page.getByRole("button", { name: /^关闭.*请求/ }).click();
      await expect(tab).toHaveCount(0);
    }
  });
});

test("模拟 daemon · Domo 快满时提示，整理后仍是同一个对话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await open(page, agent);
    const hint = page.getByRole("note").filter({ hasText: "上下文快满了" });
    await expect(hint).toBeVisible();
    await shot(page, "hint-80");
    await expect(page.getByText("上下文整理没有成功，接着用原来的")).toBeVisible();
    await expect(page.getByText("Runtime start failed")).toBeVisible();
    const popup = await details(page, /^上下文 82%/);
    await expect(popup.getByRole("button", { name: "整理上下文" })).toBeEnabled();
    await expect(popup).toContainText("费用（上次整理或换 Agent 后）");
    await popup.getByRole("button", { name: "整理上下文" }).hover();
    await expect(page.getByText("要点会带过去")).toBeVisible();
    await page.mouse.move(0, 0);
    await shot(page, "details-super-agent");
    await page.keyboard.press("Escape");

    await hint.getByRole("button", { name: "整理上下文" }).click();
    await expect(hint).toHaveCount(0);
    const rows = page.getByRole("region", { name: /^较早的上下文已整理/ });
    await expect(rows).toHaveCount(2);
    await expect(page.getByText("盯着导出功能，周五前别发布").first()).toBeVisible();
    await rows.last().getByRole("button", { name: "查看内容" }).click();
    await expect(page.getByText("你之前说过的话 · 3 条 · 约 1.8K token · 另有 12 条没带上")).toBeVisible();
    await expect(page.getByText("Domo · 没有取到内容")).toBeVisible();
    // 等展开动画结束，再滚到最后一段。
    await page.waitForTimeout(600);
    await page.getByText("最近的对话 · 2 条 · 约 62 token").scrollIntoViewIfNeeded();
    await shot(page, "timeline");

    // 普通任务没有整理入口。
    await open(page, "Claude 用量");
    await expect((await details(page, /^上下文/)).getByRole("button", { name: "整理上下文" })).toHaveCount(0);
  });
});

test("模拟 daemon · 自动整理的阈值按电脑分别设置", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "Domo 与协作" }).click();
    const group = page.getByRole("region", { name: "Domo 自动整理上下文" });
    const percent = group.getByRole("combobox", { name: "用到多少时整理" });
    const computer = page.getByRole("combobox", { name: "设置哪台电脑" });
    await expect(percent).toHaveAttribute("data-value", "65");
    await chooseOption(page, percent, "80%");
    await expect(percent).toHaveAttribute("data-value", "80");
    await group.scrollIntoViewIfNeeded();
    await shot(page, "settings");
    await chooseOption(page, computer, /^MacBook/);
    await expect(percent).toHaveAttribute("data-value", "65");
    await chooseOption(page, percent, "关闭");
    await expect(percent).toHaveAttribute("data-value", "100");
    await chooseOption(page, computer, /^本机/);
    await expect(percent).toHaveAttribute("data-value", "80");
  });
});

test("模拟 daemon · 英文、深色和最小窗口", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    seedLanguage(join(home, "profile"), "en");
    const page = await start();
    await open(page, "Claude 用量");
    await expect(stats(page)).toHaveText(/^\d\d:\d\d · Took 48s · Chat total \$1\.28$/);
    await details(page, /^Context 37%/);
    await shot(page, "details-en");
    await page.keyboard.press("Escape");
    await open(page, agent);
    await electron().evaluate(({ BrowserWindow, nativeTheme }) => {
      nativeTheme.themeSource = "dark";
      BrowserWindow.getAllWindows()[0]!.setSize(760, 520);
    });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(760);
    const popup = await details(page, /^Context 82%/);
    const area = (await popup.boundingBox())!;
    expect(area.y).toBeGreaterThanOrEqual(0);
    expect(area.x + area.width).toBeLessThanOrEqual(760);
    await shot(page, "narrow-dark-en-details");
    await page.keyboard.press("Escape");
    await shot(page, "narrow-dark-en-hint");
    // 正在回复时不能整理，说明原因。
    await page.getByRole("textbox", { name: "Message" }).fill("Keep going");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const busy = await details(page, /^Context/);
    await expect(busy).toContainText("Available when this reply finishes");
    await expect(busy.getByRole("button", { name: "Tidy up context" })).toBeDisabled();
    await shot(page, "narrow-dark-en-blocked");
    await page.keyboard.press("Escape");
    await electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 860));
    await open(page, "Claude 用量");
    await details(page, /^Context 37%/);
    await shot(page, "details-dark");
  });
});
