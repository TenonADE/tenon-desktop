import { expect, test, type Page } from "@playwright/test";
import { openFromSearch, send, shot, withDesktop } from "./desktop";

const header = (page: Page) => page.locator("header");

/** 副标题里看得见的几项。放不下的折到下一行，在容器外面。 */
const visibleItems = (page: Page) => header(page).locator("h1 >> xpath=ancestor::div[contains(@class,'flex-col')][1]/div[last()]").evaluate((line) => {
  const box = line.getBoundingClientRect();
  return [...line.children].filter((item) => item.getBoundingClientRect().top < box.bottom - 1)
    .map((item) => ({ text: item.textContent, cut: item.getBoundingClientRect().right > box.right + 1 }));
});

/** 标题栏里互不相压：左边的胶囊、右边的按钮和窗口按钮，文字也不超出胶囊。 */
async function expectTidy(page: Page) {
  const overlaps = await header(page).evaluate((element) => {
    const pills = [...element.children].map((item) => item.getBoundingClientRect()).filter(({ width }) => width > 0);
    const title = element.querySelector("h1")!.getBoundingClientRect();
    return { pills: pills.some((pill, index) => index > 0 && pill.left < pills[index - 1]!.right), title: title.right > pills[0]!.right, inside: pills.at(-1)!.right > innerWidth };
  });
  expect(overlaps).toEqual({ pills: false, title: false, inside: false });
  const items = await visibleItems(page);
  expect(items.length).toBeGreaterThan(0);
  expect(items.filter(({ cut }) => cut)).toEqual([]);
}

test("模拟 daemon · 标题栏：变窄时从后往前整项隐藏，名字和项目留到最后，任何宽度都不压字", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const resize = (width: number) => electron().evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0]!.setSize(value, 820), width);
    await expect(page.getByRole("navigation").first().getByText("tenon", { exact: true })).toBeVisible();
    for (const [name, title, project] of [["chat", "受托：真机安装测试", "mobile"], ["remote", "在 MacBook 上修复登录页暗色样式", "tenon"], ["domo", "Domo：准备 1.0 发布", "Domo"]] as const) {
      await openFromSearch(page, title);
      await expect(header(page).getByRole("heading")).toHaveText(title);
      await expect(header(page).getByRole("button", { name: "对话概览" }).locator("svg")).toHaveCSS("width", "20px");
      // Domo 的右侧边栏默认打开，先关上。
      if (name === "domo") await page.keyboard.press("ControlOrMeta+\\");
      for (const panel of [false, true]) {
        if (panel) await page.keyboard.press("ControlOrMeta+\\");
        for (const width of [1280, 900, 760]) {
          await resize(width);
          await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
          // 侧栏的宽度变化有动画。
          await page.waitForTimeout(350);
          await expectTidy(page);
          expect((await visibleItems(page))[0]!.text).toBe(project);
          await shot(page, `header-${name}-${panel ? "panel" : "plain"}-${width}`);
        }
        await resize(1280);
      }
      await page.keyboard.press("ControlOrMeta+\\");
    }
  });
});

test("模拟 daemon · 窄窗口的输入区下面仍显示项目名和上下文百分比", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(page.getByRole("navigation").first().getByText("tenon", { exact: true })).toBeVisible();
    await openFromSearch(page, "调整侧栏间距");
    await send(page, "带说明的提问");
    await page.setViewportSize({ width: 720, height: 820 });
    const context = page.getByRole("button", { name: /^上下文 \d+%$/ });
    await expect(context).toContainText(/\d+%/);
    await expect(page.getByTitle("~/Developer/tenon-ui")).toBeVisible();
    const [project, usage] = [(await page.getByTitle("~/Developer/tenon-ui").boundingBox())!, (await context.boundingBox())!];
    expect(project.x + project.width).toBeLessThanOrEqual(usage.x);
    await shot(page, "header-usage-720");
  });
});
