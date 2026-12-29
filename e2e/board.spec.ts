import { mkdirSync } from "node:fs";
import { fork } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseOption, observe, send, shot, stop, tenon, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const side = (page: Page, name = "右侧边栏") => page.getByRole("complementary", { name });
const group = (page: Page, name: string) => side(page).getByRole("region", { name, exact: true });
const header = (page: Page) => page.locator("header");

const openTask = (page: Page, title: string) => nav(page).getByRole("button", { name: new RegExp("^" + title) }).first().click();

test("模拟 daemon · Domo 的右侧边栏：默认打开，三段各写什么，自动刷新，跨电脑跳转，关掉后记住", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openTask(page, "Domo：准备 1.0 发布");
    await expect(group(page, "等你决定").getByRole("listitem")).toHaveText([/检查从 0.9 升级.*先发内测版，还是直接发正式版？/]);
    await expect(side(page).getByRole("tab", { name: "任务面板 1" })).toBeVisible();
    await expect(side(page).getByRole("heading", { name: "Domo：准备 1.0 发布" })).toBeVisible();
    await expect(side(page)).toContainText("1 个等你");
    const decisionList = group(page, "等你决定").getByRole("list");
    await expect(decisionList.locator("..")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(side(page)).not.toContainText("真机安装测试");
    // 等你决定的已经列在上面，没有别的在做，这一段不显示。
    await expect(group(page, "进行中")).toHaveCount(0);
    // 要在总管对话里答复的，点开后直接能打字。
    await group(page, "等你决定").getByRole("button").click();
    await expect(page.getByRole("textbox", { name: "消息" })).toBeFocused();

    // 另有审批时，打开摘要里的决定仍是在输入框答复，回车不能批准。
    await send(page, "改配置里的超时");
    const dock = page.getByRole("group", { name: "等你确认" });
    await expect(dock).toContainText("修改超时");
    await group(page, "等你决定").getByRole("button").click();
    await page.waitForTimeout(350);
    await page.keyboard.press("Enter");
    await dock.getByRole("button", { name: /^拒绝/ }).click();
    await expect(page.getByText("已拒绝", { exact: true })).toBeVisible();

    // 普通对话里没有这个面板，边栏默认关着。
    await openTask(page, "查看测试配置");
    await expect(side(page)).toBeHidden();
    await expect(header(page).getByRole("button", { name: /任务面板/ })).toHaveCount(0);
    await header(page).getByRole("button", { name: "右侧边栏" }).click();
    await expect(side(page).getByRole("button", { name: "任务面板" })).toHaveCount(0);

    await openTask(page, "Domo 协调（唤醒）");
    await expect(side(page)).toContainText("2 个在做，1 个出错，1 个等你");
    await expect(group(page, "等你决定").getByRole("listitem")).toHaveText([/真机安装测试.*是否批准：运行 pnpm device:installmobile·MacBook/]);
    await expect(side(page)).not.toContainText("内测版");
    const tasks = group(page, "进行中").getByRole("listitem");
    await expect(tasks).toHaveCount(3);
    await expect(tasks.nth(0)).toContainText(/运行数据库迁移.*等 Domotenon·本机/);
    await expect(tasks.nth(1)).toContainText(/核对测试命令.*进行中 · README 已核对，正在跑测试。website·本机/);
    await expect(tasks.nth(2)).toContainText(/出错 · 额度用完了mobile·MacBook/);
    await expect(group(page, "已结束").getByRole("listitem")).toHaveText([/整理更新日志.*完成 · 按版本合并了 14 条。/, /检查旧版兼容.*已取消/]);
    await shot(page, "board-light");

    // 点开到另一台电脑上的任务，处理完回来，面板已经变了。
    await group(page, "等你决定").getByRole("button").first().click();
    await expect(header(page)).toContainText("受托：真机安装测试");
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await page.getByRole("button", { name: "后退" }).click();
    await expect(group(page, "等你决定")).toHaveCount(0);
    await expect(tasks.nth(0)).toContainText(/真机安装测试.*进行中/);

    // 关掉后记住，只影响这个 Domo。
    const button = header(page).getByRole("button", { name: "任务面板", exact: true });
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await button.click();
    await expect(side(page)).toBeHidden();
    const reopened = await start();
    await openTask(reopened, "Domo：核对安装包");
    const empty = side(reopened).getByText("还没有委派任务", { exact: true });
    await expect(empty).toBeVisible();
    await expect(empty.locator("..")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await openTask(reopened, "Domo 协调（唤醒）");
    await expect(side(reopened)).toBeHidden();
  });
});

test("模拟 daemon · 委派的任务等你处理时，Domo 对话里有卡片，在任一处处理后两处一起消失", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openTask(page, "Domo 协调（唤醒）");
    const card = page.getByRole("group", { name: "委派的任务等你处理" });
    await expect(card).toContainText("受托：真机安装测试");
    await expect(card).toContainText("等你批准");
    await expect(card).toContainText("在 MacBook 上的 mobile 里执行");
    const needs = nav(page).getByRole("region", { name: "需要你", exact: true });
    await needs.getByRole("button", { name: "9 件需要你" }).click();
    await expect(needs).toContainText("受托：真机安装测试");
    // 卡片没有快捷键，在输入框里回车不会批准。
    await page.getByRole("textbox", { name: "消息" }).press("Enter");
    await expect(card).toBeVisible();
    await shot(page, "board-dispatched-card");

    // 普通对话和别的 Domo 里没有它。
    await openTask(page, "Domo：准备 1.0 发布");
    await expect(card).toHaveCount(0);
    await openTask(page, "Domo 协调（唤醒）");
    await card.getByRole("button", { name: "本次允许" }).click();
    await expect(card).toHaveCount(0);
    await expect(needs).not.toContainText("受托：真机安装测试");
    await expect(group(page, "等你决定")).toHaveCount(0);
  });
});

test("模拟 daemon · 窄窗口：打开右侧边栏先收起侧栏，还放不下就占满并能返回对话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openTask(page, "Domo 协调（唤醒）");
    await expect(side(page)).toBeVisible();
    const box = page.getByRole("textbox", { name: "消息" });
    const button = header(page).getByRole("button", { name: /^任务面板/ });

    // 放不下三栏时，原来就开着的让给侧栏和对话。
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(side(page)).toBeHidden();
    await expect(nav(page)).toBeVisible();
    await button.click();
    await expect(side(page)).toBeVisible();
    await expect(nav(page)).toBeHidden();
    expect((await box.boundingBox())!.width).toBeGreaterThan(300);
    // 展开侧栏时换它让位。
    await page.keyboard.press("ControlOrMeta+b");
    await expect(nav(page)).toBeVisible();
    await expect(side(page)).toBeHidden();

    await page.setViewportSize({ width: 760, height: 800 });
    await button.click();
    await expect(nav(page)).toBeHidden();
    const back = side(page).getByRole("button", { name: "返回对话" });
    await expect(back).toBeVisible();
    expect((await side(page).boundingBox())!.width).toBeGreaterThan(660);
    await back.click();
    await expect(side(page)).toBeHidden();
    await expect(box).toBeVisible();
    // 变宽后并排。
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(side(page)).toBeVisible();
    await expect(nav(page)).toBeVisible();
  });
});

test("模拟 daemon · 委派卡片直接显示决定，展开看全文和遗留问题，深色、窄边栏和英文都放得下", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openTask(page, "Domo：准备 1.0 发布");
    const feed = page.getByRole("main");
    const upgrade = feed.locator("[data-reveal]", { hasText: "检查从 0.9 升级是否丢数据" });
    await expect(upgrade).toContainText("需要你决定");
    await expect(upgrade).toContainText("遗留问题 2");
    await expect(upgrade).not.toContainText("0.8 升级没有验证");
    await expect(upgrade).toContainText("先发内测版，还是直接发正式版？");
    await expect(upgrade.getByText("检查过程")).toHaveCount(0);
    await upgrade.getByRole("button", { name: "展开", exact: true }).click();
    await expect(upgrade.getByRole("heading", { name: "检查过程" })).toBeVisible();
    await expect(upgrade).toContainText("0.8 升级没有验证");
    const site = feed.locator("[data-reveal]", { hasText: "核对官网下载页" });
    await expect(site).not.toContainText("Agent 没有提交结论");
    await site.getByRole("button", { name: "展开", exact: true }).click();
    await expect(site).toContainText("Agent 没有提交结论");
    await shot(page, "board-summary");

    // 普通任务没有单独的结论，直接预览回复。
    await openTask(page, "跨机委派（卡片状态）");
    await expect(feed.getByText("README 的安装步骤与 package.json 一致。")).toBeVisible();

    await openTask(page, "Domo 协调（唤醒）");
    const grip = side(page).getByRole("separator", { name: "调整右侧边栏宽度" });
    await grip.focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(async () => Math.round((await side(page).boundingBox())!.width)).toBe(320);
    await shot(page, "board-narrow");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const panel = side(page, "Right sidebar");
    await expect(panel.getByRole("region", { name: "Needs your decision" })).toContainText("Approve: run pnpm device:install");
    await expect(panel).toContainText("With Domo");
    expect(await panel.getByRole("tabpanel").evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await shot(page, "board-dark-en");
    await openTask(page, "Domo：准备 1.0 发布");
    await expect(upgrade).toContainText("Needs your decision");
    await shot(page, "board-summary-dark-en");
  });
});

test("真实 daemon · Domo 派出的任务结束后，卡片和任务面板自动更新", async () => {
  await withDesktop("board", async (start, home, electron) => {
    const project = join(home, "sample");
    mkdirSync(project);
    const { id: projectId } = tenon(home, "project", "add", project);
    const daemon = fork(resolve("e2e/delegation-daemon.mjs"), ["--collaboration"], { env: { ...process.env, TENON_HOME: home } });
    try {
      await once(daemon, "message", { signal: AbortSignal.timeout(10_000) });
      tenon(home, "plugin", "enable", "super-agent");
      const lead = tenon(home, "runtime", "list").runtimes.find((runtime: { harness: string }) => runtime.harness === "lead").id;
      const create = (title: string) => tenon(home, "session", "create", "--runtime", lead, "--title", title, "--plugin", "super-agent", "--managed-project", projectId).id;
      const boss = create("Domo 甲");
      create("Domo 乙");
      const page = await start();
      await observe(page);
      await openTask(page, "Domo 甲");
      await send(page, "准备派活");
      await expect(side(page)).toContainText("还没有委派任务");
      tenon(home, "delegate", "--from", boss, "--runtime", lead, "--project", projectId, "--task", "核对 README 中的测试命令。");
      // 没有记账的委派，做完就归到已结束。
      const finished = group(page, "已结束");
      await expect(finished.getByRole("listitem")).toHaveText([/核对 README 中的测试命令。.*完成.*sample·本机/]);
      const row = page.locator("[data-reveal]", { has: page.getByRole("button", { name: "委派给 Lead" }) });
      await row.getByRole("button", { name: "展开", exact: true }).click();
      await expect(row).toContainText("Agent 没有提交结论");
      await openTask(page, "Domo 乙");
      await expect(side(page)).toContainText("还没有委派任务");
      await expect(side(page)).not.toContainText("核对 README");
      await openTask(page, "Domo 甲");
      await finished.getByRole("listitem").getByRole("button").first().click();
      await expect(page.getByRole("button", { name: "来自“Domo 甲”的委派" })).toBeVisible();

      await openTask(page, "Domo 乙");
      await send(page, "检查两份配置");
      await expect(nav(page).getByRole("region", { name: "Domo" }).getByRole("img", { name: "等待你" })).toBeVisible();
      await expect(nav(page).getByRole("region", { name: "需要你" })).toHaveCount(0);
      const dock = page.getByRole("group", { name: "等你确认" });
      const decisions = group(page, "等你决定");
      await expect(decisions.getByRole("listitem")).toHaveCount(2);
      await decisions.getByRole("button", { name: /client.ts/ }).click();
      await expect(dock).toBeFocused();
      await expect(dock.getByText("修改 client.ts")).toBeVisible();
      await expect(dock.getByText("修改 server.ts")).toBeHidden();
      // 用键盘翻页时，连按回车只翻页，不会批准翻到的那件。
      await dock.getByRole("button", { name: "下一件" }).focus();
      for (const path of ["server.ts", "client.ts"]) {
        await page.keyboard.press("Enter");
        await expect(dock.getByText("修改 " + path)).toBeVisible();
        await page.waitForTimeout(350);
      }
      await expect(decisions.getByRole("listitem")).toHaveCount(2);
      const dir = process.env.TENON_SHOT_DIR;
      if (dir) await page.screenshot({ path: dir + "/board.png", animations: "disabled" });
      await header(page).getByRole("button", { name: /^任务面板/ }).click();
      await electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1060, 550));
      const allow = dock.getByRole("button", { name: /^本次允许/ });
      const scope = dock.getByText(/只在这个对话里有效/).filter({ visible: true });
      await expect(allow).toBeInViewport({ ratio: 1 });
      await expect(scope).toBeInViewport({ ratio: 1 });
      expect(await scope.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
      expect((await scope.boundingBox())!.y).toBeLessThan((await allow.boundingBox())!.y);
      await expect.poll(() => dock.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
      if (dir) await page.screenshot({ path: dir + "/approval.png", animations: "disabled" });
      await dock.focus();
      await page.waitForTimeout(350);
      await page.keyboard.press("Enter");
      await expect(dock.getByText("修改 server.ts")).toBeVisible();
      await expect(dock.getByText("修改 client.ts")).toHaveCount(0);
      await expect(header(page).getByRole("button", { name: "任务面板，1 件等你决定" })).toBeVisible();
      // 原目标已从列表消失，再按回车也不能批准另外一件。
      await page.waitForTimeout(350);
      await page.keyboard.press("Enter");
      await dock.getByRole("button", { name: /^拒绝/ }).click();
      await expect(dock).toBeHidden();
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
