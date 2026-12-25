import { expect, test } from "@playwright/test";
import { send, showActivity, withDesktop } from "./desktop";

test("系统通知默认关，角标跟着需要你，点击通知打开远端对话", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    // 截住原生展示和角标，点击也由替身触发。
    const notices = await electron().evaluateHandle(({ Notification, app }) => {
      const shown: Electron.Notification[] = [];
      const state = { shown, badge: "" };
      Notification.prototype.show = function () { shown.push(this); };
      if (app.dock) app.dock.setBadge = value => { state.badge = value; };
      return state;
    });
    const badge = () => notices.evaluate(state => state.badge);
    const shown = () => notices.evaluate(state => state.shown.map(({ title, body }) => ({ title, body })));
    const settings = page.getByRole("button", { name: "设置", exact: true });
    const toggle = page.getByRole("checkbox", { name: "系统通知" });
    const nav = page.getByRole("navigation");
    await expect(nav.getByText("9 件需要你")).toBeVisible();
    await settings.click();
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect.poll(badge).toBe("9");
    expect(await shown()).toEqual([]);
    await page.keyboard.press("Escape");
    await showActivity(page);
    const title = "检查移动端构建";
    await nav.getByText(title).click();
    await send(page, "模拟出错");
    await settings.click();
    const visible = () => electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible());
    const close = () => electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await close();
    await expect.poll(visible).toBe(false);
    await expect.poll(shown).toEqual([{ title, body: "这一轮失败了：模拟出错" }]);
    await expect.poll(badge).toBe("10");
    await notices.evaluate(state => state.shown[0]!.emit("click"));
    await expect.poll(visible).toBe(true);
    await expect(page.locator("header")).toContainText(title);
    await expect.poll(badge).toBe("9");
    await send(page, "改配置");
    await expect(page.getByRole("group", { name: "等你确认" })).toBeVisible();
    await settings.click();
    await close();
    await expect.poll(visible).toBe(false);
    await electron().evaluate(({ app }) => { app.emit("activate"); });
    await expect.poll(visible).toBe(true);
    await toggle.uncheck();
    await expect.poll(badge).toBe("");
    expect(await shown()).toHaveLength(1);
    await close();
    await expect.poll(visible).toBeUndefined();
  });
});

test("通知开启时可以切换 Mock daemon，角标为零时关窗仍隐藏，退出能结束进程", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const app = electron();
    await app.evaluate(({ Notification, app: main }) => {
      Notification.prototype.show = () => {};
      if (main.dock) main.dock.setBadge = () => {};
    });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("checkbox", { name: "系统通知" }).check();
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()!.items.find(entry => entry.label === "Developer")!.submenu!.items[0]!;
      item.click(item, BrowserWindow.getAllWindows()[0]!, {});
    });
    await page.waitForURL(url => !url.searchParams.has("mock"));
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "系统通知" })).toBeChecked();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())).toBe(false);
    // withDesktop 收尾时会请求正常退出。
  });
});

test("关闭通知并销毁窗口后，点旧通知会在新窗口打开原对话", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const app = electron();
    const notice = await app.evaluateHandle(({ Notification, app: main }) => {
      const state: { ref?: WeakRef<Electron.Notification> } = {};
      Notification.prototype.show = function () { state.ref = new WeakRef(this); };
      if (main.dock) main.dock.setBadge = () => {};
      return state;
    });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const toggle = page.getByRole("checkbox", { name: "系统通知" });
    await toggle.check();
    // 固定 ID 在模拟 daemon 重启后仍然存在。
    await page.evaluate(() => window.tenon!.notify({ hostId: "local", sessionId: "root", title: "Domo", body: "测试" }));
    await expect.poll(() => notice.evaluate(state => !!state.ref)).toBe(true);
    await toggle.uncheck();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await expect.poll(() => app.windows().length).toBe(0);
    // queryObjects 会先执行完整 GC。测试只留弱引用，模拟通知中心稍后发送点击。
    await app.evaluate(({ Notification }) => { process.getBuiltinModule("v8").queryObjects(Notification); });
    expect(await notice.evaluate(state => !!state.ref?.deref())).toBe(true);
    const reopened = app.waitForEvent("window");
    await notice.evaluate(state => state.ref!.deref()!.emit("click"));
    await expect((await reopened).locator("header")).toContainText("Domo 协调（唤醒）");
    await app.evaluate(({ Notification }) => { process.getBuiltinModule("v8").queryObjects(Notification); });
    expect(await notice.evaluate(state => state.ref?.deref())).toBeUndefined();
  });
});
