import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseRuntime, send, shot, withDesktop } from "./desktop";

// 指定目录时另存一份，供人工核对界面。
const extra = process.env.TENON_SHOT_DIR;
async function keep(page: Page, name: string) {
  await shot(page, name);
  if (!extra) return;
  mkdirSync(extra, { recursive: true });
  await page.screenshot({ path: `${extra}/${name}.png`, animations: "disabled" });
}

test("模拟 daemon · 审批前看到改动和授权范围，显示在哪台电脑上批准", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const dock = page.getByRole("group", { name: "等你确认" });

    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await chooseRuntime(page, "claude", "personal");
    await send(page, "改配置里的超时");
    await expect(dock).toContainText("config.json +1 −1");
    await expect(dock).toContainText('"timeout": 30,');
    await expect(dock).toContainText("docs/timeout.md +2 −0新文件");
    await expect(dock).toContainText("选“本任务允许”后不再询问：修改文件。只在这个任务里有效。");
    await keep(page, "approval-edit-light-zh");
    await dock.getByRole("button", { name: /^本次允许/ }).click();
    await expect(dock).toContainText("选“总是允许”后不再询问：以「pnpm test」开头的命令。对这个项目的所有任务有效。");
    // 在这台电脑上作答，不写设备。
    await expect(page.getByText("已允许（本次）")).toBeVisible();
    await keep(page, "approval-always-light-zh");

    // 较早的任务要展开才看得到。
    await nav.getByRole("button", { name: /^再显示 \d+ 个$/ }).first().click();
    await nav.getByText("调整超时（在另一台电脑上批准）").click();
    await expect(page.getByText("已在 jasontan 上允许（本次）")).toBeVisible();
    await keep(page, "approval-elsewhere-light-zh");
  });
});

test("模拟 daemon · 英文深色下的改动和授权范围", async () => {
  await withDesktop("mock", async (start, home) => {
    mkdirSync(join(home, "profile"), { recursive: true });
    writeFileSync(join(home, "profile", "settings.json"), JSON.stringify({ language: "en", theme: { appearance: "dark" } }));
    const page = await start();
    await page.getByRole("button", { name: "New task", exact: true }).click();
    await page.getByRole("textbox", { name: "Message" }).fill("改配置里的超时");
    await page.keyboard.press("Enter");
    const dock = page.getByRole("group", { name: "Waiting for you" });
    await expect(dock).toContainText("docs/timeout.md +2 −0New file");
    await expect(dock).toContainText("“Allow for task” stops asking about: file edits. Only for this task.");
    await keep(page, "approval-edit-dark-en");
  });
});
