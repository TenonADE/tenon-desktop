import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { observe, send, sessions, startDaemon, stop, taskById, tenon, withDesktop } from "./desktop";

test("本机对话 · 拒绝和允许读取，强杀恢复后重开 App 续聊", async () => {
  await withDesktop("core", async (start, home) => {
    const project = join(home, "sample");
    mkdirSync(project);
    tenon(home, "project", "add", project);
    let daemon = await startDaemon(home);
    const title = "看看启动说明";
    const again = "再读一次";
    const interrupted = "检查运行条件";
    const reply = /即可启动开发服务器/;
    const approve = (page: Page) => page.getByRole("button", { name: /^本次允许/ });
    const idle = (page: Page) => expect(page.getByRole("button", { name: "停止" })).toBeHidden();
    async function recovered(page: Page) {
      const feed = page.locator(".tn-feed");
      await expect(feed.getByRole("alert")).toContainText("连接中断");
      await idle(page);
      await expect(approve(page)).toHaveCount(0);
      for (const text of [title, again, interrupted, "已取消读取。", reply]) {
        await expect(feed.getByText(text, { exact: true })).toHaveCount(1);
      }
    }
    try {
      const page = await start();
      await observe(page);
      await send(page, title);
      await page.getByRole("button", { name: /^拒绝/ }).click();
      await expect(page.getByText("已取消读取。")).toBeVisible();
      await idle(page);
      const results = () => page.evaluate(() => window.received.flatMap(event => {
        if (event.type !== "ItemUpdated") return [];
        const { item } = event;
        return item.type === "approval" || (item.type === "tool" && item.status !== "running") ? [item] : [];
      }));
      expect(await results()).toMatchObject([
        { type: "approval", decision: "deny" }, { type: "tool", status: "failed", content: [] },
      ]);
      await expect(page.getByText(reply)).toHaveCount(0);

      await send(page, again);
      await approve(page).click();
      await expect(page.getByText(reply)).toBeVisible();
      await idle(page);
      expect((await results()).slice(2)).toMatchObject([
        { type: "approval", decision: "allowOnce" }, { type: "tool", status: "completed", content: [{ text: "pnpm dev" }] },
      ]);
      const { id } = sessions(home)[0]!;
      await send(page, interrupted);
      await expect(approve(page)).toBeVisible();
      await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
      await stop(daemon, "SIGKILL");
      daemon = await startDaemon(home);
      await recovered(page);

      const reopened = await start();
      await taskById(reopened, id).click();
      await recovered(reopened);
      await send(reopened, "接着检查");
      await approve(reopened).click();
      await expect(reopened.locator(".tn-feed").getByText(reply)).toHaveCount(2);
      await idle(reopened);
      expect(sessions(home)).toMatchObject([{ id, title }]);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
