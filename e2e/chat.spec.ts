// 对话页：回复里的对话链接、后台提示、阅读位置、空白状态和断线。
import { expect, test, type Page } from "@playwright/test";
import { send, withDesktop } from "./desktop";

const feed = (page: Page) => page.locator(".tn-feed > *");
const fromEnd = (page: Page) => feed(page).evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
const heading = (page: Page, title: string) => page.getByRole("heading", { level: 1, name: title });

test("模拟 daemon · 回复里的对话链接：带实时状态，点击打开，其他电脑上的也能打开，找不到的只显示标题", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await send(page, "演示对话链接");
    const reply = page.locator(".prose-tn").filter({ hasText: "五件事都派出去了" });
    const link = (title: string) => reply.getByRole("button", { name: title });
    await expect(link("核对测试命令")).toHaveText("核对测试命令在跑");
    await expect(link("运行数据库迁移")).toHaveText("运行数据库迁移等你");
    await expect(link("核对安装步骤")).toHaveText("核对安装步骤完成");
    await expect(link("构建安装包")).toHaveText(/出错$/);
    await expect(link("整理更新日志")).toHaveText("整理更新日志完成");
    await expect(reply.getByText("已经删掉的对话")).toBeVisible();
    await expect(link("已经删掉的对话")).toHaveCount(0);
    // 做完后标签自己跟着变。
    await expect(link("核对测试命令")).toHaveText("核对测试命令完成", { timeout: 10_000 });

    await link("整理更新日志").click();
    await expect(heading(page, "整理更新日志")).toBeVisible();
    await page.getByRole("button", { name: "后退" }).click();
    await link("真机安装测试").click();
    await expect(heading(page, "受托：真机安装测试")).toBeVisible();
    await expect(page.locator("header")).toContainText("MacBook");
  });
});

test("模拟 daemon · 回复结束后后台还在跑，末尾写明，跑完后消失", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await send(page, "演示后台命令");
    const note = page.locator(".tn-feed").getByText("后台还在跑", { exact: true });
    await expect(note).toBeInViewport();
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await expect(note).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => fromEnd(page)).toBe(0);
  });
});
