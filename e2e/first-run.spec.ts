import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collaboration, createAgent, entries, shot, withDesktop } from "./desktop";

const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const sendButton = (page: Page) => page.getByRole("button", { name: "发送", exact: true });

/** 让模拟 daemon 上能用的 Agent 都变成没安装。window.ready 设为真后，重新检查会恢复原样。 */
async function withoutAssistants(page: Page) {
  await page.addInitScript(() => {
    const parse = JSON.parse;
    JSON.parse = (text: string, ...rest) => {
      const message = parse(text, ...rest);
      if ("ready" in window || typeof message !== "object") return message;
      for (const runtime of message?.result?.runtimes ?? [message?.runtime, message?.result]) {
        if (!["ready", "discovering"].includes(runtime?.discoveryStatus)) continue;
        Object.assign(runtime, { discoveryStatus: "not-installed", models: [] });
        delete runtime.defaultModelId;
        delete runtime.cliVersion;
        delete runtime.quota;
      }
      return message;
    };
  });
  await page.reload();
}

test("模拟 daemon · 新对话可以选无项目，建好后归在“无项目”里，下次仍记得", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await page.getByRole("main").getByRole("button", { name: "tenon", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "项目" });
    await expect(picker.getByRole("option").first()).toContainText("在单独的空文件夹里聊，不碰你的项目");
    await shot(page, "first-run-no-project");
    await picker.getByRole("option", { name: /^无项目/ }).click();
    await expect(page.getByRole("main").getByRole("button", { name: "无项目", exact: true })).toBeVisible();
    await box(page).fill("随便聊聊");
    await sendButton(page).click();
    await expect(page.locator("header")).toContainText("随便聊聊");
    await expect(page.getByRole("main").getByText("无项目", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await expect(page.getByRole("main").getByRole("button", { name: "无项目", exact: true })).toBeVisible();
  });
});

test("模拟 daemon · 没有能用的 Agent 时，输入框的位置写明装什么、怎么登录，重新检查后恢复", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await box(page).fill("先写好的话");
    await withoutAssistants(page);
    const setup = page.getByRole("region", { name: "这台电脑上还没有能用的 Agent" });
    await expect(setup).toBeVisible();
    await expect(box(page)).toBeHidden();
    await expect(setup.getByRole("link", { name: "怎么安装 Codex" })).toHaveAttribute("href", "https://developers.openai.com/codex/cli/");
    await expect(setup.getByRole("link", { name: "怎么安装 Cursor" })).toHaveAttribute("href", "https://cursor.com/cli");
    await expect(setup.getByText("未登录，在终端运行 agy 登录")).toBeVisible();
    // 同一个 Agent 的两个账号分得清。
    await expect(setup.getByRole("listitem").filter({ hasText: "Claude" })).toContainText(["Claude · personal", "Claude · work"]);
    await shot(page, "first-run-no-assistant");
    // 检查期间引导不消失。
    await page.evaluate(() => Object.assign(window, { ready: true }));
    await setup.getByRole("button", { name: "重新检查" }).click();
    await expect(setup.getByRole("button", { name: "正在检查" })).toBeVisible();
    await expect(box(page)).toHaveValue("先写好的话");
    await expect(setup).toBeHidden();
    await expect(sendButton(page)).toBeEnabled();
  });
});

test("真实 daemon · 后台服务没能启动时写明，能看原因，重试后连上", async () => {
  await withDesktop("first-run", async (start, home) => {
    const config = join(home, "config.json");
    writeFileSync(config, "{");
    const page = await start();
    const banner = page.getByRole("status").filter({ hasText: "后台服务没能启动" });
    await expect(banner).toBeVisible();
    await expect(page.getByText(/正在连接/)).toHaveCount(0);
    await shot(page, "first-run-daemon-failed");
    await banner.getByRole("button", { name: "查看原因" }).click();
    await expect(page.getByRole("dialog")).toContainText(/退出码 \d/);
    await page.waitForTimeout(600);
    await shot(page, "first-run-daemon-why");
    await page.keyboard.press("Escape");
    // 弹窗退场后再修好配置，否则后台的自动重连会先恢复，按钮随之消失。
    const retry = banner.getByRole("button", { name: "重试" });
    await retry.click({ trial: true });
    rmSync(config);
    await retry.click();
    await expect(banner).toBeHidden();
    await expect(box(page)).toBeEditable();
  });
});

test("真实 daemon · 后台服务正在更新时只写正在连接，更新中断后仍连不上才写没能启动", async () => {
  await withDesktop("first-run-updating", async (start, home) => {
    writeFileSync(join(home, "config.json"), "{");
    mkdirSync(join(home, ".updating"));
    const page = await start();
    const banner = page.getByRole("status").filter({ hasText: "后台服务没能启动" });
    await expect(page.getByText(/正在连接/)).toBeVisible();
    // 留够几轮拨号的时间。
    await page.waitForTimeout(4000);
    await expect(banner).toHaveCount(0);
    rmSync(join(home, ".updating"), { recursive: true });
    await expect(banner).toBeVisible({ timeout: 40_000 });
  });
});

test("真实 daemon · 还没有 Domo 时首页说明它做什么，从这里启用并建好，之后不再出现", async () => {
  await collaboration(async (page) => {
    const card = page.getByRole("region", { name: "Domo", exact: true }).filter({ hasText: "交给 Domo" });
    await expect(card).toContainText("拆任务、派给 Agent、验收结果");
    await shot(page, "first-run-domo");
    await box(page).fill("写到一半");
    await expect(card).toHaveCSS("opacity", "0");
    await box(page).fill("");
    await entries(page).getByRole("button", { name: "更多新建方式" }).click();
    await expect(page.getByRole("menuitem", { name: "启用 Domo", exact: true })).toContainText("拿不准时问你");
    await shot(page, "first-run-domo-menu");
    await page.keyboard.press("Escape");
    await card.getByRole("button", { name: "启用 Domo" }).click();
    const dialog = page.getByRole("dialog", { name: "新建 Domo" });
    await expect(page.getByText("Domo 已启用", { exact: true })).toBeVisible();
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(400);
    await shot(page, "first-run-domo-enabled");
    await createAgent(page, dialog, "发布");
    await entries(page).getByRole("button", { name: "新对话", exact: true }).click();
    await expect(box(page)).toBeFocused();
    await expect(card).toHaveCount(0);
  });
});
