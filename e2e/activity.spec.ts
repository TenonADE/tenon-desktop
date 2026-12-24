import { expect, test, type Page } from "@playwright/test";
import { mockOnline, pickSub, send, shot, showActivity, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const section = (page: Page, name: string) => nav(page).getByRole("region", { name, exact: true });
/** 一行对话，按标题开头找。 */
const task = (scope: ReturnType<typeof nav>, title: string) => scope.locator("[data-session-id]").filter({ hasText: title });
const headings = (page: Page) => nav(page).getByRole("heading", { level: 3 });

/** 8 月 5 日 15:30 打开活动视图。演示对话的活动时间从这时往前推。 */
async function open(start: () => Promise<Page>, time = new Date(2026, 7, 5, 15, 30)) {
  const page = await start();
  await page.clock.install({ time });
  await page.reload();
  // “设计 token”跑到审批后分区固定下来。
  await expect(nav(page).getByRole("button", { name: "11 件需要你" })).toBeVisible();
  await showActivity(page);
  return page;
}

/** 右键打开菜单，点一项或子菜单里的一项。 */
async function choose(page: Page, target: ReturnType<typeof nav>, item: string | RegExp, parent?: string) {
  await target.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toHaveCSS("opacity", "1");
  await expect(menu).toHaveCSS("scale", "none");
  await menu.getByRole("menuitem", { name: parent ?? item, exact: true }).click();
  if (parent) await pickSub(page, page.getByRole("menu").nth(1).getByText(item, { exact: true }));
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.mouse.move(800, 600);
}

/** 依次打开几个对话，看过的在切走后离开“待查看”。 */
async function read(page: Page, ...titles: string[]) {
  for (const title of titles) {
    await task(section(page, "待查看"), title).click();
    await expect(page.locator("header")).toContainText(title);
  }
}

async function setRange(page: Page, name: string) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  const range = page.getByRole("radiogroup", { name: "活动视图的最近范围" });
  await range.getByRole("radio", { name, exact: true }).click();
  await expect(range.getByRole("radio", { name, exact: true })).toBeChecked();
}

test("模拟 daemon · 活动视图：开关默认关闭、重启后保留，分区按顺序排，每个对话只出现一次", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const toggle = page.getByRole("button", { name: "活动视图", exact: true });
    await expect(headings(page)).toHaveText(["总管", "需要你11", "待查看", "运行中2", "今天", "更早1"]);
    // 除了要处理的总管，没有重复的行。
    const ids = await nav(page).locator("[data-session-id]:visible").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-session-id")));
    const agents = await section(page, "总管").locator("[data-session-id]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-session-id")));
    expect(ids.filter((id, index) => ids.indexOf(id) !== index).every((id) => agents.includes(id))).toBe(true);

    // 不在本机的才写电脑名。
    const review = section(page, "待查看");
    await expect(task(review, "调整侧栏间距")).toContainText(/tenon · feat\/ui · \d+分钟前/);
    await expect(task(review, "检查移动端构建")).toContainText(/mobile · ci\/mobile · MacBook · \d小时前/);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(nav(page).getByRole("button", { name: "项目 tenon", exact: true })).toBeVisible();
    await toggle.click();
    const reopened = await start();
    await expect(reopened.getByRole("button", { name: "活动视图", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(section(reopened, "待查看")).toBeVisible();
  });
});

test("模拟 daemon · 需要你：第二行写要决定什么，子任务单独列出，处理完离开；总管派出的平时不列", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const needs = section(page, "需要你");
    for (const [title, text] of [
      ["设计 token 明暗主题", "是否批准：pnpm test"], ["受托：真机安装测试", "是否批准：pnpm device:install"], ["准备报告", "需要哪些内容？"],
      ["总管：准备 1.0 发布", "先发内测版，还是直接发正式版？"], ["读取测试配置（进程退出）", "原生进程已退出"],
    ] as const) await expect(task(needs, title)).toContainText(text);
    // 上级在判断的不用你处理，和其他派出的一样收在总管下。
    await expect(task(nav(page), "受托：运行迁移（上级判断中）")).toHaveCount(0);

    await task(needs, "受托：真机安装测试").click();
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(task(needs, "受托：真机安装测试")).toHaveCount(0);
    // 正打开的留一行，在派出它的总管下面，切走后收起。
    await expect(task(section(page, "总管"), "受托：真机安装测试")).toBeVisible();
    await task(needs, "准备报告").click();
    await expect(task(nav(page), "受托：真机安装测试")).toHaveCount(0);
  });
});

test("模拟 daemon · 总管行的“派出 n”打开任务面板，悬停时仍能点", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const board = section(page, "总管").getByRole("button", { name: "“Super agent 协调（唤醒）”派出 3，打开任务面板" });
    const before = await board.boundingBox();
    await board.hover();
    expect(await board.boundingBox()).toEqual(before);
    await board.click();
    await expect(page.locator("header")).toContainText("Super agent 协调（唤醒）");
    await expect(page.getByRole("complementary", { name: "右侧边栏" }).getByRole("region", { name: "任务清单" })).toBeVisible();
  });
});

test("模拟 daemon · 待查看：看过的切走后才离开，看着时跑完也一样；子任务收成“+n”", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const review = section(page, "待查看");
    await read(page, "调整侧栏间距");
    await expect(task(review, "调整侧栏间距").getByRole("img", { name: "有未读回复" })).toHaveCount(0);
    await expect(task(review, "调整侧栏间距")).toContainText("feat/ui");
    await read(page, "总结这个项目");
    await expect(task(review, "调整侧栏间距")).toHaveCount(0);
    await expect(task(section(page, "今天"), "调整侧栏间距")).toBeVisible();

    await task(section(page, "今天"), "调整侧栏间距").click();
    await send(page, "跑一遍完整构建");
    await expect(task(section(page, "运行中"), "调整侧栏间距")).toBeVisible();
    await expect(task(review, "调整侧栏间距")).toBeVisible();
    await read(page, "整理依赖版本（长任务）");
    await expect(task(section(page, "今天"), "调整侧栏间距")).toBeVisible();

    const running = section(page, "运行中");
    await expect(task(running, "并行跑基准")).toContainText("+1");
    await expect(task(running, "受托：跑基准")).toBeHidden();
    await running.getByRole("button", { name: "“并行跑基准”的子任务" }).click();
    await task(running, "受托：跑基准").click();
    await running.getByRole("button", { name: "“并行跑基准”的子任务" }).click();
    await expect(task(running, "受托：跑基准")).toBeVisible();
    await expect(task(running, "受托：跑基准")).toHaveCount(1);
  });
});

test("模拟 daemon · 置顶、提醒和分组：提醒到期写明，分组跟着最靠前的成员，只剩一个时行尾写分组名", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const review = section(page, "待查看");
    await choose(page, task(review, "整理现有上下文"), "全局", "置顶");
    await expect(task(section(page, "置顶"), "整理现有上下文")).toContainText("website");

    await read(page, "调整侧栏间距", "运行测试", "核对开发流程", "总结这个项目");
    const today = section(page, "今天");
    await expect(task(today, "调整侧栏间距")).toBeVisible();
    // 新建分组后拉进还没看过的，整组移到“待查看”。
    await choose(page, task(today, "调整侧栏间距"), "新建分组…", "对话分组");
    const dialog = page.getByRole("dialog", { name: "新建分组", exact: true });
    await dialog.getByRole("textbox").fill("侧栏改版");
    await dialog.getByRole("textbox").press("Enter");
    await expect(task(today, "调整侧栏间距")).toContainText("侧栏改版");
    await choose(page, task(review, "登录改成验证码方式"), "侧栏改版", "对话分组");
    const group = review.getByRole("region", { name: "侧栏改版", exact: true });
    await expect(group.locator("[data-session-id]")).toHaveText([/^登录改成验证码方式.*tenon · main/, /^调整侧栏间距tenon$/]);
    await expect(review.locator("[data-session-id]").first()).toContainText("登录改成验证码方式");

    await choose(page, task(group, "调整侧栏间距"), /^1 小时后/, "稍后提醒");
    await expect(task(section(page, "稍后提醒"), "调整侧栏间距")).toBeHidden();
    await section(page, "稍后提醒").getByRole("button", { name: "稍后提醒", exact: true }).click();
    await expect(task(section(page, "稍后提醒"), "调整侧栏间距")).toContainText("16:3");
    await page.clock.fastForward("01:01:00");
    await expect(task(group, "调整侧栏间距")).toContainText("提醒时间到了 · tenon");
    await task(group, "调整侧栏间距").click();
    await expect(task(group, "调整侧栏间距")).toContainText("提醒时间到了 · tenon");
    await task(section(page, "置顶"), "整理现有上下文").click();
    await expect(task(group, "调整侧栏间距")).not.toContainText("提醒时间到了");
  });
});

test("模拟 daemon · 运行中：超过 5 条时收起其余，正打开的始终可见", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const titles = ["调整侧栏间距", "登录改成验证码方式", "总结这个项目", "运行测试", "核对开发流程", "整理现有上下文"];
    // 时间停住，回复就一直在跑。
    await page.clock.pauseAt(new Date(2026, 7, 5, 16, 0));
    for (const title of titles) {
      await task(section(page, "待查看"), title).click();
      await send(page, "继续");
    }
    const running = section(page, "运行中");
    await expect(running.getByRole("heading")).toHaveText("运行中8");
    await expect(running.locator("[data-session-id]:visible")).toHaveCount(5);
    await expect(task(running, "并行跑基准")).toHaveCount(0);
    await running.getByRole("button", { name: "再显示 3 个" }).click();
    await expect(running.locator("[data-session-id]:visible")).toHaveCount(8);
    await task(running, "并行跑基准").click();
    await running.getByRole("button", { name: "收起", exact: true }).click();
    await expect(running.locator("[data-session-id]:visible")).toHaveCount(6);
    await expect(task(running, "并行跑基准")).toBeVisible();
  });
});

test("模拟 daemon · 更早：悬停可以归档，收起时留下正打开的，切回按文件夹时收起；最近范围改了立即生效，跨零点自动更新", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start, new Date(2026, 7, 5, 23, 50));
    const earlier = section(page, "更早");
    const old = "整理现有上下文";
    await read(page, old, "运行测试", "调整侧栏间距", "总结这个项目");
    const head = earlier.getByRole("button", { name: "更早", exact: true });
    await expect(task(earlier, old)).toBeHidden();
    await head.click();
    await expect(task(earlier, old)).toContainText("website");
    await task(earlier, old).click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await head.click();
    await expect(task(earlier, old)).toHaveCount(1);
    await expect(task(earlier, old)).toBeVisible();

    await head.click();
    await showActivity(page, false);
    await expect(earlier).toHaveCount(0);
    await showActivity(page);
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await head.click();
    await task(earlier, "运行测试").hover();
    await earlier.getByRole("button", { name: "归档“运行测试”" }).click();
    await expect(task(nav(page), "运行测试")).toHaveCount(0);

    // 最近 48 小时把它收进来，标题就是选中的文案，重启后保留。
    await setRange(page, "最近 48 小时");
    await shot(page, "activity-settings");
    await page.getByRole("button", { name: "返回", exact: true }).click();
    await expect(task(section(page, "最近 48 小时"), old)).toBeVisible();
    await setRange(page, "今天");
    await page.getByRole("button", { name: "返回", exact: true }).click();
    await expect(task(section(page, "今天"), "调整侧栏间距")).toBeVisible();
    await page.clock.fastForward("12:00");
    await expect(task(earlier, "调整侧栏间距")).toHaveCount(1);
    await expect(task(section(page, "今天"), "调整侧栏间距")).toHaveCount(0);
  });
});

test("模拟 daemon · 活动视图：离线电脑的对话仍列出并置灰", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await showActivity(page, false);
    await mockOnline(page, "MacBook", false);
    await showActivity(page);
    const row = task(section(page, "待查看"), "检查移动端构建");
    await expect(row.locator("xpath=ancestor::*[@data-row]")).toHaveCSS("opacity", "0.5");
  });
});

test("模拟 daemon · 活动视图的深色、浅色和最窄宽度都不溢出，看得到标题开头", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await choose(page, task(section(page, "待查看"), "整理发布检查表（交接）"), "全局", "置顶");
    await choose(page, task(section(page, "待查看"), "检查 codex CLI 更新"), /^明天早上/, "稍后提醒");
    await read(page, "补导出功能的测试（Grok 用量）", "补导出功能的测试（agy 用量）", "补导出功能的测试（Pi 用量）", "补导出功能的测试（Codex 用量）",
      "补导出功能的测试（Claude 用量）", "整理现有上下文", "核对开发流程", "运行测试", "更新 README 标题和测试命令", "调整超时（在另一台电脑上批准）",
      "交接：本机 → MacBook → 本机", "请同事核对测试和构建命令", "整理依赖版本（长任务）");
    await choose(page, task(section(page, "待查看"), "调整侧栏间距"), "新建分组…", "对话分组");
    const dialog = page.getByRole("dialog", { name: "新建分组", exact: true });
    await dialog.getByRole("textbox").fill("侧栏改版");
    await dialog.getByRole("textbox").press("Enter");
    await choose(page, task(section(page, "运行中"), "并行跑基准"), "侧栏改版", "对话分组");
    await task(section(page, "今天"), "补导出功能的测试（Pi 用量）").click();
    await page.mouse.move(800, 600);

    const theme = async (appearance: "dark" | "light") => {
      await page.evaluate((value) => window.tenon!.setTheme({ appearance: value }), appearance);
      await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(appearance === "dark");
      await page.waitForTimeout(250);
    };
    await page.setViewportSize({ width: 1100, height: 1760 });
    for (const appearance of ["dark", "light"] as const) {
      await theme(appearance);
      if (appearance === "dark") {
        // 同组在跑的写一行，行尾和其他分区对齐。
        const review = section(page, "待查看");
        await expect(task(review, "并行跑基准")).not.toContainText("前");
        const right = async (row: ReturnType<typeof nav>) => { const box = (await row.boundingBox())!; return Math.round(box.x + box.width); };
        expect(await right(task(section(page, "今天"), "补导出功能的测试（Pi 用量）").getByTitle("tenon", { exact: true })))
          .toBe(await right(section(page, "更早").getByText("7", { exact: true })));
      }
      await shot(page, `activity-${appearance}`);
    }
    await theme("dark");
    await section(page, "更早").getByRole("button", { name: "更早", exact: true }).click();
    await page.mouse.move(800, 600);
    await page.waitForTimeout(250);
    await shot(page, "activity-earlier");

    const grip = (await page.getByRole("separator", { name: "侧栏宽度" }).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(200, 400, { steps: 5 });
    await page.mouse.up();
    await page.mouse.move(800, 600);
    await expect.poll(async () => Math.round((await page.getByRole("main").boundingBox())!.x)).toBe(289);
    expect(await nav(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    const titles = await nav(page).locator("[data-session-id] .min-w-12:visible").evaluateAll((items) => items.map((item) => item.clientWidth));
    expect(Math.min(...titles)).toBeGreaterThanOrEqual(48);
    await shot(page, "activity-narrow");
  });
});
