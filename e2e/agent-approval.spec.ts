import { expect, test } from "@playwright/test";
import { chooseOption, openFromSearch, shot, showAll, withDesktop } from "./desktop";

test("模拟 daemon · agent 审批：设置开关、上级判断中、上级已批准（中英文）、插件活动行", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();

    // 设置：委派区的两个开关，普通会话默认关、super agent 默认开，改完重新打开仍保留。
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "Domo 与交办" }).click();
    const settings = page.getByRole("region", { name: "设置" });
    const sessions = settings.getByRole("checkbox", { name: "普通对话的助手审批" });
    const superAgent = settings.getByRole("checkbox", { name: "Domo 审批" });
    await expect(sessions).not.toBeChecked();
    await expect(superAgent).toBeChecked();
    await expect(settings).toContainText("提问、密码、表单和网址确认始终交给你");
    await shot(page, "agent-approval-settings-zh");
    await sessions.click();
    await superAgent.click();
    await expect(sessions).toBeChecked();
    await expect(superAgent).not.toBeChecked();
    await page.keyboard.press("Escape");
    // 停在上次的分类。
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await expect(sessions).toBeChecked();
    await expect(superAgent).not.toBeChecked();
    await superAgent.click();
    await expect(superAgent).toBeChecked();
    await page.keyboard.press("Escape");

    // 上级会话判断中：审批卡立即可操作，人仍可直接作答。
    await openFromSearch(page, "受托：运行迁移（上级判断中）");
    await expect(page.getByText("上级对话正在判断，你仍可直接作答")).toBeInViewport();
    await expect(page.getByRole("button", { name: /^本次允许/ })).toBeVisible();
    await shot(page, "agent-approval-reviewing-zh");

    // 同一张卡切到英文再看一次，然后人先作答，判断中标记消失。
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "通用", exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
    await page.getByRole("button", { name: "Domo & delegation" }).click();
    await expect(page.getByRole("checkbox", { name: "Assistant approval for regular chats" })).toBeChecked();
    await shot(page, "agent-approval-settings-en");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByText("The parent chat is reviewing — you can still answer yourself")).toBeInViewport();
    await shot(page, "agent-approval-reviewing-en");
    await page.getByRole("button", { name: /^Allow once/ }).click();
    await expect(page.getByText("Allowed (once)")).toBeVisible();
    await expect(page.getByText("is reviewing")).toHaveCount(0);

    // 上级已批准：英文先看，再切回中文看；会话标题可点击跳到上级会话。
    await openFromSearch(page, "受托：读取配置（上级已批准）");
    // 消息流是虚拟列表，等条目真正进入视口再截图。
    const byEn = page.getByRole("button", { name: "Approved by Domo 协调（唤醒）" });
    await expect(byEn).toBeInViewport();
    await expect(page.getByText(/Reading the test configuration is in scope\./)).toBeVisible();
    await shot(page, "agent-approval-approved-en");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "General", exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "Language" }), "中文");
    await page.getByRole("button", { name: "返回", exact: true }).click();
    const byZh = page.getByRole("button", { name: "由 Domo 协调（唤醒） 批准" });
    await expect(byZh).toBeInViewport();
    await shot(page, "agent-approval-approved-zh");
    await byZh.click();
    await expect(page.locator("header").getByText("Domo 协调（唤醒）", { exact: true })).toBeVisible();
    await expect(page.getByText("由插件 Domo 唤醒")).toBeInViewport();

    // 插件活动：准备工作区、轮次钩子各占一行，写回失败用错误色，进度文字取最新一条。
    await showAll(page);
    await nav.getByText("镜像：修复登录页暗色样式").click();
    await expect(page.getByText("Remote hand · 准备工作文件夹 · 已完成 · 镜像就绪")).toBeVisible();
    await expect(page.getByText("Remote hand · 这一轮开始前 · 已完成 · 同步镜像").first()).toBeVisible();
    await expect(page.getByText("Remote hand · 这一轮结束时 · 失败 · 写回冲突：src/login.css")).toBeInViewport();
    await shot(page, "plugin-activity");
  });
});
