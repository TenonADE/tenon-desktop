import { expect, test } from "@playwright/test";
import { chooseRuntime, disconnected, send, shot, withDesktop } from "./desktop";

test("模拟 daemon · 新会话、流式消息、工具审批与断线补推", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    await expect(nav.getByRole("heading")).toHaveText(["tenon", "website"]);
    await expect(nav.getByText("给 smoothStream 补测试")).toBeVisible();
    await shot(page, "mock-projects");

    await page.getByRole("button", { name: "新会话" }).click();
    await page.getByRole("button", { name: "tenon", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "website" }).click();
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(page.getByRole("button", { name: "website", exact: true })).toBeVisible();
    await chooseRuntime(page, "codex", "personal");
    await send(page, "检查断线补推");
    await expect(page.locator("header").getByText("Codex")).toBeVisible();
    await expect(nav.getByText("检查断线补推")).toBeVisible();
    await expect(page.getByText(/收到：「检查断线补推」/)).toBeVisible();
    await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
    await shot(page, "mock-stream");
    await page.getByRole("button", { name: "模拟断线" }).click();
    await disconnected(page, "mock");

    await expect(page.getByText("等待你审批")).toBeVisible();
    await expect(page.getByText("3 个工具调用")).toHaveCount(1);
    await shot(page, "mock-approval");
    await page.getByRole("button", { name: /^允许/ }).click();
    await expect(page.getByText("已允许")).toBeVisible();
    await expect(page.getByText(/测试全部通过。需要的话/)).toBeVisible();
    await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
    await expect(page.getByText(/收到：「检查断线补推」/)).toHaveCount(1);
    await shot(page, "mock-done");
  });
});
