import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseOption, seedLanguage, send, withDesktop } from "./desktop";

const shots = "/tmp/tn-w3-small";
mkdirSync(shots, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, name + ".png"), animations: "disabled" });
const time = (page: Page) => page.locator("[data-step-time]").filter({ hasText: /\d/ });

async function open(page: Page, title: string) {
  await page.getByRole("button", { name: /^(搜索|Search)$/ }).click();
  await page.getByRole("combobox").last().fill(title);
  await page.getByRole("option", { name: new RegExp(title) }).first().click();
}

test("模拟 daemon · 步骤和每轮用时：进行中每秒走，做完固定，中断的一轮也写", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await open(page, "Claude 用量");
    await page.getByRole("button", { name: /运行了 1 条命令/ }).last().click();
    await expect(time(page).last()).toHaveText("12 秒");
    await page.waitForTimeout(500);
    await shot(page, "step-time-done-light");

    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await send(page, "跑一次完整构建");
    await page.getByRole("button", { name: /pnpm build/ }).first().click();
    await expect(time(page)).toHaveText("2 秒");
    await shot(page, "step-time-running-light");
    await expect(time(page)).toHaveText("3 秒");
    await expect(page.locator("[data-turn-stats]")).toHaveText(/^\d\d:\d\d · 用时 \d 秒/);
    await expect(page.locator(".tn-card [data-turn-stats]")).toHaveCount(0);
    await expect(time(page)).toHaveText(/^\d 秒$/);

    // 没有回复就被停止：步骤没有结束时间，不写；这一轮写在状态里。
    await send(page, "再跑一次完整构建");
    await expect(time(page)).toHaveCount(1);
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "停止" }).click();
    await expect(page.getByText("已中断", { exact: true })).toBeVisible();
    await expect(page.locator("[data-turn-stats]").last()).toHaveText(/^\d\d:\d\d · 用时 \d 秒/);
    await shot(page, "turn-interrupted-light");
  });
});

test("模拟 daemon · 命令太长时只截命令，用时和前面的摘要保持完整", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await send(page, "跑一条长命令");
    const row = page.getByRole("button", { name: /运行了 1 条命令.*正在运行 ls/ });
    await expect(row).toBeVisible();
    const done = row.getByText("运行了 1 条命令", { exact: true });
    expect(await done.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const command = row.getByText(/^正在运行 ls/);
    expect(await command.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
    const elapsed = page.locator(".tn-feed").getByText(/^\d+ 秒$/).last();
    expect(await elapsed.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    })).toBe(1);
    await shot(page, "long-command-light");
  });
});

test("模拟 daemon · Agent 自带的提问：选项的说明直接写出来", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await send(page, "来一个带说明的提问");
    await expect(page.getByText("直接点创建也行。")).toBeVisible();
    const option = page.getByRole("button", { name: "必填，由用户起", exact: true });
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
    await shot(page, "question-described-light");
    await page.getByRole("button", { name: "提交" }).click();
    await expect(page.getByText("记下了。")).toBeVisible();
  });
});

test("模拟 daemon · 默认项写出实际模型；Agent 运行中 @ 任务直接插话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const box = page.getByRole("textbox", { name: "消息" });
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    await expect(page.getByRole("option")).toHaveText([/^跟随默认现在用 Opus 5.6/, /^Opus 5.6/, /^Sonnet 5.6/, /^Haiku 5.5/]);
    await shot(page, "default-model-light");
    // 没有说明默认模型的 Agent 保持原样。
    await page.getByRole("menuitemradio", { name: /codex/i }).first().click();
    await expect(page.getByRole("option", { name: /^跟随默认 由 Agent 自己决定/ })).toBeVisible();
    await page.getByRole("menuitemradio", { name: /claude/i }).first().click();
    await page.keyboard.press("Escape");

    await send(page, "跑测试");
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();
    await box.fill("参考 @核对开发");
    await page.getByRole("option", { name: /核对开发流程/ }).click();
    await expect(page.getByRole("button", { name: "插话" })).toBeEnabled();
    await box.press("Enter");
    await expect(page.getByText("参考 @核对开发流程", { exact: true })).toBeVisible();
    await expect(page.getByRole("list", { name: "排队的内容" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();
    await shot(page, "steer-reference-light");
  });
});

test("模拟 daemon · 基础说明按电脑分别开关", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "Agent", exact: true }).click();
    const group = page.getByRole("region", { name: "基础说明与提问" });
    const base = group.getByRole("checkbox", { name: "附上基础说明" });
    const computer = page.getByRole("combobox", { name: "设置哪台电脑" });
    await expect(base).toBeChecked();
    // 等 daemon 回了结果才改变勾选。
    await base.click();
    await expect(base).not.toBeChecked();
    await group.scrollIntoViewIfNeeded();
    await shot(page, "instructions-light");
    await chooseOption(page, computer, /^MacBook/);
    await expect(base).toBeChecked();
    await chooseOption(page, computer, /^本机/);
    await expect(base).not.toBeChecked();
  });
});

test("模拟 daemon · 英文深色和窄窗口", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    seedLanguage(join(home, "profile"), "en");
    const page = await start();
    await electron().evaluate(({ BrowserWindow, nativeTheme }) => {
      nativeTheme.themeSource = "dark";
      BrowserWindow.getAllWindows()[0]!.setSize(760, 620);
    });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(760);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Assistants", exact: true }).click();
    const group = page.getByRole("region", { name: "Instructions & questions" });
    await expect(group.getByRole("checkbox", { name: "Add basic instructions" })).toBeChecked();
    await group.scrollIntoViewIfNeeded();
    await shot(page, "instructions-en-dark");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    await expect(page.getByRole("option", { name: /^Use the default Currently Opus 5.6/ })).toBeVisible();
    await shot(page, "default-model-en-dark");
    await page.keyboard.press("Escape");
    await open(page, "Claude 用量");
    await page.locator("[data-turn-stats]").last().waitFor();
    await page.getByRole("button", { name: /1 command/ }).last().click();
    await expect(time(page).last()).toHaveText("12s");
    // 等展开动画结束。
    await page.waitForTimeout(500);
    await shot(page, "step-time-en-dark");
  });
});
