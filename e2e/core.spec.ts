import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { observe, openFromSearch, peerDaemon, send, sessions, startDaemon, stop, taskById, tenon, withDesktop } from "./desktop";

test("本机对话 · 跨页上滚、重启恢复阅读位置和搜索更早的消息", async () => {
  await withDesktop("history", async (start, home) => {
    const project = join(home, "sample");
    mkdirSync(project);
    tenon(home, "project", "add", project);
    const daemon = await peerDaemon(home, "history", "lead");
    try {
      const { id } = tenon(home, "session", "create", "--project", project, "--runtime", tenon(home, "runtimes").runtimes[0].id, "--title", "历史");
      for (let i = 0; i < 56; i++) tenon(home, "send", id, "message-" + String(i).padStart(3, "0"));
      const page = await start();
      await taskById(page, id).click();
      const feed = page.locator(".tn-feed");
      await expect(feed.getByText("完成：message-055", { exact: true })).toBeInViewport();
      const size = () => page.evaluate(async sessionId => {
        const saved = await window.tenon!.cache({ hostId: "local", entry: { sessionId } });
        return saved && JSON.parse(saved).slice.items.length;
      }, id);
      await expect.poll(size).toBe(50);
      // 从底部直接滚到第一屏顶部，等待前一页到达，原位置仍应在视口内。
      await feed.evaluate(node => {
        const list = [...node.querySelectorAll<HTMLElement>("*")].find(el =>
          el.scrollHeight > el.clientHeight && ["scroll", "auto"].includes(getComputedStyle(el).overflowY));
        if (!list) throw new Error("没有可翻页的消息列表");
        list.scrollTop = 80;
      });
      await expect.poll(size).toBe(100);
      const anchor = (p: Page) => p.locator(".tn-feed").getByText("message-032", { exact: true });
      await expect(anchor(page)).toBeInViewport();
      await expect.poll(() => page.evaluate(async sessionId => {
        const saved = await window.tenon!.cache({ hostId: "local", entry: "list" });
        return saved && JSON.parse(saved).positions[sessionId]?.key;
      }, id)).toBeTruthy();
      const reopened = await start();
      await expect(anchor(reopened)).toBeInViewport();
      await openFromSearch(reopened, "完成：message-001");
      await expect(reopened.locator(".tn-feed").getByText("完成：message-001", { exact: true })).toBeInViewport();
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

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
      // 续聊后整段问答各出现一次，顺序不乱。列表只挂载屏幕附近的行，先把窗口拉高到放得下整段。
      await reopened.setViewportSize({ width: 1280, height: 2400 });
      const order = [title, "已取消读取。", again, "即可启动开发服务器", interrupted, "接着检查", "即可启动开发服务器"];
      await expect.poll(() => reopened.locator(".tn-feed").evaluate((feed, texts) => {
        const rows: { top: number; text: string }[] = [];
        const walker = document.createTreeWalker(feed, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const text = texts.find(t => walker.currentNode.textContent!.includes(t));
          if (text) rows.push({ top: walker.currentNode.parentElement!.getBoundingClientRect().top, text });
        }
        return rows.sort((a, b) => a.top - b.top).map(row => row.text);
      }, order)).toEqual(order);
      expect(sessions(home)).toMatchObject([{ id, title }]);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
