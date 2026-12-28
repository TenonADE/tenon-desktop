import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collaboration, createAgent, newAgent, shot, showActivity, withDesktop } from "./desktop";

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
    const nav = page.getByRole("navigation");
    await expect(nav.getByText("新建你的第一个 Domo").or(nav.getByText("添加项目", { exact: true })))
      .toHaveText(["新建你的第一个 Domo", "添加项目"]);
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

test("真实 daemon · 从侧栏空状态创建第一个 Domo，切换视图后用加号再建一个", async () => {
  await collaboration(async (page) => {
    const section = page.getByRole("navigation").getByRole("region", { name: "Domo", exact: true });
    const first = section.getByRole("button", { name: /新建你的第一个 Domo/ });
    const add = section.getByRole("button", { name: "新建 Domo", exact: true });
    await expect(section.getByRole("heading", { name: "Domo" })).toBeVisible();
    await expect(add).toBeVisible();
    await expect(first.locator("[data-avatar]")).toBeVisible();
    await expect(first).toContainText("把任务委派给其他 Agent");
    await expect(page.getByRole("main").getByRole("region", { name: "Domo" })).toHaveCount(0);
    await first.click();
    await createAgent(page, page.getByRole("dialog", { name: "新建 Domo" }), "发布");
    await expect(first).toHaveCount(0);
    await expect(section.getByRole("listitem")).toHaveCount(1);
    await showActivity(page);
    await newAgent(page, "反馈");
    await expect(section.getByRole("listitem")).toHaveCount(2);
    await expect(section.getByText("发布", { exact: true })).toBeVisible();
    await expect(section.getByText("反馈", { exact: true })).toBeVisible();
  });
});
