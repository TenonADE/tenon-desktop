import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { send, shot, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation");
const card = (page: Page) => page.getByRole("complementary", { name: "任务概览" });
const popup = (page: Page) => page.getByRole("dialog", { name: "任务概览" });
const button = (page: Page) => page.locator("header").getByRole("button", { name: "任务概览" });
const section = (root: Locator, name: string | RegExp) => root.getByRole("region", { name });
const feed = (page: Page) => page.locator(".tn-feed > *");
const scrollTop = (page: Page) => feed(page).evaluate((el) => el.scrollTop);
const open = (page: Page, title: string) => nav(page).getByText(title, { exact: true }).click();
const showOlder = (page: Page) => nav(page).getByRole("button", { name: /^再显示 \d+ 个$/ }).first().click();
const box = async (target: Locator) => (await target.boundingBox())!;

/** 窗口内容区的大小。 */
async function resize(electron: ElectronApplication, page: Page, width: number, height: number) {
  await electron.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size[0]!, size[1]!), [width, height]);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
}

/** 跳过去之后，这一步排在消息流顶边附近，不再移动。 */
async function expectAtTop(page: Page, step: Locator) {
  const offset = async () => Math.round((await box(step)).y - (await box(feed(page))).y);
  await expect.poll(offset).toBeGreaterThanOrEqual(31);
  await expect.poll(offset).toBeLessThanOrEqual(33);
  await page.waitForTimeout(600);
  expect(Math.abs(await offset() - 32)).toBeLessThanOrEqual(1);
}

test("任务概览 · 宽窗口并排，窄窗口收成弹层，显示与隐藏重启后保留", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await resize(electron(), page, 1500, 800);
    await expect(card(page)).toHaveCount(0);
    await expect(button(page)).toHaveCount(0);
    await showOlder(page);
    await open(page, "整理依赖版本（长任务）");
    await expect(card(page)).toBeVisible();

    // 正文栏保持完整宽度，卡片不盖住正文和输入框；内容过长时在卡片里滚动。
    const lane = page.locator(".tn-lane").first();
    const input = page.getByRole("textbox", { name: "消息" });
    const main = await box(page.getByRole("main"));
    const shown = await box(card(page));
    expect(Math.round((await box(lane)).width)).toBe(800);
    expect((await box(lane)).x + 800).toBeLessThanOrEqual(shown.x);
    expect((await box(input)).x + (await box(input)).width).toBeLessThan(shown.x);
    await section(card(page), /^命令/).getByRole("button", { name: /^另外 \d+ 条$/ }).click();
    await expect.poll(() => card(page).evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect((await box(card(page))).y + (await box(card(page))).height).toBeLessThan(main.y + main.height);

    // 往上翻之后显示、隐藏，看到的内容不动。
    await feed(page).hover();
    await page.mouse.wheel(0, -3000);
    await page.waitForTimeout(500);
    const from = await scrollTop(page);
    await page.keyboard.press("ControlOrMeta+Shift+o");
    await expect(card(page)).toHaveCount(0);
    expect(Math.round((await box(lane)).width)).toBe(800);
    await page.waitForTimeout(500);
    expect(await scrollTop(page)).toBe(from);
    await button(page).click();
    await expect(card(page)).toBeVisible();
    await page.waitForTimeout(500);
    expect(await scrollTop(page)).toBe(from);

    // 折叠一段、隐藏卡片，重启后都保留。
    await section(card(page), "任务信息").getByRole("button", { name: "任务信息" }).click();
    await expect(card(page).getByText("默认（Opus 5.6）")).toHaveCount(0);
    await button(page).click();
    await expect(button(page)).toHaveAttribute("aria-expanded", "false");

    const again = await start();
    await resize(electron(), again, 1500, 800);
    await showOlder(again);
    await open(again, "登录改成验证码方式");
    await expect(button(again)).toHaveAttribute("aria-expanded", "false");
    await expect(card(again)).toHaveCount(0);
    await button(again).click();
    await expect(section(card(again), /^计划/)).toBeVisible();
    await expect(card(again).getByText("默认（Opus 5.6）")).toHaveCount(0);

    // 放不下时收成按钮，弹层里内容相同，在标题栏下面，不超出窗口。
    await resize(electron(), again, 760, 520);
    await expect(card(again)).toHaveCount(0);
    await expect(popup(again)).toHaveCount(0);
    await button(again).click();
    await expect(section(popup(again), /^计划/)).toBeVisible();
    await expect(popup(again)).toHaveCSS("opacity", "1");
    const layer = await box(popup(again));
    expect(layer.y).toBeGreaterThan((await box(button(again))).y);
    expect(layer.y + layer.height).toBeLessThanOrEqual(520);
    await again.keyboard.press("Escape");
    await expect(popup(again)).toHaveCount(0);
    await again.keyboard.press("ControlOrMeta+Shift+o");
    await expect(popup(again)).toBeVisible();
    await again.keyboard.press("ControlOrMeta+Shift+o");
    await expect(popup(again)).toHaveCount(0);

    // 首页没有概览，快捷键也不起作用。
    await resize(electron(), again, 1500, 800);
    await expect(card(again)).toBeVisible();
    await again.keyboard.press("ControlOrMeta+n");
    await expect(button(again)).toHaveCount(0);
    await again.keyboard.press("ControlOrMeta+Shift+o");
    await open(again, "登录改成验证码方式");
    await expect(card(again)).toBeVisible();
  });
});

test("任务概览 · 大字号的正文栏更宽，放不下时收成弹层，不压窄正文", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const lane = async () => Math.round((await box(page.locator(".tn-lane").first())).width);
    const size = async (name: string) => {
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "外观", exact: true }).click();
      await page.getByRole("radio", { name, exact: true }).click();
      await page.getByRole("button", { name: "返回", exact: true }).click();
    };
    await resize(electron(), page, 1500, 800);
    await showOlder(page);
    await open(page, "登录改成验证码方式");
    await expect(card(page)).toBeVisible();
    await size("大");
    await expect(button(page)).toHaveAttribute("aria-expanded", "false");
    await expect(card(page)).toHaveCount(0);
    expect(await lane()).toBe(906);
    await resize(electron(), page, 1620, 800);
    await expect(card(page)).toBeVisible();
    expect(await lane()).toBe(906);
  });
});

test("任务概览 · 各段内容，点文件和命令跳到消息流里的位置", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    const page = await start();
    await resize(electron(), page, 1500, 800);
    await showOlder(page);
    await open(page, "登录改成验证码方式");
    const info = section(card(page), "任务信息");
    await expect(info).toContainText("tenon");
    await expect(info).toContainText("~/Developer/tenon");
    await expect(info).toContainText("本机");
    await expect(info).toContainText("Claude默认（Opus 5.6）");
    await expect(info).toContainText("额度 · 5 小时40%");
    await expect(info).not.toContainText("上下文");
    const plan = section(card(page), /^计划/);
    await expect(plan.getByRole("button")).toHaveText("计划4/4");
    await expect(plan.getByRole("listitem")).toHaveText([/核对现有分支$/, /接入短信验证码$/, /替换登录页$/, /跑全部测试$/]);
    const files = section(card(page), "改动的文件 5");
    await expect(files.getByRole("button").first()).toHaveText("改动的文件 5+79 −6");
    await expect(files.getByRole("button", { name: /^src\// })).toHaveCount(5);
    await expect(section(card(page), "一起做的任务")).toHaveCount(0);
    const commands = section(card(page), "命令");
    await expect(commands.getByRole("button")).toHaveText(["命令4", "pnpm vitest run code-login失败", "另外 3 条"]);
    await shot(page, "overview-light");

    // 步骤还收在合并行里：先展开，再停到最近一次改这个文件的位置。
    const summary = page.getByRole("button", { name: /^运行了 3 条命令/ });
    await expect(summary).toHaveAttribute("aria-expanded", "false");
    await files.getByRole("button", { name: /code-login\.ts/ }).click();
    await expect(summary).toHaveAttribute("aria-expanded", "true");
    await expectAtTop(page, page.locator(".tn-step", { hasText: "code-login.ts+1 −1" }));
    await commands.getByRole("button", { name: "另外 3 条" }).click();
    await commands.getByRole("button", { name: /^pnpm vitest run auth$/ }).click();
    await expectAtTop(page, page.locator(".tn-step", { hasText: "pnpm vitest run auth" }));

    // 几百条的长任务：跳到很早以前、还没渲染过的位置。
    await open(page, "整理依赖版本（长任务）");
    await expect(section(card(page), /^改动的文件 80/).getByRole("button", { name: /package\.json/ })).toHaveCount(5);
    await section(card(page), "命令").getByRole("button", { name: /p9 test/ }).click();
    await expectAtTop(page, page.locator(".tn-step", { hasText: "pnpm --filter p9 test" }));
    await section(card(page), "命令").getByRole("button", { name: /p72 test/ }).click();
    await expectAtTop(page, page.locator(".tn-step", { hasText: "pnpm --filter p72 test" }));

    // 一起做的任务：子助手、本机交办直接打开，跨电脑的走连接引导。
    const tasks = section(card(page), "一起做的任务");
    await open(page, "请子 agent 核对测试命令");
    await tasks.getByRole("button", { name: /^只读检查 README\.md/ }).click();
    await expect(page.locator("header").getByText("子 agent：检查测试命令")).toBeVisible();
    await open(page, "并行跑基准");
    await tasks.getByRole("button", { name: /进行中$/ }).click();
    await expect(page.locator("header").getByText("受托：跑基准")).toBeVisible();
    await open(page, "跨机委派（卡片状态）");
    await expect(tasks.getByRole("button")).toHaveText([/4$/, /等待输入$/, /状态未知$/, /已请求取消$/, /已完成$/]);
    await tasks.getByRole("button", { name: /已完成$/ }).click();
    await expect(page.getByRole("dialog").filter({ hasText: "b-host" })).toBeVisible();
    await page.keyboard.press("Escape");

    // 窄窗口的弹层里点一条，弹层关上再跳。
    await resize(electron(), page, 900, 700);
    await open(page, "登录改成验证码方式");
    await button(page).click();
    await popup(page).getByRole("button", { name: /失败$/ }).click();
    await expect(popup(page)).toHaveCount(0);
    await expectAtTop(page, page.locator(".tn-step", { hasText: "code-login失败" }));

    // 文件夹：只打开已有的本机文件夹。
    await electron().evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { opened });
      shell.openPath = async (path) => {
        opened.push(path);
        return "";
      };
    });
    const folder = join(home, "文件夹");
    mkdirSync(folder);
    writeFileSync(join(folder, "a.txt"), "");
    const results = await page.evaluate((paths) => Promise.all(paths.map((path) => window.tenon!.openDirectory(path))),
      [folder, join(folder, "a.txt"), join(folder, "没有"), "https://example.com", "file://" + folder, "."]);
    expect(results).toEqual([true, false, false, false, false, false]);
    expect(await electron().evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual([folder]);
    await button(page).click();
    await popup(page).getByRole("button", { name: /^打开文件夹/ }).click();
    await expect(page.getByText("打不开这个文件夹")).toBeVisible();
  });
});

test("任务概览 · 进行中内容跟着更新，滚动位置不动", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await resize(electron(), page, 1500, 800);
    await showOlder(page);
    await open(page, "登录改成验证码方式");
    await send(page, "再补两条用例");
    await expect(page.locator(".tn-feed").getByText(/^\d+ 秒$/)).toBeVisible();
    await feed(page).hover();
    const end = await scrollTop(page);
    await page.mouse.wheel(0, -500);
    await expect.poll(() => scrollTop(page)).toBeLessThan(end);
    const from = await scrollTop(page);

    await expect(section(card(page), "任务信息")).toContainText("上下文92%");
    await expect(section(card(page), "改动的文件 6")).toBeVisible();
    const commands = section(card(page), "命令").getByRole("button");
    await expect(commands).toHaveText(["命令5", "pnpm test等待批准", "pnpm vitest run code-login失败", "另外 3 条"]);
    expect(await scrollTop(page)).toBe(from);

    // 确认区和卡片并排，互不遮挡。
    const dock = page.getByRole("group", { name: "等你确认" });
    await expect(dock).toBeVisible();
    expect((await box(dock)).x + (await box(dock)).width).toBeLessThan((await box(card(page))).x);
    await dock.getByRole("button", { name: /^本次允许/ }).click();
    await expect(commands).toHaveText(["命令5", "pnpm vitest run code-login失败", "另外 4 条"]);
  });
});
