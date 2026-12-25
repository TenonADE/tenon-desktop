import { expect, test, type Page } from "@playwright/test";
import { openFromSearch, pickSub, send, shot, showActivity, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const section = (page: Page, name: string) => nav(page).getByRole("region", { name, exact: true });
/** 一行对话，按标题开头找。 */
const task = (scope: ReturnType<typeof nav>, title: string) => scope.locator("[data-session-id]").filter({ hasText: title });
const toast = (page: Page, title: string) => page.getByRole("dialog").filter({ hasText: title });
const TITLE = "调整侧栏间距";

const ready = (page: Page) => expect(nav(page).getByRole("button", { name: "再显示 15 个" })).toBeVisible();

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

/** 让一个对话回复完，但后台命令还在跑。 */
async function leaveRunning(page: Page, title: string) {
  await openFromSearch(page, title);
  await send(page, "后台构建");
  await expect(page.getByRole("main")).toContainText("跑完我再说结果");
}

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
