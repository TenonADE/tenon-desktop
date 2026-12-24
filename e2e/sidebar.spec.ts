import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { pickSub, sessions, shot, showAll, startDaemon, stop, tenon, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const computer = (page: Page, name: string) => nav(page).getByRole("group", { name, exact: true });
const folder = (page: Page, name: string) => nav(page).locator("section").filter({ has: page.getByRole("button", { name: `项目 ${name}`, exact: true }) }).last();
const section = (page: Page, name: string) => nav(page).getByRole("region", { name, exact: true });
/** 一行对话，按标题开头找。 */
const task = (scope: ReturnType<typeof nav>, title: string) => scope.locator("[data-session-id]").filter({ hasText: title });
const top = async (page: Page, title: string) => (await task(nav(page), title).boundingBox())!.y;

/** 等各个会话的内容都到齐，行不再上下移动。 */
const ready = (page: Page) => expect(nav(page).getByRole("button", { name: "再显示 18 个" })).toBeVisible();

async function open(start: () => Promise<Page>) {
  const page = await start();
  await ready(page);
  return page;
}

/** 展开动画里位置还在变，停下来再点。 */
const settled = async (menu: ReturnType<typeof nav>) => {
  await expect(menu).toHaveCSS("opacity", "1");
  await expect(menu).toHaveCSS("scale", "none");
};

/** 右键打开菜单，再点开其中的子菜单。 */
async function submenu(page: Page, target: ReturnType<typeof nav>, label: string) {
  await target.click({ button: "right" });
  await settled(page.getByRole("menu"));
  await page.getByRole("menuitem", { name: label, exact: true }).click();
  const menu = page.getByRole("menu").nth(1);
  await settled(menu);
  return menu;
}

/** 截下打开着的菜单，再关掉。 */
async function shotMenu(page: Page, file: string) {
  await shot(page, file);
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 300 });
  }).toPass();
}

/** 右键打开菜单，依次点开子菜单，最后点一项。 */
async function choose(page: Page, target: ReturnType<typeof nav>, item: string | RegExp, parent?: string) {
  if (parent) await pickSub(page, (await submenu(page, target, parent)).getByText(item, { exact: true }));
  else {
    await target.click({ button: "right" });
    await settled(page.getByRole("menu"));
    await page.getByRole("menu").getByText(item, { exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
  }
  // 离开这一行，行尾不再是悬停时的按钮。
  await page.mouse.move(800, 600);
}

async function fillName(page: Page, title: string, value: string) {
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await dialog.getByRole("textbox").fill(value);
  await dialog.getByRole("textbox").press("Enter");
  await expect(dialog).toHaveCount(0);
}

test("模拟 daemon · 三种置顶：选一种就换掉另一种，各在自己的位置，再点一次取消", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const website = folder(page, "website");
    const title = "整理 README";
    const row = () => task(nav(page), title);

    const pins = await submenu(page, row(), "置顶");
    await expect(pins.getByRole("menuitemcheckbox")).toHaveText(["全局", "在 本机", "在 website"]);
    await shotMenu(page, "sidebar-menu-pin");
    await choose(page, row(), "全局", "置顶");

    // 全局置顶在电脑上面，行尾写项目名。
    await expect(website.locator("[data-session-id]").filter({ hasText: title })).toHaveCount(0);
    await expect(computer(page, "本机").locator("[data-session-id]").filter({ hasText: title })).toHaveCount(0);
    await expect(row()).toHaveCount(1);
    await expect(row()).toContainText("website");
    expect(await top(page, title)).toBeLessThan((await computer(page, "本机").boundingBox())!.y);

    // 机器置顶在第一个项目上面。
    await choose(page, row(), "在 本机", "置顶");
    await expect(task(computer(page, "本机"), title)).toHaveCount(1);
    expect(await top(page, title)).toBeLessThan((await folder(page, "tenon").boundingBox())!.y);

    // 项目置顶是项目里的第一行。
    await choose(page, row(), "在 website", "置顶");
    await expect(website.locator("[data-session-id]").first()).toContainText(title);

    await choose(page, row(), "在 website", "置顶");
    for (const item of await (await submenu(page, row(), "置顶")).getByRole("menuitemcheckbox").all()) await expect(item).toHaveAttribute("aria-checked", "false");
  });
});

test("模拟 daemon · 稍后提醒：进底部固定区，可以取消和自选时间，到时间回原位置并标未读，看过切走后清除", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await page.clock.install({ time: new Date(2026, 7, 5, 15, 30) });
    await page.reload();
    await ready(page);
    const later = section(page, "稍后提醒");
    const website = folder(page, "website");
    const title = "整理 README";
    await expect(later).toHaveCount(0);

    const times = await submenu(page, task(website, title), "稍后提醒");
    await expect(times.getByRole("menuitem")).toHaveText(["1 小时后16:30", "今晚20:00", "明天早上明天 09:00", "下周一早上周一 09:00", "自选时间…"]);
    await shotMenu(page, "sidebar-menu-snooze");
    await choose(page, task(website, title), /^今晚/, "稍后提醒");
    await expect(task(website, title)).toHaveCount(0);

    // 标题在底部，点开后列表在标题下面，标题往上移。
    const head = later.getByRole("button", { name: "稍后提醒", exact: true });
    await expect(head).toHaveAttribute("aria-expanded", "false");
    const before = (await head.boundingBox())!.y;
    await head.click();
    await expect(task(later, title)).toContainText("20:00");
    await expect.poll(async () => (await head.boundingBox())!.y).toBeLessThan(before);
    await choose(page, task(website, "运行测试"), /^1 小时后/, "稍后提醒");
    await expect(later.locator("[data-session-id]")).toHaveText([/^运行测试/, /^整理 README/]);
    await shot(page, "sidebar-foot-later");

    await choose(page, task(later, "运行测试"), "取消提醒");
    await expect(task(website, "运行测试")).toBeVisible();

    // 自选时间改到四点。
    await choose(page, task(later, title), "取消提醒");
    await expect(later).toHaveCount(0);
    await choose(page, task(website, title), "自选时间…", "稍后提醒");
    const dialog = page.getByRole("dialog", { name: "什么时候提醒", exact: true });
    await dialog.getByLabel("什么时候提醒", { exact: true }).fill("2026-08-05T16:00");
    await dialog.getByRole("button", { name: "保存" }).click();
    await expect(task(later, title)).toContainText("16:00");

    await page.clock.fastForward("31:00");
    await expect(later).toHaveCount(0);
    await expect(task(website, title).getByRole("img", { name: "有未读回复" })).toBeVisible();

    await task(website, title).click();
    await expect(page.locator("header")).toContainText(title);
    await task(website, "运行测试").click();
    await expect(task(website, title).getByRole("img", { name: "有未读回复" })).toHaveCount(0);
  });
});

test("模拟 daemon · 等你处理的对话设了提醒也留在原位置", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const website = folder(page, "website");
    await choose(page, task(website, "完成身份确认"), "自选时间…", "稍后提醒");
    await page.getByRole("dialog", { name: "什么时候提醒", exact: true }).getByRole("button", { name: "保存" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(section(page, "稍后提醒")).toHaveCount(0);
    await expect(task(website, "完成身份确认").getByRole("img", { name: "等待你" })).toBeVisible();
  });
});

test("模拟 daemon · 对话分组：新建、加入、改名、整组操作、从标题新建对话和解散；总管派出的没有入口", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const website = folder(page, "website");
    await choose(page, task(website, "整理 README"), "新建分组…", "对话分组");
    await fillName(page, "新建分组", "文档");
    // 只有一个成员时不列标题，行尾写分组名。
    await expect(task(website, "整理 README")).toContainText("文档");
    await expect(website.getByRole("heading", { level: 4 })).toHaveCount(0);

    await submenu(page, task(website, "整理现有上下文"), "对话分组");
    await shotMenu(page, "sidebar-menu-group");
    await choose(page, task(website, "整理现有上下文"), "文档", "对话分组");
    const group = section(page, "文档");
    await expect(group.locator("[data-session-id]")).toHaveCount(2);
    await expect(group.getByRole("heading", { level: 4 })).toHaveText("文档2");

    const head = group.getByRole("button", { name: "文档", exact: true });
    await choose(page, head, "改名");
    await fillName(page, "分组改名", "资料");
    const renamed = section(page, "资料");
    await expect(renamed.locator("[data-session-id]")).toHaveCount(2);
    const title = renamed.getByRole("button", { name: "资料", exact: true });
    await title.click({ button: "right" });
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await shotMenu(page, "sidebar-menu-group-title");

    await choose(page, title, "在分组里新建对话");
    await expect(page.getByRole("main")).toContainText("建好后加入“资料”分组");
    await page.getByRole("textbox", { name: "消息" }).fill("补一份目录");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(renamed.locator("[data-session-id]")).toHaveCount(3);

    // 收起后，正打开的对话仍留一行，行尾是里面最要紧的状态。
    await title.click();
    await expect(task(website, "补一份目录")).toHaveCount(1);
    await expect(task(website, "补一份目录")).toBeVisible();
    await expect(task(website, "整理 README")).toBeHidden();
    await title.click();

    await choose(page, title, "全部全局置顶");
    await expect(section(page, "资料")).toHaveCount(0);
    for (const item of ["整理 README", "整理现有上下文"]) await expect(task(nav(page), item)).toContainText("website");
    await choose(page, task(nav(page), "整理 README"), "全局", "置顶");
    await choose(page, task(nav(page), "整理现有上下文"), "全局", "置顶");
    await expect(section(page, "资料").locator("[data-session-id]")).toHaveCount(2);
    await choose(page, section(page, "资料").getByRole("button", { name: "资料", exact: true }), "解散分组");
    await expect(section(page, "资料")).toHaveCount(0);
    await expect(task(website, "整理 README")).not.toContainText("资料");

    // 总管派出的归在实际项目里，标出由谁派出，没有分组入口。
    const sent = task(folder(page, "tenon"), "受托：运行迁移（上级判断中）");
    await expect(sent.getByRole("img", { name: "由 Super agent 协调（唤醒） 派出" })).toBeVisible();
    await sent.click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["改名", "置顶", "稍后提醒", "归档"]);
    await page.keyboard.press("Escape");
    // 总管只能改名和归档。
    await task(section(page, "总管"), "总管：跟进导出功能").click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["改名", "归档"]);
  });
});

test("模拟 daemon · 项目分组：新建、加入、改名、折叠和解散", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const project = (label: string) => nav(page).getByRole("button", { name: `项目 ${label}`, exact: true });
    await choose(page, project("website"), "新建分组…", "项目分组");
    await fillName(page, "新建分组", "产品");
    const group = section(page, "产品");
    await expect(group.getByRole("heading", { level: 3 })).toHaveText(["产品1", "website"]);
    await submenu(page, project("tenon"), "项目分组");
    await shotMenu(page, "sidebar-menu-project");
    await choose(page, project("tenon"), "产品", "项目分组");
    await expect(group.getByRole("heading", { level: 3 })).toHaveText(["产品2", "tenon", "website"]);

    const head = group.getByRole("button", { name: "产品", exact: true });
    await head.click();
    await page.mouse.move(800, 600);
    await expect(project("website")).toBeHidden();
    await expect(head.getByRole("img", { name: "等待你" })).toBeVisible();
    await head.click();
    await choose(page, head, "改名");
    await fillName(page, "分组改名", "主线");
    await choose(page, section(page, "主线").getByRole("button", { name: "主线", exact: true }), "解散分组");
    await expect(section(page, "主线")).toHaveCount(0);
    await expect(project("website")).toBeVisible();
  });
});

test("模拟 daemon · 旧版电脑只有全局置顶，没有其他整理入口", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const macbook = computer(page, "MacBook");
    const title = "检查移动端构建";
    await task(macbook, title).click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["改名", "置顶", "归档"]);
    await page.getByRole("menuitem", { name: "置顶", exact: true }).click();
    await expect(task(macbook, title)).toHaveCount(0);
    await choose(page, task(nav(page), title), "取消置顶");
    await expect(task(macbook, title)).toBeVisible();
    await macbook.getByRole("button", { name: "项目 mobile", exact: true }).click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["改名和图标", "移除项目"]);
  });
});

test("模拟 daemon · 层级对齐：每层缩进一致，行尾落在同一条线，折叠时留下打开的对话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await showAll(page);
    const side = (await nav(page).boundingBox())!.x;
    /** 行里图标左缘到侧栏内容左缘的距离。 */
    const icon = async (scope: ReturnType<typeof nav>) => Math.round((await scope.locator("svg").first().boundingBox())!.x - side - 8);
    const local = computer(page, "本机");
    const project = local.getByRole("button", { name: "项目 tenon", exact: true });
    expect(await icon(project)).toBe(8);
    expect(await icon(task(local, "并行跑基准"))).toBe(30);
    expect(await icon(task(local, "受托：跑基准"))).toBe(52);
    const heights = await Promise.all([local.getByRole("button", { name: "本机", exact: true }), project, task(local, "并行跑基准")].map(async (item) => (await item.boundingBox())!.height));
    expect(heights).toEqual([34, 30, 30]);

    // 折叠项目和电脑后，打开的对话始终有一行，而且只有一行。
    await task(local, "受托：跑基准").click();
    await project.click();
    await page.mouse.move(800, 600);
    await expect(project.getByRole("img", { name: "等待你" })).toBeVisible();
    await expect(task(local, "并行跑基准")).toBeHidden();
    await expect(task(local, "受托：跑基准")).toHaveCount(1);
    await expect(task(local, "受托：跑基准")).toBeVisible();
    await local.getByRole("button", { name: "本机", exact: true }).click();
    await expect(project).toBeHidden();
    await expect(task(local, "受托：跑基准")).toHaveCount(1);
    await expect(task(local, "受托：跑基准")).toBeVisible();
    await shot(page, "sidebar-folded");
  });
});

test("模拟 daemon · 各种置顶、分组和子对话放在一起：深色、浅色和最窄宽度都不溢出，看得到标题开头", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const website = folder(page, "website");
    const project = (label: string) => nav(page).getByRole("button", { name: `项目 ${label}`, exact: true });
    await choose(page, task(website, "整理 README"), "全局", "置顶");
    await choose(page, task(website, "运行测试"), "在 本机", "置顶");
    await choose(page, task(nav(page), "调整侧栏间距"), "在 tenon", "置顶");
    await choose(page, task(website, "整理现有上下文"), "新建分组…", "对话分组");
    await fillName(page, "新建分组", "官网第二期内容整理");
    await choose(page, task(website, "读取测试配置（进程退出）"), "官网第二期内容整理", "对话分组");
    await choose(page, task(nav(page), "检查 codex CLI 更新"), /^明天早上/, "稍后提醒");
    await choose(page, project("website"), "新建分组…", "项目分组");
    await fillName(page, "新建分组", "对外网站");
    await task(nav(page), "整理现有上下文").click();
    await page.mouse.move(800, 600);

    const theme = async (appearance: "dark" | "light") => {
      await page.evaluate((value) => window.tenon!.setTheme({ appearance: value }), appearance);
      await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(appearance === "dark");
      await page.waitForTimeout(250);
    };
    await page.setViewportSize({ width: 1280, height: 1300 });
    for (const appearance of ["dark", "light"] as const) {
      await theme(appearance);
      await shot(page, `sidebar-folder-${appearance}`);
    }

    const grip = (await page.getByRole("separator", { name: "侧栏宽度" }).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(200, 400, { steps: 5 });
    await page.mouse.up();
    await page.mouse.move(800, 600);
    await expect.poll(async () => Math.round((await page.getByRole("main").boundingBox())!.x)).toBe(289);
    expect(await nav(page).evaluate((element) => [...element.querySelectorAll("*")].filter((item) => item.scrollWidth > item.clientWidth && getComputedStyle(item).overflowX === "auto").length)).toBe(0);
    const right = (await nav(page).boundingBox())!.x + (await nav(page).boundingBox())!.width;
    for (const item of await nav(page).locator("[data-session-id]:visible").all()) {
      const box = (await item.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(right);
      expect((await item.locator(".truncate").first().boundingBox())!.width).toBeGreaterThanOrEqual(48);
    }
    for (const appearance of ["light", "dark"] as const) {
      await theme(appearance);
      await shot(page, `sidebar-narrow-${appearance}`);
    }
  });
});

test("真实 daemon · 置顶、分组和稍后提醒写进 daemon，重启桌面端后还在", async () => {
  await withDesktop("sidebar", async (start, home) => {
    const path = join(home, "sample");
    mkdirSync(path);
    const { id: projectId } = tenon(home, "project", "add", path);
    const daemon = await startDaemon(home);
    try {
      const { runtimes } = tenon(home, "runtime", "list");
      for (const title of ["发布清单", "更新日志", "清理依赖"]) tenon(home, "session", "create", "--project", projectId, "--runtime", runtimes[0].id, "--title", title);
      let page = await start();
      const sample = () => folder(page, "sample");
      await expect(sample().locator("[data-session-id]")).toHaveCount(3);
      await choose(page, task(sample(), "发布清单"), "在 sample", "置顶");
      await choose(page, task(sample(), "更新日志"), "新建分组…", "对话分组");
      await fillName(page, "新建分组", "1.0 发布");
      await expect(task(sample(), "更新日志")).toContainText("1.0 发布");
      await choose(page, task(sample(), "清理依赖"), /^明天早上/, "稍后提醒");
      await choose(page, nav(page).getByRole("button", { name: "项目 sample", exact: true }), "新建分组…", "项目分组");
      await fillName(page, "新建分组", "工作");
      await expect(section(page, "工作").getByRole("button", { name: "项目 sample", exact: true })).toBeVisible();

      const stored = Object.fromEntries(sessions(home).map((session) => [session.title, session]));
      expect(stored["发布清单"]).toMatchObject({ pin: { scope: "project" } });
      expect(stored["更新日志"]).toMatchObject({ group: { name: "1.0 发布" } });
      expect(stored["清理依赖"]!.snoozedUntil).toBeGreaterThan(Date.now());

      page = await start();
      await expect(section(page, "工作")).toBeVisible();
      await expect(sample().locator("[data-session-id]")).toHaveText([/^发布清单/, /^更新日志1.0 发布/]);
      await section(page, "稍后提醒").getByRole("button", { name: "稍后提醒", exact: true }).click();
      await choose(page, task(section(page, "稍后提醒"), "清理依赖"), "取消提醒");
      await expect(task(sample(), "清理依赖")).toBeVisible();
      await choose(page, section(page, "工作").getByRole("button", { name: "工作", exact: true }), "解散分组");
      await expect(section(page, "工作")).toHaveCount(0);
      expect(sessions(home).every((session) => session.snoozedUntil === undefined)).toBe(true);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
