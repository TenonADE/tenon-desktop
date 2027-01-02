import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { SessionItem } from "@tenonade/protocol";
import { expect, test, type Page } from "@playwright/test";
import { startDaemon, stop, taskById, tenon, withDesktop } from "./desktop";

declare global {
  var shownNotices: Electron.Notification[];
  var dockBadge: string;
  var shownWindows: number;
}

test("macOS 关窗后审批、角标、通知点击与待发队列跨窗口交接", async () => {
  test.skip(process.platform !== "darwin");
  await withDesktop("sleep", async (start, home, electron) => {
    const project = join(home, "sample");
    mkdirSync(project);
    tenon(home, "project", "add", project);
    const daemon = await startDaemon(home);
    try {
      const runtime = tenon(home, "runtimes").runtimes[0].id;
      const create = (title: string): string => tenon(home, "session", "create", "--project", project, "--runtime", runtime, "--title", title).id;
      const draft = create("保留草稿");
      const work = create("排队的任务");
      const page = await start();
      const desktop = electron();
      await desktop.evaluate(({ app, Notification }) => {
        globalThis.shownNotices = [];
        globalThis.shownWindows = 0;
        app.on("browser-window-created", (_, window) => window.on("show", () => globalThis.shownWindows++));
        app.dock!.setBadge = value => { globalThis.dockBadge = value; };
        Notification.prototype.show = function () { globalThis.shownNotices.push(this); };
      });
      const close = () => desktop.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find(w => !w.webContents.isOffscreen())!.close();
      });
      const asleep = () => expect.poll(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
      const activate = () => desktop.evaluate(({ app }) => { app.emit("activate"); });
      const notices = () => desktop.evaluate(() => globalThis.shownNotices.map(n => n.title));
      const badge = () => desktop.evaluate(() => globalThis.dockBadge);
      const input = (p: Page) => p.getByRole("textbox", { name: "消息" });
      await expect(taskById(page, draft)).toBeVisible();
      await page.evaluate(id => {
        localStorage.setItem("tenon:shell", JSON.stringify({ version: 1, state: { notifications: true } }));
        localStorage.setItem("tenon:last-chat", JSON.stringify(["local", id]));
      }, draft);
      await page.reload();
      await input(page).fill("没有发送的草稿");
      await close();
      await activate();
      await expect(input(page)).toHaveValue("没有发送的草稿");
      await close();
      await asleep();

      tenon(home, "send", work, "读一下说明");
      await expect.poll(notices).toEqual(["排队的任务"]);
      await expect.poll(badge).toBe("1");
      await asleep();
      const clicked = desktop.waitForEvent("window");
      await desktop.evaluate(() => { globalThis.shownNotices[0]!.emit("click"); });
      const next = await clicked;
      await expect(next.getByText("等待你审批")).toBeVisible();
      const approval = () => next.evaluate(async id => {
        const text = await window.tenon!.cache({ hostId: "local", entry: { sessionId: id } });
        if (text) return (JSON.parse(text).slice.items as SessionItem[]).find(item => item.type === "approval")?.id;
      }, work);
      await expect.poll(approval).toBeTruthy();
      const approvalId = await approval();
      // 用已经落盘的一条消息重启渲染层。真实的下一轮仍由桌面端发给 daemon。
      await next.evaluate(id => {
        localStorage.setItem("tenon:outbox:local", JSON.stringify({
          [id]: { items: [{ id: crypto.randomUUID(), text: "接着处理", mentions: [] }] },
        }));
      }, work);
      await next.reload();
      await expect(next.getByText("等待你审批")).toBeVisible();
      await close();
      await asleep();
      const shown = () => desktop.evaluate(() => globalThis.shownWindows);
      const before = await shown();
      tenon(home, "approve", approvalId!, "allowOnce");
      await expect.poll(notices).toEqual(["排队的任务", "排队的任务", "排队的任务"]);
      await expect.poll(badge).toBe("1");
      await asleep();
      expect(await shown()).toBe(before);
      const opened = desktop.waitForEvent("window");
      await activate();
      const last = await opened;
      await expect(last.locator(".tn-feed").getByText("接着处理", { exact: true })).toHaveCount(1);
      await expect(last.getByText("等待你审批")).toBeVisible();
      await taskById(last, draft).click();
      await expect(input(last)).toHaveValue("没有发送的草稿");
      expect(await notices()).toHaveLength(3);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
