import { mkdirSync } from "node:fs";
import { fork } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { observe, send, shot, stop, tenon, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const side = (page: Page, name = "右侧边栏") => page.getByRole("complementary", { name });
const group = (page: Page, name: string) => side(page).getByRole("region", { name, exact: true });
const header = (page: Page) => page.locator("header");

const openTask = (page: Page, title: string) => nav(page).getByRole("button", { name: new RegExp("^" + title) }).first().click();

test("模拟 daemon · 任务面板：两个 Domo 各看各的，自动刷新，跨电脑跳转，从需要你打开", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openTask(page, "Domo：准备 1.0 发布");
    await header(page).getByRole("button", { name: "任务面板，1 件等你决定" }).click();
    await expect(group(page, "等你决定").getByRole("listitem")).toHaveText([/先发内测版，还是直接发正式版？/]);
    await expect(side(page).getByRole("tab", { name: "任务面板 1" })).toBeVisible();
    await expect(side(page)).not.toContainText("真机安装测试");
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

    // 普通任务里没有这个面板。
    await openTask(page, "查看测试配置");
    await expect(header(page).getByRole("button", { name: /任务面板/ })).toHaveCount(0);
    await header(page).getByRole("button", { name: "右侧边栏" }).click();
    await expect(side(page).getByRole("button", { name: "任务面板" })).toHaveCount(0);

    // 侧栏“需要你”里的总管一行，打开总管并展开面板。
    const needs = nav(page).getByRole("region", { name: "需要你" });
    await needs.getByRole("button", { name: /件需要你$/ }).click();
    await expect(needs.getByRole("button", { name: /^Domo：准备 1.0 发布\s*· 1 件/ })).toBeVisible();
    await needs.getByRole("button", { name: /^Domo 协调（唤醒）\s*· 1 件/ }).click();
    await expect(header(page)).toContainText("Domo 协调（唤醒）");
    await expect(group(page, "等你决定").getByRole("listitem")).toHaveText([/是否批准：运行 pnpm device:install/]);
    await expect(side(page)).not.toContainText("内测版");
    const tasks = group(page, "任务清单").getByRole("listitem");
    await expect(tasks).toHaveCount(4);
    await expect(tasks.nth(0)).toContainText(/真机安装测试等你MacBook · mobile · Codex[23]分钟前/);
    await expect(tasks.nth(1)).toContainText(/运行数据库迁移等总管本机 · tenon · Codex/);
    await expect(tasks.nth(2)).toContainText(/核对测试命令进行中README 已核对，正在跑测试。本机 · website · Claude/);
    await expect(tasks.nth(3)).toContainText(/出错额度用完了MacBook/);
    await shot(page, "board-light");
    const finished = group(page, "已结束");
    await expect(finished.getByRole("listitem")).toHaveCount(0);
    await finished.getByRole("button", { name: /^已结束/ }).click();
    await expect(finished.getByRole("listitem")).toHaveText([/整理更新日志完成/, /检查旧版兼容已取消/]);

    // 点开到另一台电脑上的任务，处理完回来，面板已经变了。
    await group(page, "等你决定").getByRole("button").click();
    await expect(header(page)).toContainText("受托：真机安装测试");
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await page.getByRole("button", { name: "后退" }).click();
    await expect(group(page, "等你决定")).toContainText("没有需要你决定的事");
    await expect(tasks.nth(0)).toContainText("真机安装测试进行中");
    await expect(header(page).getByRole("button", { name: "任务面板", exact: true })).toHaveAttribute("aria-expanded", "true");
  });
});

test("模拟 daemon · 委派卡片显示交回的摘要，截取的标明，能展开全文；深色、窄边栏和英文都放得下", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openTask(page, "Domo：准备 1.0 发布");
    const feed = page.getByRole("main");
    await expect(feed.getByText("只做完一部分")).toBeVisible();
    await expect(feed.getByText("0.8 升级没有验证")).toBeVisible();
    await expect(feed.getByText("先发内测版，还是直接发正式版？")).toBeVisible();
    await expect(feed.getByText("没有提交摘要，以下截自最后的回复")).toBeVisible();
    await expect(feed.getByText("检查过程")).toHaveCount(0);
    await feed.getByRole("button", { name: "查看完整回复" }).first().click();
    await expect(feed.getByRole("heading", { name: "检查过程" })).toBeVisible();
    await shot(page, "board-summary");

    // 普通任务的委派没有摘要，仍是一行回执。
    await openTask(page, "跨机委派（卡片状态）");
    await expect(feed.getByText("回执 #2：README 的安装步骤与 package.json 一致。")).toBeVisible();
    await expect(feed.getByRole("button", { name: "查看完整回复" })).toHaveCount(0);

    await openTask(page, "Domo 协调（唤醒）");
    await header(page).getByRole("button", { name: /^任务面板/ }).click();
    const grip = side(page).getByRole("separator", { name: "调整右侧边栏宽度" });
    await grip.focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(async () => Math.round((await side(page).boundingBox())!.width)).toBe(320);
    await shot(page, "board-narrow");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("combobox", { name: "语言" }).selectOption("en");
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const panel = side(page, "Right sidebar");
    await expect(panel.getByRole("region", { name: "Needs your decision" })).toContainText("Approve: run pnpm device:install");
    await expect(panel).toContainText("With Super Agent");
    expect(await panel.getByRole("tabpanel").evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await shot(page, "board-dark-en");
    await openTask(page, "Domo：准备 1.0 发布");
    await expect(feed.getByText("Partly finished")).toBeVisible();
    await header(page).getByRole("button", { name: /^Task board/ }).click();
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
      await header(page).getByRole("button", { name: "任务面板" }).click();
      await expect(group(page, "任务清单")).toContainText("没有正在进行的任务");
      tenon(home, "delegate", "--from", boss, "--runtime", lead, "--project", projectId, "--task", "核对 README 中的测试命令。");
      // 没有记账的委派，做完就归到已结束。
      const finished = group(page, "已结束");
      await finished.getByRole("button", { name: /^已结束/ }).click();
      await expect(finished.getByRole("listitem")).toHaveText([/^核对 README 中的测试命令。完成.*本机 · sample · Lead/]);
      await expect(page.getByRole("main").getByText("没有提交摘要，以下截自最后的回复")).toBeVisible();
      await openTask(page, "Domo 乙");
      await header(page).getByRole("button", { name: "任务面板" }).click();
      await expect(group(page, "任务清单")).toContainText("没有正在进行的任务");
      await expect(side(page)).not.toContainText("核对 README");
      await openTask(page, "Domo 甲");
      await finished.getByRole("button", { name: /^已结束/ }).click();
      await finished.getByRole("listitem").getByRole("button").click();
      await expect(page.getByRole("button", { name: "来自「Domo 甲」的交办" })).toBeVisible();

      await openTask(page, "Domo 乙");
      await send(page, "检查两份配置");
      const needs = nav(page).getByRole("region", { name: "需要你" });
      await needs.getByRole("button", { name: "2 件需要你" }).click();
      await needs.getByRole("button", { name: /Domo 乙\s*· 2 件/ }).click();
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
      const scope = dock.getByText(/只在这个任务里有效/).filter({ visible: true });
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
      await expect(needs.getByRole("button", { name: "1 件需要你" })).toBeVisible();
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
