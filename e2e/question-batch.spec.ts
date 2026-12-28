import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collaboration, newAgent, sessions, shot, stop, tenon, withDesktop } from "./desktop";

const AGENT = "Domo：官网改版";
const nav = (page: Page) => page.getByRole("navigation").first();
const main = (page: Page) => page.getByRole("main");
const input = (page: Page) => page.getByRole("textbox", { name: "消息" });
const card = (page: Page) => main(page).getByRole("region", { name: /个问题等你回答$/ });
const question = (page: Page, name: string) => card(page).getByRole("group", { name });
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
/** 回答后收成的一行，name 是没展开时看到的字。 */
const answered = (page: Page, name: string) => main(page).getByRole("button", { name, exact: true });
const hint = (page: Page) => main(page).getByRole("button", { name: /个问题等你回答$/ });

async function say(page: Page, text: string) {
  await input(page).fill(text);
  await input(page).press("Enter");
}

/** 在总管下开一个话题，等它提出第一批问题。 */
async function ask(start: () => Promise<Page>) {
  const page = await start();
  await page.setViewportSize({ width: 1280, height: 860 });
  await nav(page).locator("[data-session-id]").filter({ hasText: AGENT }).first().click();
  await page.locator("header").getByRole("button", { name: "开话题" }).click();
  await expect(input(page)).toBeFocused();
  await say(page, "客户列表要能导出，先聊聊怎么做。");
  await expect(card(page)).toBeInViewport();
  await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
  return page;
}

test("提问卡 · 逐题选、再点取消、自己输入，只答一部分也能发，接着回答下一批", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ask(start);
    await expect(input(page)).toHaveAttribute("placeholder", "不想逐题回答，可以直接在这里说");
    await expect(card(page).getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(button(page, "发送")).toBeDisabled();
    await expect(question(page, "1. 首版支持哪种格式？").getByRole("radio").first()).toHaveAccessibleName(/^CSV\s*推荐\s*Excel/);
    const format = question(page, "1. 首版支持哪种格式？");
    await expect(format).toBeInViewport({ ratio: 1 });
    await shot(page, "question-batch-waiting");
    // 宽窗口下也分两行显示选项和取舍，说明与选项名左对齐。
    const title = (await format.getByText("CSV", { exact: true }).boundingBox())!;
    const detail = (await format.getByText("Excel 能直接打开").boundingBox())!;
    expect(detail.y).toBeGreaterThanOrEqual(title.y + title.height);
    expect(Math.abs(detail.x - title.x)).toBeLessThan(1);
    // 圆圈和选项名的第一行对齐。
    const offsets = await card(page).locator("label").evaluateAll((all) => all.map((el) => {
      const [dot, name] = [el.children[0]!.getBoundingClientRect(), el.children[1]!.getClientRects()[0]!];
      return Math.abs(dot.top + dot.height / 2 - (name.top + parseFloat(getComputedStyle(el).lineHeight) / 2));
    }));
    expect(Math.max(...offsets)).toBeLessThan(1.5);

    const csv = format.getByRole("radio", { name: /^CSV/ });
    await format.getByText("Excel 能直接打开").click();
    await expect(csv).toBeChecked();
    await format.getByText("CSV").click();
    await expect(csv).not.toBeChecked();
    await expect(button(page, "发送")).toBeDisabled();
    // 键盘：空格选中，再按取消，方向键换选项。
    await csv.press("Space");
    await expect(csv).toBeChecked();
    await csv.press("Space");
    await expect(csv).not.toBeChecked();
    await csv.press("Space");
    await csv.press("ArrowDown");
    await expect(format.getByRole("radio", { name: /^JSON/ })).toBeChecked();
    await page.keyboard.press("ArrowUp");
    await expect(csv).toBeChecked();
    // 只用 Tab 经过输入框不会改掉已选的。
    await page.keyboard.press("Tab");
    await expect(format.getByRole("textbox")).toBeFocused();
    await expect(csv).toBeChecked();

    const who = question(page, "3. 谁可以导出？");
    await who.getByRole("textbox").click();
    await expect(who.getByRole("radio", { name: "自己输入" })).toBeChecked();
    await expect(button(page, "发送 1 个回答")).toBeEnabled();
    await expect(card(page).getByText("还有 2 题没答，可以跳过")).toBeVisible();
    await page.keyboard.type("管理员，加上财务两个人");
    await expect(button(page, "发送 2 个回答")).toBeEnabled();
    await expect(button(page, "其余按推荐")).toBeVisible();
    await shot(page, "question-batch-partial");

    // 切走再回来，选的和写的都还在。
    await nav(page).locator("[data-session-id]").filter({ hasText: AGENT }).first().click();
    await expect(card(page)).toHaveCount(0);
    await nav(page).getByRole("button", { name: /件需要你$/ }).click();
    await nav(page).locator("[data-session-id]").filter({ hasText: "客户列表要能导出" }).first().click();
    await expect(csv).toBeChecked();
    await expect(who.getByRole("textbox")).toHaveValue("管理员，加上财务两个人");

    await button(page, "发送 2 个回答").click();
    await answered(page, "回答了 2 题，跳过 1 题：CSV；管理员，加上财务两个人").click();
    await expect(main(page).getByRole("term").first()).toHaveText("首版支持哪种格式？");
    await expect(main(page).getByRole("definition")).toHaveText(["CSV", "跳过", "管理员，加上财务两个人"]);
    await expect(main(page).getByText(/^Q: /)).toHaveCount(0);
    await expect(card(page)).toHaveAccessibleName("2 个问题等你回答");
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await shot(page, "question-batch-next");
    await page.evaluate(() => window.tenon!.setTheme({ appearance: "dark" }));
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(true);
    await shot(page, "question-batch-next-dark");

    await button(page, "全部按推荐").click();
    await answered(page, "已回答：7 天；遮住").click();
    await expect(main(page).getByRole("definition")).toHaveText(["CSV", "跳过", "管理员，加上财务两个人", "7 天", "遮住"]);
    await expect(main(page).getByText("都定了，我整理一下就交给主对话。")).toBeVisible();
    await expect(input(page)).toHaveAttribute("placeholder", /聊清楚/);
  });
});

test("提问卡 · 其余按推荐保留已选的并直接发出，另写的话一起带上", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ask(start);
    await question(page, "2. 数据很多时怎么导出？").getByText("当场下载").click();
    await input(page).fill("先做最简单的版本。");
    await button(page, "其余按推荐").click();
    await answered(page, "已回答：CSV；当场下载；只限管理员").click();
    await expect(main(page).getByRole("definition")).toHaveText(["CSV", "当场下载", "只限管理员"]);
    await expect(main(page).getByText("先做最简单的版本。", { exact: true })).toBeVisible();
    await expect(input(page)).toHaveValue("");
    await expect(main(page).getByText(/^Q: /)).toHaveCount(0);

    // 从输入框发送也带上已选的。
    await question(page, "1. 导出的文件保留多久？").getByText("30 天").click();
    await say(page, "月底要对账。");
    await expect(answered(page, "回答了 1 题，跳过 1 题：30 天")).toBeVisible();
    await expect(main(page).getByText("月底要对账。", { exact: true })).toBeVisible();
  });
});

test("提问卡 · 计入需要你，滚出画面时有提示，直接说话就跳过", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.setViewportSize({ width: 1280, height: 700 });
    // 这个话题已有几轮，卡片能完全滚出画面。
    await nav(page).getByRole("button", { name: `“${AGENT}”的话题` }).click();
    await nav(page).locator("[data-session-id]").filter({ hasText: "发版流程" }).click();
    await say(page, "发版前还有几件事，先聊聊。");
    await expect(card(page)).toBeInViewport();
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await expect(nav(page).getByRole("button", { name: "10 件需要你" })).toBeVisible();
    await expect(hint(page)).toHaveCount(0);
    // 收起话题后，总管行上看得到有事等你。
    await nav(page).getByRole("button", { name: `“${AGENT}”的话题` }).click();
    await main(page).hover();
    await expect(nav(page).locator("[data-session-id]").filter({ hasText: AGENT }).first().getByRole("img", { name: "话题：等待你" })).toBeVisible();
    const feed = main(page).locator(".tn-feed");
    await feed.hover();
    await page.mouse.wheel(0, -2_000);
    await expect(hint(page)).toBeVisible();
    await expect(card(page)).not.toBeInViewport();
    await shot(page, "question-batch-away");
    // 长卡可能高于视口，两个入口都要能直接读完第一题。
    await hint(page).click();
    await expect(hint(page)).toHaveCount(0);
    await expect(question(page, "1. 首版支持哪种格式？")).toBeInViewport({ ratio: 1 });
    await expect(feed).not.toHaveAttribute("data-jump", /.*/);

    // 从“需要你”点进来定位到卡片。
    await feed.hover();
    await page.mouse.wheel(0, -2_000);
    await expect(hint(page)).toBeVisible();
    await nav(page).locator("[data-session-id]").filter({ hasText: AGENT }).first().click();
    await expect(card(page)).toHaveCount(0);
    await nav(page).getByRole("button", { name: "10 件需要你" }).click();
    await nav(page).getByRole("region", { name: "需要你" }).locator("[data-session-id]").filter({ hasText: "发版流程" }).click();
    await expect(question(page, "1. 首版支持哪种格式？")).toBeInViewport({ ratio: 1 });
    await expect(hint(page)).toHaveCount(0);

    await page.setViewportSize({ width: 1280, height: 860 });
    await say(page, "先别管格式。财务每月只要当月有变动的那些，最多几百行。");
    await expect(main(page).getByText("跳过了 3 个问题")).toBeVisible();
    await expect(main(page).getByRole("listitem").filter({ hasText: "谁可以导出？" })).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await expect(nav(page).getByRole("button", { name: "9 件需要你" })).toBeVisible();
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await shot(page, "question-batch-skipped");
  });
});

test("提问卡 · 窄窗口：取舍换行，记录单列", async () => {
  await withDesktop("mock", async (start) => {
    const page = await ask(start);
    await page.setViewportSize({ width: 640, height: 900 });
    const format = question(page, "1. 首版支持哪种格式？");
    await format.getByText("CSV").click();
    const [name, detail] = await Promise.all([format.getByText("CSV"), format.getByText("Excel 能直接打开")].map((at) => at.boundingBox()));
    expect(detail!.y).toBeGreaterThan(name!.y + 10);
    const lane = (await card(page).boundingBox())!;
    for (const at of await card(page).getByRole("button").all()) {
      const box = (await at.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(lane.x + lane.width);
    }
    await shot(page, "question-batch-narrow");
    await button(page, "发送 1 个回答").click();
    await answered(page, "回答了 1 题，跳过 2 题：CSV").click();
    await expect(card(page)).toBeInViewport();
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await shot(page, "question-batch-narrow-record");
  });
});

test("提问卡 · 英文", async () => {
  await withDesktop("mock", async (start, home) => {
    await start();
    writeFileSync(join(home, "profile", "settings.json"), JSON.stringify({ language: "en", theme: { appearance: "light" } }));
    const page = await start();
    await page.setViewportSize({ width: 1280, height: 860 });
    await nav(page).locator("[data-session-id]").filter({ hasText: AGENT }).first().click();
    await page.locator("header").getByRole("button", { name: "New topic" }).click();
    const box = page.getByRole("textbox", { name: "Message" });
    await expect(box).toBeFocused();
    await box.fill("客户列表要能导出，先聊聊怎么做。");
    await box.press("Enter");
    const region = main(page).getByRole("region", { name: "3 questions for you" });
    await region.getByText("CSV").click();
    await expect(region.getByRole("button", { name: "Use recommended for the rest" })).toBeVisible();
    await expect(region.getByRole("button", { name: "Send 1 answer" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
    await shot(page, "question-batch-en");
  });
});

test("真实 daemon · 开启后普通对话和 Domo 主对话用同一种提问卡，关闭保留已发卡", async () => {
  await collaboration(async (page, home) => {
    const toggle = async (enabled: boolean) => {
      await page.getByRole("button", { name: "设置", exact: true }).click();
      if (!enabled) await expect(page.getByRole("button", { name: "对话", exact: true })).toHaveAccessibleDescription("1 件需要你");
      await page.getByRole("button", { name: "Agent", exact: true }).click();
      const cards = page.getByRole("checkbox", { name: "使用统一提问卡" });
      await expect(cards).toBeEnabled();
      await expect(cards).toBeChecked({ checked: !enabled });
      await cards.click();
      await expect(cards).toBeChecked({ checked: enabled });
      if (enabled) await shot(page, "question-cards-setting");
      await page.keyboard.press("Escape");
    };
    const needs = nav(page).getByRole("button", { name: /件需要你$/ });
    await input(page).fill("先打个招呼");
    await expect(main(page).getByRole("button", { name: "发送", exact: true })).toBeEnabled();
    await input(page).press("Enter");
    await expect(main(page).getByText("完成：先打个招呼")).toBeVisible();
    const id = sessions(home)[0]!.id;
    const total = () => tenon(home, "injections", id).totalEstimatedTokens;
    const before = total();
    await toggle(true);
    await say(page, "先问我几件事");
    await expect(card(page)).toBeVisible();
    await expect(needs).toHaveText("1 件需要你");
    expect(total()).toBe(before + 260);
    await page.locator("header").getByRole("button", { name: "对话设置" }).click();
    const dialog = page.getByRole("dialog", { name: "对话设置" });
    await expect(dialog.getByRole("listitem").filter({ hasText: "· ask_questions" })).toContainText("220");
    await expect(dialog.getByRole("listitem").filter({ hasText: "· questionCards" })).toContainText("40");
    await page.keyboard.press("Escape");
    await button(page, "全部按推荐").click();
    await expect(main(page).getByText(/^完成：收到 .*沿用现在的.*周末/)).toBeVisible();
    await expect(needs).toHaveCount(0);

    await newAgent(page, "发布", ["sample"], "启用 Domo");
    await say(page, "发布前问我几件事");
    await expect(card(page)).toBeVisible();
    // Domo 自己的待答项标在它那一行，图标栏计数，侧栏不重复列出。
    const waiting = nav(page).getByRole("region", { name: "Domo" }).getByRole("img", { name: "等待你" });
    await expect(waiting).toBeVisible();
    await expect(needs).toHaveCount(0);
    await toggle(false);
    await say(page, "稍后再说");
    await expect(main(page).getByText("跳过了 2 个问题", { exact: true })).toBeVisible();
    await expect(waiting).toHaveCount(0);
  });
});

test("真实 daemon · 提问卡：经 MCP 提问，回答和另写的话一起送到，重启后仍能按推荐回答", async () => {
  await withDesktop("question-batch", async (start, home) => {
    const project = join(home, "sample");
    mkdirSync(project);
    const { id: projectId } = tenon(home, "project", "add", project);
    const run = async () => {
      const child = fork(resolve("e2e/delegation-daemon.mjs"), ["--collaboration"], { env: { ...process.env, TENON_HOME: home } });
      await once(child, "message", { signal: AbortSignal.timeout(10_000) });
      return child;
    };
    let daemon = await run();
    try {
      tenon(home, "plugin", "enable", "super-agent");
      const lead = tenon(home, "runtime", "list").runtimes.find((runtime: { harness: string }) => runtime.harness === "lead").id;
      tenon(home, "session", "create", "--runtime", lead, "--title", "Domo 甲", "--plugin", "super-agent", "--managed-project", projectId);
      const page = await start();
      const row = (title: string) => nav(page).locator("[data-session-id]").filter({ hasText: title });
      const needs = nav(page).getByRole("button", { name: /件需要你$/ });
      await row("Domo 甲").click();
      await page.locator("header").getByRole("button", { name: "开话题" }).click();
      await expect(input(page)).toBeFocused();
      await say(page, "换域名，先问我几件事");
      await expect(card(page)).toHaveAccessibleName("2 个问题等你回答");
      await expect(main(page).getByText("完成：等你定", { exact: true })).toBeVisible();
      await expect(needs).toHaveText("1 件需要你");
      await expect(row("换域名，先问我几件事").getByRole("img", { name: "等待你" })).toBeVisible();

      // 选一题，在输入框另写一句，一起发出。
      await question(page, "1. 域名用哪个？").getByText("换新的").click();
      await say(page, "旧域名保留一年。");
      await answered(page, "回答了 1 题，跳过 1 题：换新的").click();
      await expect(main(page).getByRole("definition")).toHaveText(["换新的", "跳过"]);
      await expect(main(page).getByText("旧域名保留一年。", { exact: true })).toBeVisible();
      const received = "Q: 域名用哪个？\nA: 换新的\nQ: 什么时候切换？\nA: (no answer)\n\n旧域名保留一年。";
      await expect(main(page).getByText("完成：收到 " + JSON.stringify(received), { exact: true })).toBeVisible();
      await expect(main(page).getByText(/^Q: /)).toHaveCount(0);
      await expect(needs).toHaveCount(0);
      await shot(page, "question-batch-daemon");

      await say(page, "再问我几件事");
      await expect(card(page)).toBeVisible();
      await expect(main(page).getByText("完成：等你定", { exact: true })).toHaveCount(2);
      await stop(daemon, "SIGTERM");
      await expect(button(page, "全部按推荐")).toBeDisabled();
      daemon = await run();
      await expect(button(page, "全部按推荐")).toBeEnabled();
      await expect(needs).toHaveText("1 件需要你");
      await button(page, "全部按推荐").click();
      await answered(page, "已回答：沿用现在的；周末").click();
      await expect(main(page).getByRole("definition")).toHaveText(["换新的", "跳过", "沿用现在的", "周末"]);
      await expect(main(page).getByText("完成：收到 " + JSON.stringify("Q: 域名用哪个？\nA: 沿用现在的\nQ: 什么时候切换？\nA: 周末"), { exact: true })).toBeVisible();
      await expect(card(page)).toHaveCount(0);
      await expect(needs).toHaveCount(0);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
