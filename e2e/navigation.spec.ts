import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { translate, type MessageKey } from "../src/shared/i18n";
import { seedLanguage, shot, withDesktop } from "./desktop";

const t = (key: MessageKey) => translate("zh", key);
const nav = (page: Page) => page.getByRole("navigation").first();
const button = (page: Page, key: MessageKey) => page.getByRole("button", { name: t(key), exact: true });
const open = (page: Page, title: string) => nav(page).getByRole("button", { name: title }).first().click();

test("模拟 daemon · 后退和前进：按钮、快捷键，去新位置清掉前进项，收起侧栏后仍可用", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const header = page.locator("header");
    const settings = page.getByRole("region", { name: t("settings.title") });
    await expect(nav(page).getByText("查看测试配置")).toBeVisible();
    await expect(button(page, "history.back")).toBeDisabled();
    await expect(button(page, "history.forward")).toBeDisabled();

    await open(page, "查看测试配置");
    await open(page, "准备报告");
    await button(page, "app.settings").click();
    await expect(settings).toBeVisible();

    await expect(button(page, "history.back")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+[");
    await expect(settings).toHaveCount(0);
    await expect(header).toContainText("准备报告");
    await page.keyboard.press("ControlOrMeta+[");
    await expect(header).toContainText("查看测试配置");
    await page.keyboard.press("ControlOrMeta+]");
    await expect(header).toContainText("准备报告");

    // 收起侧栏后按钮留在左上角，标题给它们让位。
    await page.keyboard.press("ControlOrMeta+b");
    await expect(nav(page)).toBeHidden();
    await expect.poll(async () => Math.round((await page.getByRole("main").boundingBox())!.x)).toBe(52);
    const forward = (await button(page, "history.forward").boundingBox())!;
    await expect.poll(async () => (await header.getByRole("heading").boundingBox())!.x).toBeGreaterThan(forward.x + forward.width);
    await button(page, "history.back").click();
    await expect(header).toContainText("查看测试配置");
    await button(page, "history.back").click();
    await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
    await expect(button(page, "history.back")).toBeDisabled();
    await page.keyboard.press("ControlOrMeta+b");

    // 去新位置，前进项没有了。
    await open(page, "准备报告");
    await expect(button(page, "history.forward")).toBeDisabled();
  });
});

test("模拟 daemon · 浏览记录：排列、搜索、键盘选择和点击跳转", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const header = page.locator("header");
    const dialog = page.getByRole("dialog", { name: t("history.title") });
    const rows = dialog.getByRole("option");
    await expect(nav(page).getByText("查看测试配置")).toBeVisible();
    await open(page, "查看测试配置");
    await open(page, "检查 codex CLI 更新");
    await button(page, "app.settings").click();
    await page.keyboard.press("ControlOrMeta+[");
    await expect(header).toContainText("检查 codex CLI 更新");

    // 前进项在上，当前居中，后退项在下。
    await button(page, "history.title").click();
    await expect(dialog.getByRole("heading", { name: t("history.title") })).toBeVisible();
    await expect(dialog.getByRole("combobox")).toBeFocused();
    await expect(rows).toHaveText([
      "设置刚刚", "检查 codex CLI 更新本机 / 无项目当前", "查看测试配置本机 / tenon刚刚", "新对话本机 / tenon刚刚",
    ]);
    await expect(rows.nth(1)).toHaveAttribute("aria-current", "true");

    // 只搜标题、电脑和项目名，不搜 Agent 和时间。
    await page.keyboard.type("本机 tenon");
    await expect(rows).toHaveText([/^查看测试配置/, /^新对话/]);
    await dialog.getByRole("combobox").fill("claude");
    await expect(dialog.getByText(t("palette.empty"))).toBeVisible();
    await dialog.getByRole("combobox").fill("");
    await expect(rows).toHaveCount(4);

    // 上下键和回车，跳过去后前进项还在。
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(2)).toHaveAttribute("data-highlighted");
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(header).toContainText("查看测试配置");
    await page.keyboard.press("ControlOrMeta+]");
    await expect(header).toContainText("检查 codex CLI 更新");

    await page.keyboard.press("ControlOrMeta+Shift+h");
    await rows.filter({ hasText: "设置" }).first().click();
    await expect(page.getByRole("region", { name: t("settings.title") })).toBeVisible();
    await expect(button(page, "history.forward")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+]");
    await expect(page.getByRole("region", { name: t("settings.title") })).toBeVisible();

    // 还没建的话题按类型写，点它回到那个话题的新建页。
    await page.keyboard.press("ControlOrMeta+[");
    await open(page, "Domo：官网改版");
    await header.getByRole("button", { name: t("topic.open") }).click();
    await expect(page.getByRole("heading", { name: t("topic.heading") })).toBeVisible();
    await button(page, "app.newSession").click();
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await expect(rows.nth(0)).toHaveText("新对话本机 / tenon当前");
    await expect(rows.nth(1)).toHaveText("新话题本机 / Domo：官网改版 · 话题刚刚");
    await page.waitForTimeout(300);
    await shot(page, "history-topic");
    await rows.nth(1).click();
    await expect(page.getByRole("heading", { name: t("topic.heading") })).toBeVisible();
    await expect(header).toContainText("Domo：官网改版");
  });
});

test("模拟 daemon · 浏览记录：新对话回到原来那台电脑和项目，还没发的话题保留选过的 Agent", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const main = page.getByRole("main");
    const box = page.getByRole("textbox", { name: "消息" });
    const dialog = page.getByRole("dialog", { name: t("history.title") });
    const rows = dialog.getByRole("option");
    await expect(box).toBeFocused();
    await main.getByRole("button", { name: "tenon", exact: true }).click();
    await page.getByRole("dialog", { name: "项目" }).getByRole("option", { name: /^无项目/ }).click();
    await box.fill("帮我想三个周末去处");
    await open(page, "准备报告");

    const mac = nav(page).getByRole("button", { name: "MacBook", exact: true }).first();
    await mac.scrollIntoViewIfNeeded();
    await mac.click({ button: "right" });
    await page.getByRole("menuitem", { name: "新建对话" }).click();
    await expect(box).toHaveValue("");
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await expect(rows).toHaveText(["新对话MacBook / mobile当前", /^准备报告/, "新对话本机 / 无项目刚刚"]);
    await shot(page, "history-drafts");
    await rows.nth(2).click();
    await expect(box).toHaveValue("帮我想三个周末去处");
    await expect(main.getByRole("button", { name: "无项目", exact: true })).toBeVisible();

    await open(page, "Domo：官网改版");
    await page.locator("header").getByRole("button", { name: t("topic.open") }).click();
    const runtime = main.locator("button[data-harness]");
    await runtime.click();
    await page.getByRole("menuitemradio", { name: /^codex/ }).first().click();
    await page.keyboard.press("Escape");
    await expect(runtime).toHaveAttribute("data-harness", "codex");
    await button(page, "app.newSession").click();
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await rows.filter({ hasText: /^新话题/ }).click();
    await expect(page.getByRole("heading", { name: t("topic.heading") })).toBeVisible();
    await expect(runtime).toHaveAttribute("data-harness", "codex");
  });
});

test("模拟 daemon · Agent 的品牌图标都能显示，英文界面有对应文案", async () => {
  await withDesktop("mock", async (start, home) => {
    seedLanguage(join(home, "profile"), "en");
    const page = await start();
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    for (const mark of ["claude", "codex", "pi", "agy", "grok", "cursor"]) {
      await expect(page.getByRole("menu").locator(`svg[data-mark="${mark}"]`).first()).toBeVisible();
    }
    await page.keyboard.press("Escape");
    for (const name of ["Collapse sidebar", "Go back", "Go forward", "Search", "By status", "History"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
  });
});
