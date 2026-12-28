import { expect, test, type Page } from "@playwright/test";
import { openFromSearch, pickSub, send, shot, showActivity, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const section = (page: Page, name: string) => nav(page).getByRole("region", { name, exact: true });
/** 一行对话，按标题开头找。 */
const task = (scope: ReturnType<typeof nav>, title: string) => scope.locator("[data-session-id]").filter({ hasText: title });
const toast = (page: Page, title: string) => page.getByRole("dialog").filter({ hasText: title });
const TITLE = "调整侧栏间距";

const ready = (page: Page) => expect(nav(page).getByRole("button", { name: "再显示 16 个" })).toBeVisible();

async function choose(page: Page, title: string, item: string | RegExp, parent?: string) {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await task(nav(page), title).click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
  await expect(page.getByRole("menu")).toHaveCSS("scale", "none");
  await page.getByRole("menuitem", { name: parent ?? item, exact: true }).click();
  if (parent) await pickSub(page, page.getByRole("menu").nth(1).getByText(item, { exact: true }));
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.mouse.move(800, 600);
}

/** 让一个对话回复完，但后台命令还在运行。 */
async function leaveRunning(page: Page, title: string) {
  await openFromSearch(page, title);
  await send(page, "后台构建");
  await expect(page.getByRole("main")).toContainText("跑完我再说结果");
}

test("模拟 daemon · 后台还在运行：行上有单独的标记，状态视图归在运行中；归档先确认，可以取消，停止后归档仍能撤销", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await ready(page);
    await leaveRunning(page, TITLE);
    const mark = task(nav(page), TITLE).getByRole("img", { name: "后台运行中" });
    await expect(mark).toBeVisible();
    await page.mouse.move(800, 600);
    await shot(page, "feedback-background");
    await showActivity(page);
    // 看过并切走后，从“待查看”移到“运行中”。
    await openFromSearch(page, "总结这个项目");
    await expect(task(section(page, "运行中"), TITLE)).toBeVisible();
    await page.mouse.move(800, 600);
    await shot(page, "feedback-background-activity");

    const dialog = page.getByRole("dialog", { name: "停止后台命令并归档？" });
    await task(nav(page), TITLE).hover();
    await page.getByRole("button", { name: `归档“${TITLE}”` }).click();
    await expect(dialog).toContainText(TITLE);
    await shot(page, "feedback-archive");
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(mark).toBeVisible();

    await choose(page, TITLE, "归档");
    await dialog.getByRole("button", { name: "停止并归档" }).click();
    await expect(task(nav(page), TITLE)).toHaveCount(0);
    await toast(page, "对话已归档").getByRole("button", { name: "撤销" }).click();
    await expect(task(nav(page), TITLE)).toBeVisible();
    await expect(mark).toHaveCount(0);
  });
});

test("模拟 daemon · 整组归档：没有后台命令的直接归档，其余的先确认", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await ready(page);
    await leaveRunning(page, "写新版安装说明");
    const head = section(page, "1.0 发布说明").getByRole("button", { name: "1.0 发布说明", exact: true });
    await head.click({ button: "right" });
    await page.getByRole("menuitem", { name: "全部归档" }).click();
    const dialog = page.getByRole("dialog", { name: "停止后台命令并归档？" });
    await expect(dialog.getByRole("listitem")).toHaveText([/写新版安装说明/]);
    await shot(page, "feedback-archive-group");
    await dialog.getByRole("button", { name: "停止并归档" }).click();
    for (const title of ["改发布页首屏文案", "写新版安装说明"]) await expect(task(nav(page), title)).toHaveCount(0);
  });
});

test("模拟 daemon · 状态视图里置顶和分组有提示，稍后提醒可以撤销", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await ready(page);
    await showActivity(page);
    const review = section(page, "待查看");
    await choose(page, TITLE, "在 tenon", "置顶");
    await expect(toast(page, "已在 tenon 置顶")).toContainText("切到“按项目”可以看到");
    await choose(page, TITLE, "在 tenon", "置顶");
    await expect(toast(page, "已取消置顶")).toBeVisible();

    await choose(page, TITLE, "新建分组…", "对话分组");
    await page.getByRole("dialog", { name: "新建分组" }).getByRole("textbox").fill("界面");
    await page.keyboard.press("Enter");
    await expect(toast(page, "已加入“界面”分组")).toBeVisible();
    await shot(page, "feedback-toast");

    await choose(page, TITLE, /^明天早上/, "稍后提醒");
    await expect(task(review, TITLE)).toHaveCount(0);
    const done = toast(page, "稍后提醒：明天 09:00");
    await expect(done).toContainText(TITLE);
    await shot(page, "feedback-snooze");
    await done.getByRole("button", { name: "撤销" }).click();
    await expect(task(review, TITLE)).toBeVisible();
    await expect(section(page, "稍后提醒")).toHaveCount(0);
  });
});

test("模拟 daemon · 右键菜单在点击的位置弹出，按钮和键盘打开的仍在行上", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await ready(page);
    const menu = page.getByRole("menu");
    for (const target of [task(nav(page), TITLE), nav(page).getByRole("button", { name: "项目 tenon", exact: true })]) {
      await target.scrollIntoViewIfNeeded();
      const row = (await target.boundingBox())!;
      const at = { x: 40, y: 12 };
      await target.click({ button: "right", position: at });
      await expect(menu).toHaveCSS("scale", "none");
      const box = (await menu.boundingBox())!;
      expect(Math.abs(box.x - row.x - at.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(box.y - row.y - at.y)).toBeLessThanOrEqual(6);
      await shot(page, "feedback-context-menu");
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
    const row = (await task(nav(page), TITLE).boundingBox())!;
    await page.getByRole("button", { name: `“${TITLE}”的更多操作` }).focus();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCSS("scale", "none");
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThan(row.x + row.width / 2);
    expect(box.y).toBeGreaterThanOrEqual(row.y);
  });
});

test("模拟 daemon · 对话已读后图标仍亮，缓存到期才变暗，悬停区分估算和上报", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.clock.install();
    await page.reload();
    await ready(page);
    await openFromSearch(page, "Codex 用量");
    const row = task(nav(page), "Codex 用量");
    const mark = row.locator('[data-mark="codex"]');
    await expect(row.getByRole("img", { name: "有未读回复" })).toHaveCount(0);
    await expect(mark).toHaveCSS("opacity", "1");
    await row.hover();
    await expect(page.getByText(/^提示词缓存预计剩余/)).toBeVisible();
    await page.clock.fastForward("25:00");
    await expect(mark).toHaveCSS("opacity", "0.6");
    await expect(page.getByText("提示词缓存可能已过期", { exact: true })).toBeVisible();
    await page.mouse.move(800, 600);
    await openFromSearch(page, "Claude 用量");
    await task(nav(page), "Claude 用量").hover();
    await expect(page.getByText(/^提示词缓存剩余/)).toBeVisible();
    await page.mouse.move(800, 600);
    await showActivity(page);
    await expect(mark).toHaveCSS("opacity", "0.6");
    await expect(task(nav(page), "Claude 用量").locator('[data-mark="claude"]')).toHaveCSS("opacity", "1");
  });
});
