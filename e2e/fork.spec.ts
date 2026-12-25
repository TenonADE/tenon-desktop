import { expect, test } from "@playwright/test";
import { openFromSearch, send, withDesktop } from "./desktop";

test("模拟 daemon · 分叉点写明出处，能展开前文，发消息后留在原位", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(page.getByRole("navigation").getByText("Domo：官网改版")).toBeVisible();
    await openFromSearch(page, "总结这个项目（分叉）");
    const mark = page.getByRole("region", { name: "从这里分叉" });
    await expect(mark.getByRole("button", { name: "来自「总结这个项目」" })).toBeVisible();
    await expect(mark).toContainText("接在这条回复之后：Tenon 管理跨设备会话");
    await expect(mark.getByTitle(/^接在这条回复之后：Tenon 管理跨设备会话/)).toBeVisible();
    const reply = page.locator(".tn-feed .tn-card").getByText("Tenon 管理跨设备会话。");
    await expect(reply).toHaveCount(0);

    await send(page, "接着往下说");
    const said = page.locator(".tn-feed").getByText("接着往下说", { exact: true });
    await expect(said).toBeVisible();
    const order = async () => (await mark.boundingBox())!.y < (await said.boundingBox())!.y;
    expect(await order()).toBe(true);

    await mark.getByRole("button", { name: "查看之前的对话" }).click();
    await expect(reply).toBeInViewport();
    await expect(mark).toBeInViewport();
    // 前文插进来后要重新量高度，等位置稳定。
    await expect.poll(async () => (await reply.boundingBox())!.y < (await mark.boundingBox())!.y).toBe(true);
    await expect.poll(order).toBe(true);
    await mark.getByRole("button", { name: "收起之前的对话" }).click();
    await expect(reply).toHaveCount(0);
    await expect(mark).toBeInViewport();
  });
});
