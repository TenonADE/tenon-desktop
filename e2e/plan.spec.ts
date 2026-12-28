import { expect, test, type Page } from "@playwright/test";
import { mockOnline, openFromSearch, send, shot, withDesktop } from "./desktop";

const header = (page: Page) => page.locator("header");
const plan = (page: Page) => header(page).getByRole("button", { name: /^计划，/ });
const steps = (page: Page) => page.getByRole("dialog", { name: "计划" }).getByRole("listitem");
const allow = (page: Page) => page.getByRole("group", { name: "等你确认" }).getByRole("button", { name: /^本次允许/ }).click();
const left = async (page: Page) => (await plan(page).boundingBox())!.x;

/** 等首屏连上再打开对话。 */
async function open(page: Page, title: string) {
  await expect(page.getByRole("navigation").first().getByText("tenon", { exact: true })).toBeVisible();
  await openFromSearch(page, title);
}

/** 名字这一行：名字、电脑标记和计划互不相压，都在胶囊里。返回名字有没有被截短，计划显示成哪一档。 */
const row = (page: Page) => header(page).locator("h1").evaluate((title) => {
  const line = title.getBoundingClientRect();
  const found = title.parentElement!.querySelector("[aria-label^='计划']");
  const button = found?.checkVisibility({ visibilityProperty: true }) ? found : undefined;
  const remote = title.parentElement!.querySelector("[title*='的登录和额度']");
  // 折到下一行的看不见。
  const boxes = [title, button, remote].flatMap((item) => item?.getBoundingClientRect() ?? [])
    .filter(({ width, top }) => width > 0 && top < line.bottom - 4).sort((a, b) => a.left - b.left);
  return {
    cut: title.scrollWidth > title.clientWidth,
    plan: !button ? "hidden" : button.lastElementChild!.getBoundingClientRect().width ? "full" : "count",
    tidy: boxes[0]!.left === line.left && boxes.every((box, at) => at === 0 || box.left >= boxes[at - 1]!.right)
      && boxes.at(-1)!.right <= title.closest("[data-head]")!.getBoundingClientRect().right,
  };
});

test("模拟 daemon · 计划：随步骤更新、位置不动，键盘开合，做完这一轮就收起", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await open(page, "补导出功能的测试（Codex 用量）");
    await expect(plan(page)).toHaveCount(0);
    await send(page, "按计划做");
    await expect(plan(page)).toHaveAccessibleName("计划，已完成 0/5，进行中 · 核对现有用例");
    const from = await left(page);
    await expect(plan(page)).toHaveAccessibleName("计划，已完成 2/5，进行中 · 正在跑测试");
    await expect(plan(page)).toHaveText("2/5· 正在跑测试");
    expect(await left(page)).toBe(from);

    await plan(page).focus();
    await page.keyboard.press("Enter");
    await expect(steps(page)).toHaveText([/已完成核对现有用例$/, /已完成补上断线重连的用例$/, /进行中正在跑测试$/, /等待中更新说明文档$/, /等待中整理提交$/]);
    await page.keyboard.press("Escape");
    await expect(steps(page)).toHaveCount(0);
    await expect(plan(page)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(steps(page)).toHaveCount(5);
    // 从胶囊下面展开，不盖住副标题。开着时变窄，计划隐藏了弹层也不跳走。
    const layer = async () => (await page.getByRole("dialog", { name: "计划" }).boundingBox())!;
    const capsule = async () => (await header(page).locator("[data-head]").locator("..").boundingBox())!;
    await expect(page.getByRole("dialog", { name: "计划" })).toHaveCSS("opacity", "1");
    expect((await layer()).y).toBeGreaterThanOrEqual((await capsule()).y + (await capsule()).height);
    await electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 820));
    await page.keyboard.press("ControlOrMeta+\\");
    await expect(plan(page)).toHaveCount(0);
    await page.waitForTimeout(350);
    expect((await layer()).y).toBeGreaterThanOrEqual((await capsule()).y + (await capsule()).height);
    expect((await layer()).x).toBeGreaterThanOrEqual((await capsule()).x);
    await shot(page, "plan-popup-narrow");
    await page.keyboard.press("ControlOrMeta+\\");
    await electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 820));
    await expect(plan(page)).toHaveText("2/5· 正在跑测试");
    await page.keyboard.press("Escape");

    await allow(page);
    await expect(plan(page)).toHaveAccessibleName("计划，已完成 5/5，已完成");
    expect(await left(page)).toBe(from);
    await expect(plan(page)).toHaveCount(0);
  });
});

test("模拟 daemon · 计划：出错和中断如实显示，下一轮开始就收起", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await open(page, "调整侧栏间距");
    await send(page, "按计划做，模拟出错");
    await allow(page);
    await expect(plan(page)).toHaveAccessibleName("计划，已完成 2/5，失败");
    await plan(page).click();
    await expect(steps(page).nth(2)).toHaveText(/失败正在跑测试$/);
    await expect(page.getByRole("dialog", { name: "计划" })).toHaveCSS("opacity", "1");
    await shot(page, "plan-failed");
    await page.keyboard.press("Escape");

    await send(page, "按计划再做一次");
    await expect(plan(page)).toHaveAccessibleName(/2\/5，进行中/);
    await page.getByRole("button", { name: /^停止/ }).click();
    await expect(plan(page)).toHaveAccessibleName("计划，已完成 2/5，已中断");
    await plan(page).click();
    await expect(steps(page).nth(2)).toHaveText(/已取消正在跑测试$/);
    await expect(page.getByRole("dialog", { name: "计划" })).toHaveCSS("opacity", "1");
    await shot(page, "plan-interrupted");
    await page.keyboard.press("Escape");
    await send(page, "继续");
    await expect(plan(page)).toHaveCount(0);
  });
});

test("模拟 daemon · 计划：电脑断线时标明未同步", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await open(page, "检查移动端构建");
    await send(page, "按计划做");
    await expect(plan(page)).toHaveAccessibleName(/2\/5，进行中/);
    await mockOnline(page, "MacBook", false);
    await expect(plan(page)).toHaveAccessibleName("计划，已完成 2/5，上次同步时仍在进行，当前状态未知");
    await expect(plan(page)).toHaveText("2/5· 未同步");
    await plan(page).click();
    await expect(steps(page).nth(2)).toHaveText(/当前状态未知正在跑测试$/);
    await expect(page.getByRole("dialog", { name: "计划" })).toHaveCSS("opacity", "1");
    await shot(page, "plan-offline");
  });
});

for (const [name, title] of [["chat", "调整侧栏间距"], ["remote", "在 MacBook 上修复登录页暗色样式"], ["domo", "Domo：准备 1.0 发布"]] as const) {
  test(`模拟 daemon · 计划：变窄时先收成数字再隐藏，不截短名字，任何宽度都不压字（${name}）`, async () => {
    await withDesktop("mock", async (start, _home, electron) => {
      const page = await start();
      const resize = async (width: number) => {
        await electron().evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0]!.setSize(value, 820), width);
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
        // 侧栏的宽度变化有动画。
        await page.waitForTimeout(350);
      };
      await resize(1280);
      await open(page, title);
      await send(page, "按计划做");
      await expect(plan(page)).toHaveAccessibleName(/2\/5，进行中/);
      // Domo 的右侧边栏默认打开，先关上。
      if (name === "domo") await page.keyboard.press("ControlOrMeta+\\");
      for (const panel of [false, true]) {
        if (panel) await page.keyboard.press("ControlOrMeta+\\");
        for (const [look, appearance, size] of [["light", "light", ""], ["dark", "dark", ""], ["large", "light", "large"]] as const) {
          await page.evaluate(async (change) => {
            await window.tenon!.setTheme({ appearance: change.appearance });
            document.documentElement.dataset.size = change.size;
          }, { appearance, size });
          for (const width of [1280, 1100, 900, 820, 760]) {
            await resize(width);
            const state = await row(page);
            expect(state.tidy, `${panel} ${look} ${width}`).toBe(true);
            // 名字放不下时，计划已经让出全部位置。
            if (state.cut) expect(state.plan).toBe("hidden");
            if (!panel && width === 1280) expect(state.plan).toBe("full");
            if ([1280, 900, 760].includes(width)) await shot(page, `plan-${name}-${panel ? "panel" : "plain"}-${look}-${width}`);
          }
        }
      }
    });
  });
}
