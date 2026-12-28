import { expect, test, type Page } from "@playwright/test";
import { mockOnline, pickSub, send, shot, showActivity, toggleComputers, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const section = (page: Page, name: string) => nav(page).getByRole("region", { name, exact: true });
/** 一行对话，按标题开头找。 */
const task = (scope: ReturnType<typeof nav>, title: string) => scope.locator("[data-session-id]").filter({ hasText: title });
/** 侧栏底部“稍后提醒”“更早”的按钮，列表在同名的区域里。 */
const foot = (page: Page, name: string) => nav(page).getByRole("button", { name, exact: true });
const headings = (page: Page) => nav(page).getByRole("heading", { level: 3 });

/** 8 月 5 日 15:30 打开状态视图。演示对话的活动时间从这时往前推。 */
async function open(start: () => Promise<Page>, time = new Date(2026, 7, 5, 15, 30)) {
  const page = await start();
  await page.clock.install({ time });
  await page.reload();
  // “设计 token”跑到审批后分区固定下来。
  await expect(nav(page).getByRole("button", { name: "9 件需要你" })).toBeVisible();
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
  const range = page.getByRole("radiogroup", { name: "“按状态”的最近范围" });
  await range.getByRole("radio", { name, exact: true }).click();
  await expect(range.getByRole("radio", { name, exact: true })).toBeChecked();
}

test("模拟 daemon · 状态视图：开关默认关闭、重启后保留，分区按顺序排，每个对话只出现一次", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const toggle = page.getByRole("button", { name: "按状态", exact: true });
    await expect(headings(page)).toHaveText(["需要你9", "待查看", "今天"]);
    await expect(foot(page, "更早")).toHaveText("更早1");
    // 没有重复的行，Domo 也只在自己那行。
    const ids = await nav(page).locator("[data-session-id]:visible").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-session-id")));
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);

    // 仅远端在项目名前标电脑图标，完整位置留在悬停提示里。
    const review = section(page, "待查看");
    const local = task(review, "调整侧栏间距");
    const remote = task(review, "检查移动端构建");
    await expect(local).toContainText(/\d\d:\d\dtenon·feat\/ui$/);
    await expect(local.getByTitle("tenon · feat/ui · 本机")).toBeVisible();
    await expect(local.getByRole("img", { name: "本机" })).toHaveCount(0);
    await expect(remote).toContainText(/\d\d:\d\dmobile·ci\/mobile$/);
    const place = remote.getByTitle("mobile · ci/mobile · MacBook");
    await expect(place.getByRole("img", { name: "MacBook" })).toBeVisible();
    await expect(remote.getByText("检查移动端构建")).toHaveCSS("font-weight", "600");

    await page.getByRole("button", { name: "按项目", exact: true }).click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(nav(page).getByRole("button", { name: "项目 tenon", exact: true })).toBeVisible();
    await toggle.click();
    const reopened = await start();
    await expect(reopened.getByRole("button", { name: "按状态", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(section(reopened, "待查看")).toBeVisible();
  });
});

test("模拟 daemon · 需要你：第二行写要决定什么，子任务单独列出，处理完离开；Domo 派出的标明由谁派出，处理完就不列", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const needs = section(page, "需要你");
    for (const [title, text] of [
      ["设计 token 明暗主题", "是否批准：pnpm test"], ["受托：真机安装测试", "是否批准：pnpm device:install"], ["准备报告", "需要哪些内容？"],
      ["读取测试配置（进程退出）", "原生进程已退出"],
    ] as const) await expect(task(needs, title)).toContainText(text);
    await expect(task(needs, "受托：真机安装测试").getByRole("img", { name: "MacBook", exact: true })).toBeVisible();
    await expect(task(needs, "准备报告")).not.toContainText("本机");
    // Domo 要你决定的事只写在它自己那行。
    await expect(task(needs, "Domo：")).toHaveCount(0);
    await expect(task(needs, "受托：真机安装测试").getByRole("img", { name: "由 本机 上的 Domo 协调（唤醒） 委派" })).toBeVisible();
    await expect(task(section(page, "Domo"), "Domo：准备 1.0 发布")).toContainText("先发内测版，还是直接发正式版？");
    // 上级在判断的不用你处理，和其他派出的一样不列。
    await expect(task(nav(page), "受托：运行迁移（上级判断中）")).toHaveCount(0);

    await task(needs, "受托：真机安装测试").click();
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(task(nav(page), "受托：真机安装测试")).toHaveCount(0);
  });
});

test("模拟 daemon · 待查看：看过的切走后才离开，看着时跑完也一样；子任务收成“+n”", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const review = section(page, "待查看");
    await read(page, "调整侧栏间距");
    await expect(task(review, "调整侧栏间距").getByRole("img", { name: "有未读回复" })).toHaveCount(0);
    await expect(task(review, "调整侧栏间距")).toContainText("feat/ui");
    await expect(task(review, "调整侧栏间距").getByText("调整侧栏间距")).toHaveCSS("font-weight", "400");
    await read(page, "总结这个项目");
    await expect(task(review, "调整侧栏间距")).toHaveCount(0);
    await expect(task(section(page, "今天"), "调整侧栏间距")).toBeVisible();

    await task(section(page, "今天"), "调整侧栏间距").click();
    await send(page, "跑一遍完整构建");
    await expect(task(section(page, "运行中"), "调整侧栏间距")).toBeVisible();
    await expect(task(review, "调整侧栏间距")).toBeVisible();
    await read(page, "整理依赖版本（长任务）");
    await expect(task(section(page, "今天"), "调整侧栏间距")).toBeVisible();

    // 自己有新回复、子任务还在跑的，先算待查看。
    const parent = task(review, "并行跑基准");
    await expect(parent).toContainText("+2");
    await expect(parent.getByRole("img", { name: "后台运行中" })).toBeVisible();
    await expect(parent.getByText("并行跑基准")).toHaveCSS("font-weight", "600");
    await expect(task(review, "受托：跑基准")).toBeHidden();
    await review.getByRole("button", { name: "“并行跑基准”的子对话" }).click();
    await task(review, "受托：跑基准").click();
    await review.getByRole("button", { name: "“并行跑基准”的子对话" }).click();
    await expect(task(review, "受托：跑基准")).toBeVisible();
    await expect(task(review, "受托：跑基准")).toHaveCount(1);
  });
});

test("模拟 daemon · 置顶、提醒和分组：提醒到期写明，对话分组的成员各归各的分区，不显示分组名", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const review = section(page, "待查看");
    await choose(page, task(review, "整理现有上下文"), "全局", "置顶");
    await expect(task(section(page, "置顶"), "整理现有上下文")).toContainText("website");

    await read(page, "写新版安装说明", "调整侧栏间距", "总结这个项目");
    await expect(task(section(page, "更早"), "写新版安装说明")).toContainText("handbook");
    await expect(task(review, "改发布页首屏文案")).toContainText("landing");
    await expect(nav(page).getByText("1.0 发布说明")).toHaveCount(0);

    const row = task(section(page, "今天"), "调整侧栏间距");
    await expect(row.getByText("调整侧栏间距")).toHaveCSS("font-weight", "400");
    await choose(page, row, /^1 小时后/, "稍后提醒");
    await expect(task(section(page, "稍后提醒"), "调整侧栏间距")).toBeHidden();
    await foot(page, "稍后提醒").click();
    await expect(task(section(page, "稍后提醒"), "调整侧栏间距")).toContainText("16:3");
    await page.clock.fastForward("01:01:00");
    const due = task(review, "调整侧栏间距");
    await expect(due).toContainText("提醒时间到了·tenon");
    await expect(due.getByText("调整侧栏间距")).toHaveCSS("font-weight", "600");
    await due.click();
    await expect(due).toContainText("提醒时间到了·tenon");
    await task(section(page, "置顶"), "整理现有上下文").click();
    await expect(due).toHaveCount(0);
  });
});

test("模拟 daemon · 运行中：超过 5 条时收起其余，正打开的始终可见", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const titles = ["调整侧栏间距", "登录改成验证码方式", "总结这个项目", "运行测试", "核对开发流程", "整理现有上下文", "更新 README 标题和测试命令", "请同事核对测试和构建命令"];
    // 时间停住，回复就一直在跑。
    await page.clock.pauseAt(new Date(2026, 7, 5, 16, 0));
    for (const title of titles) {
      await task(section(page, "待查看"), title).click();
      await send(page, "继续");
    }
    const running = section(page, "运行中");
    await expect(running.getByRole("heading")).toHaveText("运行中8");
    await expect(running.locator("[data-session-id]:visible")).toHaveCount(5);
    await running.getByRole("button", { name: "再显示 3 个" }).click();
    await expect(running.locator("[data-session-id]:visible")).toHaveCount(8);
    // 最后一行收起时本来会藏起来。
    const last = (await running.locator("[data-session-id]").last().getAttribute("data-session-id"))!;
    const opened = running.locator(`[data-session-id="${last}"]`);
    await opened.click();
    await running.getByRole("button", { name: "收起", exact: true }).click();
    await expect(running.locator("[data-session-id]:visible")).toHaveCount(6);
    await expect(opened).toBeVisible();

    // 只留 MacBook，让正在回复的 Domo 出现在首页“接着做”里。
    await page.clock.resume();
    await toggleComputers(page, "本机");
    await section(page, "Domo").getByText("Domo：移动端").click();
    await page.clock.pauseAt(new Date(2026, 7, 5, 16, 1));
    await send(page, "继续");
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    const domo = page.getByRole("region", { name: "接着做" }).getByRole("button", { name: /^Domo：移动端/ });
    await expect(domo.getByRole("img", { name: "运行中", exact: true })).toBeVisible();
    await expect(domo.getByText("Domo：移动端")).toHaveCSS("font-weight", "600");
  });
});

test("模拟 daemon · 更早：悬停可以归档，收起时留下正打开的，切回按项目时收起；最近范围改了立即生效，跨零点自动更新", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start, new Date(2026, 7, 5, 23, 50));
    const earlier = section(page, "更早");
    const old = "整理现有上下文";
    await read(page, old, "运行测试", "调整侧栏间距", "总结这个项目");
    const head = foot(page, "更早");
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

test("模拟 daemon · 状态视图：离线电脑的对话仍列出并置灰", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await showActivity(page, false);
    await mockOnline(page, "MacBook", false);
    await showActivity(page);
    const row = task(section(page, "待查看"), "检查移动端构建");
    await expect(row.locator("xpath=ancestor::*[@data-row]")).toHaveCSS("opacity", "0.5");
  });
});

test("模拟 daemon · 状态视图的深色、浅色和最窄宽度都不溢出，看得到标题开头", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await choose(page, task(section(page, "待查看"), "整理发布检查表（交接）"), "全局", "置顶");
    await choose(page, task(section(page, "待查看"), "检查 codex CLI 更新"), /^明天早上/, "稍后提醒");
    await read(page, "补导出功能的测试（Grok 用量）", "补导出功能的测试（agy 用量）", "补导出功能的测试（Pi 用量）", "补导出功能的测试（Codex 用量）",
      "补导出功能的测试（Claude 用量）", "整理现有上下文", "核对开发流程", "运行测试", "更新 README 标题和测试命令", "调整超时（在另一台电脑上批准）",
      "交接：本机 → MacBook → 本机", "请同事核对测试和构建命令", "整理依赖版本（长任务）");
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
        // 各分区的行尾对齐。
        const right = async (row: ReturnType<typeof nav>) => { const box = (await row.boundingBox())!; return Math.round(box.x + box.width); };
        expect(await right(task(section(page, "今天"), "补导出功能的测试（Pi 用量）").locator("time")))
          .toBe(await right(task(section(page, "待查看"), "调整侧栏间距").locator("time")));
      }
      await shot(page, `activity-${appearance}`);
    }
    await theme("dark");
    await foot(page, "更早").click();
    await page.mouse.move(800, 600);
    await page.waitForTimeout(250);
    await shot(page, "activity-earlier");

    const grip = (await page.getByRole("separator", { name: "侧栏宽度" }).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(200, 400, { steps: 5 });
    await page.mouse.up();
    await page.mouse.move(800, 600);
    await expect.poll(async () => Math.round((await page.getByRole("main").boundingBox())!.x)).toBe(308);
    expect(await nav(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    const titles = await nav(page).locator("[data-session-id] .min-w-12:visible").evaluateAll((items) => items.map((item) => item.clientWidth));
    expect(Math.min(...titles)).toBeGreaterThanOrEqual(48);
    await shot(page, "activity-narrow");
  });
});
