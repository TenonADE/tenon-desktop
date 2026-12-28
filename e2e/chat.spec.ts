// 对话页：回复里的对话链接、后台提示、阅读位置、空白状态和断线。
import { expect, test, type Page } from "@playwright/test";
import { mockOnline, send, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const feed = (page: Page) => page.locator(".tn-feed > *");
/** 离底部几像素。高度取整会差出零点几像素，不足 1 算到底。 */
const fromEnd = (page: Page) => feed(page).evaluate((el) => Math.floor(el.scrollHeight - el.scrollTop - el.clientHeight));
const open = (page: Page, title: string) => nav(page).getByText(title, { exact: true }).first().click();
const showOlder = (page: Page) => nav(page).getByRole("button", { name: /^再显示 \d+ 个$/ }).first().click();
const heading = (page: Page, title: string) => page.getByRole("heading", { level: 1, name: title });

test("模拟 daemon · 自己的长消息靠右，最宽为 Agent 卡片的七成", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    const message = "整理一下这次的改动，分别列出已完成的工作和还要确认的内容。".repeat(4);
    await send(page, message);
    const mine = feed(page).locator(".bg-mine").last();
    const reply = feed(page).locator(".tn-card[data-first]").first();
    await expect(reply).toBeVisible();
    const meta = feed(page).locator(".tn-mine-meta").last();
    await expect(meta.locator("time")).toBeVisible();
    await expect(mine.locator("time, button")).toHaveCount(0);
    await expect(meta.getByRole("button", { name: "复制" })).toBeVisible();
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 820 });
      // 变窄后虚拟列表要先重测换行后的高度，再把下一行移到新位置。
      await expect.poll(() => feed(page).evaluate(el => {
        const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
        const bubble = box(".bg-mine"), foot = box(".tn-mine-meta"), card = box(".tn-card[data-first]");
        return Math.max(Math.abs(bubble.width - card.width * .7), Math.abs(bubble.right - card.right),
          Math.abs(foot.top - bubble.bottom - 4), Math.abs(card.top - foot.bottom - 8));
      })).toBeLessThan(1);
    }
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", { value: async (text: string) => { document.body.dataset.copied = text; } });
    });
    await meta.getByRole("button", { name: "复制" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-copied", message);
  });
});

test("模拟 daemon · 回复里的对话链接：带实时状态，点击打开，其他电脑上的也能打开，找不到的只显示标题", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await send(page, "演示对话链接");
    const reply = page.locator(".prose-tn").filter({ hasText: "五件事都派出去了" });
    const link = (title: string) => reply.getByRole("button", { name: title });
    await expect(link("核对测试命令")).toHaveText("核对测试命令运行中");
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

test("模拟 daemon · 回复结束后后台还在运行，末尾写明，跑完后消失", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await send(page, "演示后台命令");
    const note = page.locator(".tn-feed").getByText("后台还在运行", { exact: true });
    await expect(note).toBeInViewport();
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await expect(note).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => fromEnd(page)).toBe(0);
  });
});

test("模拟 daemon · 切换对话后回到上次看到的地方，原来在末尾的仍在末尾", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await showOlder(page);
    const long = "整理依赖版本（长任务）";
    const bottom = page.getByRole("button", { name: /^回到底部/ });
    await open(page, long);
    await expect.poll(() => fromEnd(page)).toBe(0);
    // 每行的绘制边界要留出阴影，不能靠加高消息来补间距。
    const bubbleRow = feed(page).locator(".tn-lane").filter({ hasText: "第 80 个包" }).locator("..");
    await expect(bubbleRow).toHaveCSS("overflow-clip-margin", "24px");
    await expect(bubbleRow.locator(".tn-lane")).toHaveCSS("padding-top", "8px");
    await expect(feed(page).locator(".tn-card:not([data-first])").first().locator("..")).toHaveCSS("padding-top", "0px");
    await expect(bubbleRow.locator(".bg-mine")).toHaveCSS("box-shadow", /0px 6px 20px -8px/);
    await feed(page).hover();
    for (const by of [-2600, -1900]) {
      await page.mouse.wheel(0, by);
      await page.waitForTimeout(300);
    }
    // 正在看的那一段，回来后还在原来的高度。
    const text = await feed(page).evaluate((el) => {
      const { top, height } = el.getBoundingClientRect();
      return [...el.querySelectorAll("p")].map((node) => ({ text: node.textContent, at: node.getBoundingClientRect().top - top }))
        .find(({ text: line, at }) => /^p\d+ 有/.test(line) && at > 0 && at < height)!.text;
    });
    const row = feed(page).getByText(text, { exact: true });
    const height = async () => (await row.boundingBox())!.y;
    const before = await height();
    const rail = (name: string) => page.getByRole("group", { name: "主要入口" }).getByRole("button", { name, exact: true }).click();
    for (const [leave, back] of [
      [() => open(page, "登录改成验证码方式"), () => open(page, long)], [() => rail("插件"), () => rail("对话")],
    ] as const) {
      await leave();
      await expect(heading(page, long)).toHaveCount(0);
      await page.waitForTimeout(300);
      await back();
      await expect(bottom).toBeVisible();
      await expect(row).toBeInViewport();
      await page.waitForTimeout(500);
      expect(Math.abs(await height() - before)).toBeLessThanOrEqual(2);
    }

    await bottom.click();
    await expect.poll(() => fromEnd(page)).toBe(0);
    await expect(bottom).toBeHidden();
    await open(page, "登录改成验证码方式");
    await open(page, long);
    await expect(heading(page, long)).toBeVisible();
    await page.waitForTimeout(500);
    expect(await fromEnd(page)).toBe(0);
    await expect(bottom).toBeHidden();
  });
});

test("模拟 daemon · 空对话、加载失败和加载中分别提示，重试后显示内容", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const box = page.getByRole("textbox", { name: "消息" });
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await send(page, "演示空白对话");
    await open(page, "空对话");
    await expect(page.getByText("还没有内容，在下面说说要做的事")).toBeVisible();
    await expect(box).toHaveAttribute("placeholder", /^说说要做的事/);

    await open(page, "加载失败的对话");
    const failed = page.getByRole("alert").filter({ hasText: "没能加载这个对话" });
    await expect(failed).toContainText("database is locked");
    await failed.getByRole("button", { name: "重试" }).click();
    await expect(page.getByText("正在加载对话…")).toBeVisible();
    await expect(page.getByText("日志里没有报错。")).toBeVisible();
    await expect(failed).toHaveCount(0);
    await expect(box).toHaveAttribute("placeholder", "继续说…");
  });
});

test("模拟 daemon · 断线时动画和计时停住，横幅和正文对齐，连上后恢复", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await nav(page).getByRole("group", { name: "MacBook", exact: true }).getByRole("button", { name: "在这个项目里新建对话" }).click();
    await send(page, "长命令");
    const clock = page.locator(".tn-feed").getByText(/^\d+ 秒$/).first();
    await expect(clock).toBeVisible();
    const running = () => page.locator(".tn-feed").evaluate((el) => el.getAnimations({ subtree: true }).filter((one) => one instanceof CSSAnimation).length);
    expect(await running()).toBeGreaterThan(0);

    await mockOnline(page, "MacBook", false);
    const banner = page.locator("main").getByRole("status").filter({ hasText: "MacBook" });
    await expect(banner).toBeVisible();
    await expect.poll(running).toBe(0);
    const stopped = await clock.textContent();
    await page.waitForTimeout(1500);
    await expect(clock).toHaveText(stopped!);
    const [line, card] = await Promise.all([banner.boundingBox(), page.locator(".tn-feed .tn-card").first().boundingBox()]);
    expect([line!.x, line!.width]).toEqual([card!.x, card!.width]);

    await mockOnline(page, "MacBook", true);
    await expect(banner).toBeHidden();
    await expect(page.getByText("都看过了。")).toBeVisible({ timeout: 15_000 });
  });
});
