import { expect, test } from "@playwright/test";
import { chooseOption, seedLanguage, shot, withDesktop } from "./desktop";
import { join } from "node:path";

// 演示数据里跨电脑的项目分组，排在所有电脑之前。
const SHARED = [/^发布材料/, /^1\.0 发布说明/, /^handbook/, /^英文版/, /^landing/];

test("模拟 daemon · 界面语言：默认中文，设置里切到 English 立即生效，重启后保留", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const menuLabels = () => electron().evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label) ?? []);

    // 默认中文：主界面、审批卡、设置和菜单。
    await expect(nav.getByRole("heading")).toHaveText(["Domo", /^\d+ 件需要你$/, ...SHARED, "本机", "tenon", "website", "无项目", /^MacBook/, "mobile"]);
    await nav.getByText("查看测试配置").click();
    await expect(page.getByText("等待你审批")).toBeVisible();
    await expect(page.getByRole("button", { name: /^本次允许/ })).toBeVisible();
    await shot(page, "i18n-main-zh");
    expect(await menuLabels()).toContain("编辑");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await expect(page.getByRole("heading", { name: "设置", level: 2 })).toBeVisible();
    const language = page.getByRole("combobox", { name: "语言" });
    await expect(language).toHaveAttribute("data-value", "zh");
    await language.click();
    await expect(page.getByRole("option")).toHaveText(["跟随系统", "中文", "English"]);
    await shot(page, "i18n-settings-zh");

    // 切到 English：设置页不关闭，文案立即变化。Domo 与协作分类里有全局开关。
    await page.getByRole("option", { name: "English", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Domo & collaboration" }).click();
    await expect(page.getByText("Work with other agents")).toBeVisible();
    await page.getByRole("button", { name: "General" }).click();
    await expect(page.getByRole("heading", { name: "General", level: 3 })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Language" })).toHaveAttribute("data-value", "en");
    await shot(page, "i18n-settings-en");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", level: 2 })).toBeHidden();
    await expect(page.getByRole("heading", { name: "Settings", level: 2 })).toHaveCount(0);
    await expect(nav.getByRole("heading")).toHaveText(["Domo", /^Needs you: \d+$/, ...SHARED, "本机", "tenon", "website", "No project", /^MacBook/, "mobile"]);
    await expect(page.getByText("Waiting for your approval")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Allow once/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Deny/ })).toBeVisible();
    await shot(page, "i18n-main-en");
    expect(await menuLabels()).toContain("Edit");

    // 新会话。
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByRole("heading", { name: /^(Good |It's late)/ })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute("placeholder", /^Describe what you want to do/);
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    const claude = page.getByRole("menuitemradio", { name: /^claude\/personal/ });
    await expect(claude).toContainText("Ready");
    await expect(claude).toHaveAttribute("title", "Ready · v2.1.0");
    await page.keyboard.press("Escape");
    await shot(page, "i18n-new-session-en");

    // 选择保存在本地，重启后仍是 English。
    const reopened = await start();
    await expect(reopened.getByRole("button", { name: "New chat" })).toBeVisible();
    expect(await menuLabels()).toContain("Edit");

    // 切回中文。
    await reopened.getByRole("button", { name: "Settings", exact: true }).click();
    await chooseOption(reopened, reopened.getByRole("combobox", { name: "Language" }), "中文");
    await expect(reopened.getByRole("heading", { name: "设置", level: 2 })).toBeVisible();
    await expect(reopened.getByRole("combobox", { name: "语言" })).toHaveAttribute("data-value", "zh");
  });
});

test("模拟 daemon · 界面语言：跟随系统的选项保存为跟随系统", async () => {
  await withDesktop("mock", async (start, home) => {
    seedLanguage(join(home, "profile"), "en");
    const page = await start();
    // 跟随系统后实际语言取决于本机系统，只检查选项已保存。
    const either = (en: string, zh: string) => new RegExp(`^(${en}|${zh})$`);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "Language" }), "Follow system");
    await expect(page.getByRole("combobox", { name: either("Language", "语言") })).toHaveAttribute("data-value", "system");
    const reopened = await start();
    await reopened.getByRole("button", { name: either("Settings", "设置"), exact: true }).click();
    await expect(reopened.getByRole("combobox", { name: either("Language", "语言") })).toHaveAttribute("data-value", "system");
  });
});
