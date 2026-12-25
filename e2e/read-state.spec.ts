import { expect, test } from "@playwright/test";
import { send, showActivity, withDesktop } from "./desktop";

test("后台收到失败仍需处理，回到前台看到末尾才算已读", async () => {
  await withDesktop("mock", async start => {
    const page = await start();
    await showActivity(page);
    const nav = page.getByRole("navigation");
    const title = "调整侧栏间距";
    const needs = nav.getByRole("region", { name: "需要你", exact: true });
    await nav.getByText(title, { exact: true }).click();
    await send(page, "模拟出错");
    // Playwright 默认模拟前台焦点。只切换测试文档，不抢用户桌面焦点。
    await page.evaluate(() => {
      document.hasFocus = () => false;
      window.dispatchEvent(new Event("blur"));
    });
    await expect(needs).toContainText(title);
    await page.evaluate(() => {
      document.hasFocus = () => true;
      window.dispatchEvent(new Event("focus"));
    });
    await expect(needs).not.toContainText(title);
  });
});

test("往上翻时新回复保留未读，滚到末尾再清除", async () => {
  await withDesktop("mock", async start => {
    const page = await start();
    await showActivity(page);
    const row = page.getByRole("navigation").locator("[data-session-id]").filter({ hasText: "整理依赖版本（长任务）" });
    const unread = row.getByRole("img", { name: "有未读回复" });
    await row.click();
    await expect(unread).toHaveCount(0);
    await send(page, "完整构建");
    await expect(page.getByRole("button", { name: "停止", exact: true })).toBeVisible();
    await page.locator(".tn-feed > *").hover();
    await page.mouse.wheel(0, -600);
    const bottom = page.getByRole("button", { name: /^回到底部/ });
    await expect(bottom).toBeVisible();
    await expect(unread).toBeVisible();
    await bottom.click();
    await expect(bottom).toBeHidden();
    await expect(unread).toHaveCount(0);
  });
});
