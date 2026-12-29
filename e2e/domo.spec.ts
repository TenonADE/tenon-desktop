// 侧栏里的 Domo：头像、两行文字、两种视图的位置，和头像的动画。
import { expect, test, type Page } from "@playwright/test";
import { send, shot, showActivity, withDesktop } from "./desktop";

/** 收起侧栏后仍要读里面的动画，隐藏的也算。 */
const nav = (page: Page) => page.getByRole("navigation", { includeHidden: true }).first();
const agents = (page: Page) => nav(page).getByRole("region", { name: "Domo", exact: true, includeHidden: true });
const row = (page: Page, title: string) => agents(page).locator("[data-session-id]").filter({ hasText: title }).first();
const avatar = (page: Page, title: string) => row(page, title).locator("[data-avatar]");

const NEEDS = "Domo：准备 1.0 发布";
const ERROR = "Domo：跟进用户反馈";
const WORKING = "Domo：核对安装包";
const PHOTO = "Domo：跟进导出功能";
const WOOD = "Domo：官网改版";

async function ready(start: () => Promise<Page>) {
  const page = await start();
  // 演示都连上后，数量和状态固定下来。
  await expect(nav(page).getByRole("button", { name: "9 件需要你" })).toBeVisible();
  await expect(avatar(page, PHOTO)).toHaveAttribute("data-avatar", "image");
  return page;
}

async function theme(page: Page, appearance: "dark" | "light") {
  await page.evaluate((value) => window.tenon!.setTheme({ appearance: value }), appearance);
  await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(appearance === "dark");
  await page.waitForTimeout(250);
}

async function narrow(page: Page) {
  const grip = (await page.getByRole("separator", { name: "侧栏宽度" }).boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(200, 400, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(800, 600);
}

/** 头像上的动画。 */
const motions = (page: Page, title: string) => avatar(page, title).evaluate((element) => element.getAnimations({ subtree: true }).map((animation) => ({
  state: animation.playState, start: animation.startTime as number | null, now: animation.currentTime as number, duration: animation.effect!.getTiming().duration as number,
  properties: [...new Set((animation.effect as KeyframeEffect).getKeyframes().flatMap((frame) => Object.keys(frame)))].filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)),
})));

test("模拟 daemon · Domo 两行：状态和头像一致，第二行写要决定的事、出错原因或最近在做什么，行尾写话题数", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ready(start);
    for (const [title, mood, figure, label, text, count] of [
      [NEEDS, "needs", "clover", "等待你", "先发内测版，还是直接发正式版？", ""],
      [ERROR, "error", "bunny", "出错", "Weekly limit reached", ""],
      [WORKING, "working", "bolt", "运行中", "我先核对安装包签名，再检查自动更新能不能装上。", ""],
      [PHOTO, "idle", "image", "", "测试补完了，等你确认后合并。周五前不发布。", ""],
      [WOOD, "idle", "mushroom", "", "", "5 个话题"],
      ["Domo 协调（唤醒）", "error", "kite", "出错", "插件已退出", ""],
    ] as const) {
      await expect(avatar(page, title)).toHaveAttribute("data-mood", mood);
      await expect(avatar(page, title)).toHaveAttribute("data-avatar", figure);
      if (label) await expect(row(page, title).getByRole("img", { name: label })).toBeVisible();
      await expect(row(page, title)).toContainText(text);
      const topics = agents(page).getByRole("button", { name: `“${title}”的话题` });
      if (count) await expect(topics).toHaveText(count);
      else await expect(topics).toHaveCount(0);
    }
    // 其他电脑上的写电脑名；那台是旧版，没有第二行文字，显示默认形象。
    await expect(row(page, "Domo：移动端")).toContainText("MacBook");
    await expect(avatar(page, "Domo：移动端")).toHaveAttribute("data-avatar", "peak");
    await expect(row(page, NEEDS)).not.toContainText("本机");

    // 派出的任务见右侧边栏，这里不写数量。
    await expect(agents(page)).not.toContainText("派出");

    // 看过出错的就不再提醒。
    await row(page, ERROR).click();
    await row(page, WORKING).click();
    await expect(avatar(page, ERROR)).toHaveAttribute("data-mood", "idle");
    await expect(row(page, ERROR).getByRole("img", { name: "出错" })).toBeVisible();
  });
});

test("模拟 daemon · Domo 在两种视图里的位置和缩进相同，话题图标对齐名字，最窄时看得到名字", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ready(start);
    await agents(page).getByRole("button", { name: `“${WOOD}”的话题` }).click();
    await page.mouse.move(800, 600);
    await page.waitForTimeout(300);
    const boxes = () => agents(page).locator("[data-session-id]:visible, [data-avatar]").evaluateAll((items) => items.map((item) => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return [x, y, width, height];
    }));
    const folders = await boxes();
    expect(folders.length).toBeGreaterThan(18);
    await expect(nav(page).getByRole("heading", { name: "Domo", exact: true })).toBeVisible();
    for (const on of [true, false]) {
      await showActivity(page, on);
      expect(await boxes()).toEqual(folders);
    }
    const topic = agents(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: `“${WOOD}”的话题` }) }).getByRole("listitem").first();
    const icon = (await topic.locator("[data-session-id] svg").first().boundingBox())!;
    expect(Math.abs(icon.x - (await row(page, WOOD).getByText(WOOD).boundingBox())!.x)).toBeLessThanOrEqual(1);

    await narrow(page);
    for (const title of [NEEDS, WOOD, "Domo：移动端"]) {
      expect((await row(page, title).getByText(title).boundingBox())!.width).toBeGreaterThanOrEqual(48);
    }
    expect(await nav(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });
});

test("模拟 daemon · 话题数和小箭头在第二行，点击只展开收起，最窄和悬停时都不盖住操作", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ready(start);
    const topics = agents(page).getByRole("button", { name: `“${WOOD}”的话题` });
    const arrow = topics.locator("svg");
    const count = topics.getByText("5 个话题");
    const group = agents(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: `“${WOOD}”的话题` }) }).getByRole("listitem");
    const title = row(page, WOOD).getByText(WOOD);
    const archive = agents(page).getByRole("button", { name: `归档“${WOOD}”` });
    await expect(agents(page).getByRole("button", { name: /的话题$/ })).toHaveCount(1);
    const apart = async () => {
      const name = (await title.boundingBox())!;
      const number = (await count.boundingBox())!;
      const icon = (await arrow.boundingBox())!;
      expect(number.y).toBeGreaterThanOrEqual(name.y + name.height);
      expect(icon.x).toBeGreaterThanOrEqual(number.x + number.width);
      expect(icon.width).toBe(10);
      expect(icon.x + icon.width).toBeLessThanOrEqual((await nav(page).boundingBox())!.x + (await nav(page).boundingBox())!.width);
      await row(page, WOOD).hover();
      await expect(archive).toBeVisible();
      const button = (await archive.boundingBox())!;
      expect((await topics.boundingBox())!.y).toBeGreaterThanOrEqual(button.y + button.height);
      await page.mouse.move(800, 600);
    };
    await apart();
    const heading = page.locator("header");
    await count.click();
    await expect(topics).toHaveAttribute("aria-expanded", "true");
    await expect(group.first()).toBeVisible();
    await expect(heading).not.toContainText(WOOD);
    await arrow.click();
    await expect(topics).toHaveAttribute("aria-expanded", "false");
    await expect(group.first()).toBeHidden();
    await expect(heading).not.toContainText(WOOD);
    await row(page, WOOD).click();
    await expect(heading).toContainText(WOOD);
    await narrow(page);
    await apart();
  });
});

test("模拟 daemon · 头像动画：只动变换，几个头像错开，重建后接着原来的位置，看不见时停下，减少动态效果时不动", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ready(start);
    const working = await motions(page, WORKING);
    expect(working).toMatchObject([{ state: "running", duration: 3800 }, { state: "running", duration: 3800 }]);
    const needs = await motions(page, NEEDS);
    expect(needs).toMatchObject([{ state: "running", duration: 5200 }, { state: "running", duration: 5200 }]);
    for (const { properties } of [...working, ...needs]) expect(properties).toEqual(["transform"]);
    expect(working[0]!.start! / working[0]!.duration).not.toBeCloseTo(needs[0]!.start! / needs[0]!.duration, 2);
    // 闲置、刚出现就是出错的和上传的图片都不动。
    for (const title of [WOOD, ERROR, "Domo 协调（唤醒）", PHOTO]) expect(await motions(page, title)).toEqual([]);

    // 只留 MacBook 再换回来，头像重建，起点不变。
    await page.getByRole("group", { name: "主要入口" }).getByRole("button", { name: /^远程连接/ }).click();
    const local = page.getByRole("menuitemcheckbox", { name: /^本机/ });
    await local.click();
    await expect(row(page, WORKING)).toHaveCount(0);
    await local.click();
    await page.keyboard.press("Escape");
    expect((await motions(page, WORKING)).map((motion) => motion.start)).toEqual(working.map((motion) => motion.start));

    // 收起侧栏停下，展开后仍按原来的起点。
    const states = async (title: string) => [...new Set((await motions(page, title)).map(({ state }) => state))];
    await page.keyboard.press("ControlOrMeta+b");
    await expect.poll(() => states(WORKING)).toEqual(["paused"]);
    await page.keyboard.press("ControlOrMeta+b");
    await expect.poll(() => states(WORKING)).toEqual(["running"]);
    expect((await motions(page, WORKING)).map((motion) => motion.start)).toEqual(working.map((motion) => motion.start));

    // 滚出可见范围也停下。
    await page.setViewportSize({ width: 1100, height: 420 });
    await nav(page).getByText("mobile", { exact: true }).last().scrollIntoViewIfNeeded();
    await expect.poll(() => states(WORKING)).toEqual(["paused"]);
    await avatar(page, WORKING).scrollIntoViewIfNeeded();
    await expect.poll(() => states(WORKING)).toEqual(["running"]);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => motions(page, WORKING)).toEqual([]);
    expect(await motions(page, NEEDS)).toEqual([]);
    await expect(avatar(page, WORKING)).toHaveAttribute("data-mood", "working");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect.poll(() => states(WORKING)).toEqual(["running"]);
  });
});

test("模拟 daemon · 头像在刚出错时晃一次，切换视图不再晃", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ready(start);
    await row(page, WOOD).click();
    await expect(page.locator("header")).toContainText(WOOD);
    await send(page, "模拟出错");
    await expect(avatar(page, WOOD)).toHaveAttribute("data-mood", "working");
    // 切走后才出错，没看过。
    await row(page, PHOTO).click();
    await page.evaluate(() => {
      const list: number[] = [];
      Object.assign(window, { shakes: list });
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (this: Element, frames, options) {
        if (typeof options === "number") list.push(options);
        return animate.call(this, frames, options);
      };
    });
    await expect(avatar(page, WOOD)).toHaveAttribute("data-mood", "error");
    const shakes = () => page.evaluate(() => (window as unknown as { shakes: number[] }).shakes);
    expect(await shakes()).toEqual([360]);
    await showActivity(page);
    await showActivity(page, false);
    expect(await shakes()).toEqual([360]);
    // 看过后回到闲置。
    await row(page, WOOD).click();
    await row(page, PHOTO).click();
    await expect(avatar(page, WOOD)).toHaveAttribute("data-mood", "idle");
  });
});

test("模拟 daemon · 侧栏 Domo 截图：四种状态、几何、木头和上传的图片，深浅色、最窄、两种视图，动画的几个时间点", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ready(start);
    await page.setViewportSize({ width: 1100, height: 900 });
    await agents(page).getByRole("button", { name: `“${WOOD}”的话题` }).click();
    await page.mouse.move(800, 600);
    for (const appearance of ["light", "dark"] as const) {
      await theme(page, appearance);
      await shot(page, `domo-folders-${appearance}`);
      await showActivity(page);
      await page.mouse.move(800, 600);
      await shot(page, `domo-activity-${appearance}`);
      await showActivity(page, false);
    }
    await narrow(page);
    await shot(page, "domo-narrow-dark");
    await theme(page, "light");
    await shot(page, "domo-narrow-light");

    // 上传的图片在右下角标状态。
    await row(page, PHOTO).click();
    await send(page, "模拟出错");
    await row(page, WORKING).click();
    await page.mouse.move(800, 600);
    for (const mood of ["working", "error"]) {
      await expect(avatar(page, PHOTO)).toHaveAttribute("data-mood", mood);
      await avatar(page, PHOTO).evaluate((element) => {
        const copy = document.createElement("div");
        copy.id = "photo";
        copy.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:9999;padding:4px;background:white;zoom:4";
        copy.append(element.cloneNode(true));
        document.body.append(copy);
      });
      await page.locator("#photo").screenshot({ path: `e2e/artifacts/domo-photo-${mood}.png`, scale: "device" });
      await page.locator("#photo").evaluate((element) => element.remove());
    }

    // 每种状态在清单的几个时间点各停一格，放大后排成一行。
    for (const [title, mood, times] of [
      [NEEDS, "needs", [0, 0.025, 0.069, 0.116, 0.15, 0.182, 0.2475, 1]], [WORKING, "working", [0, 0.095, 0.185, 0.28, 0.42, 0.57, 0.66, 1]],
    ] as const) {
      await avatar(page, title).evaluate((element, offsets) => {
        const strip = document.createElement("div");
        strip.id = "motion-strip";
        strip.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:9999;display:flex;gap:7px;padding:3px;background:white;zoom:3.6";
        document.body.append(strip);
        const nodes = [element, ...element.querySelectorAll("*")];
        for (const offset of offsets) {
          const copy = element.cloneNode(true) as Element;
          strip.append(copy);
          const copies = [copy, ...copy.querySelectorAll("*")];
          for (const { effect } of element.getAnimations({ subtree: true })) {
            const { target } = effect as KeyframeEffect;
            const duration = effect!.getTiming().duration as number;
            const still = copies[nodes.indexOf(target!)]!.animate((effect as KeyframeEffect).getKeyframes(), { duration, fill: "both" });
            still.pause();
            still.currentTime = offset * duration;
          }
        }
      }, times);
      await page.locator("#motion-strip").screenshot({ path: `e2e/artifacts/domo-motion-${mood}.png`, scale: "device" });
      await page.locator("#motion-strip").evaluate((element) => element.remove());
    }
  });
});
