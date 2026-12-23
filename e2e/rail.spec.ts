import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entries, mockOnline, newAgent, remotes, seedLanguage, shot, switchView, toggleComputers, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const entry = (page: Page, name: string) => entries(page).getByRole("button", { name, exact: true });
const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const agents = (page: Page) => nav(page).getByRole("region", { name: "总管", exact: true });
const computer = (page: Page, name: string) => nav(page).getByRole("group", { name, exact: true });
const row = (page: Page, name: string) => page.getByRole("menuitemcheckbox", { name: new RegExp("^" + name) });

test("模拟 daemon · 图标栏：每个图标的首次点击和再次点击，草稿和侧栏状态都还在", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(nav(page).getByText("查看测试配置")).toBeVisible();
    await expect(entries(page).getByRole("button")).toHaveCount(7);
    await box(page).fill("还没写完的话");

    // 整页隐藏侧栏，不能展开；再点一次回到没发出的草稿。
    for (const name of ["用量", "插件", "设置"]) {
      await entry(page, name).click();
      await expect(entry(page, name)).toHaveAttribute("aria-current", "true");
      await expect(entries(page).locator("[aria-current]")).toHaveCount(1);
      await expect(nav(page)).toBeHidden();
      await expect(page.getByRole("button", { name: "展开侧栏" })).toBeDisabled();
      await page.keyboard.press("ControlOrMeta+b");
      await expect(nav(page)).toBeHidden();
      await entry(page, name).click();
      await expect(entry(page, "新任务")).toHaveAttribute("aria-current", "true");
      await expect(nav(page)).toBeVisible();
      await expect(box(page)).toHaveText("还没写完的话");
      // “任务”也能回来。
      await entry(page, name).click();
      await entry(page, "任务").click();
      await expect(box(page)).toHaveText("还没写完的话");
    }

    // 远程连接只弹出浮层。
    await remotes(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(nav(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // 任务：从草稿打开，再点收起，再点展开。
    await nav(page).getByText("准备报告").click();
    await entry(page, "新任务").click();
    await expect(box(page)).toHaveText("还没写完的话");
    await entry(page, "任务").click();
    await expect(page.locator("header")).toContainText("准备报告");
    await entry(page, "任务").click();
    await expect(nav(page)).toBeHidden();
    await expect(page.locator("header")).toContainText("准备报告");

    // 收起后去整页再回来，仍是收起的。
    await entry(page, "用量").click();
    await entry(page, "用量").click();
    await expect(page.locator("header")).toContainText("准备报告");
    await expect(nav(page)).toBeHidden();
    await entry(page, "任务").click();
    await expect(nav(page)).toBeVisible();
  });
});

test("模拟 daemon · 收起侧栏或在整页时，“任务”显示需要你的数量", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const badge = entry(page, "任务").locator("[data-badge]");
    await expect(nav(page).getByRole("button", { name: "10 件需要你" })).toBeVisible();
    await expect(badge).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+b");
    await expect(badge).toHaveText("10");
    await expect(entry(page, "任务")).toHaveAccessibleDescription("10 件需要你");
    await page.mouse.move(700, 700);
    await shot(page, "rail-collapsed");
    await page.keyboard.press("ControlOrMeta+b");
    await expect(badge).toHaveCount(0);
    await entry(page, "设置").click();
    await expect(badge).toHaveText("10");
  });
});

test("模拟 daemon · 总管单独成组：多个总管跨电脑，两种视图共用，离线置灰仍能打开，派出的任务归到项目", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await expect(agents(page).getByRole("listitem")).toHaveCount(4);
    // 派出的任务在自己的项目下，标明由谁派出，不在总管组里再列。
    const worker = computer(page, "MacBook").getByRole("button", { name: /^受托：真机安装测试/ });
    await expect(worker).toContainText("由 Super agent 协调（唤醒） 派出");
    await expect(agents(page)).not.toContainText("受托：真机安装测试");

    // 在 MacBook 上再建一个。
    await page.getByRole("main").getByRole("button", { name: /本机/ }).click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await newAgent(page, "启用总管");
    await box(page).fill("盯住移动端发布");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    const remote = agents(page).getByRole("button", { name: /^盯住移动端发布/ }).first();
    await expect(remote).toContainText("MacBook");
    await expect(agents(page).getByRole("listitem")).toHaveCount(5);
    await page.mouse.move(700, 700);
    await shot(page, "rail-agents-light");
    await switchView(page, "全部对话");
    await expect(agents(page).getByRole("listitem")).toHaveCount(5);
    await expect(nav(page).getByRole("region", { name: "全部对话" })).not.toContainText("盯住移动端发布");
    await switchView(page, "按文件夹");

    // 离线置灰，点击回到原对话。
    await mockOnline(page, "MacBook", false);
    await expect(remote.locator("xpath=ancestor::*[@data-row]")).toHaveCSS("opacity", "0.5");
    await entry(page, "新任务").click();
    await remote.click();
    await expect(page.locator("header")).toContainText("盯住移动端发布");
    await expect(agents(page).getByRole("listitem")).toHaveCount(5);
    await electron().evaluate(({ nativeTheme }) => { nativeTheme.themeSource = "dark"; });
    await page.mouse.move(700, 700);
    await shot(page, "rail-agents-dark");

    // 从别的页面回来，仍是这个总管。
    await entry(page, "用量").click();
    await entry(page, "任务").click();
    await expect(page.locator("header")).toContainText("盯住移动端发布");
  });
});

test("模拟 daemon · 用量页自己选电脑：不随任务变，两台都有也只有一个入口", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await computer(page, "MacBook").getByText("检查移动端构建").click();
    await expect(entry(page, "用量")).toHaveCount(1);
    await entry(page, "用量").click();
    const view = page.getByRole("region", { name: "用量", exact: true });
    await expect(view).toBeVisible();
    await page.mouse.move(700, 700);
    await shot(page, "rail-usage");
    const picker = view.getByRole("button", { name: "电脑：本机" });
    await picker.click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await expect(view.getByRole("button", { name: "电脑：MacBook" })).toBeVisible();
    // 选过的记住，插件页各选各的。
    await entry(page, "用量").click();
    await entry(page, "用量").click();
    await expect(view.getByRole("button", { name: "电脑：MacBook" })).toBeVisible();
    await entry(page, "插件").click();
    await expect(page.getByRole("region", { name: "插件" }).getByRole("button", { name: "电脑：本机" })).toBeVisible();
    // 正在看的电脑取消勾选后，换到还显示的那台。
    await entry(page, "用量").click();
    await toggleComputers(page, "MacBook");
    await expect(view).toBeVisible();
    await expect(view.getByRole("button", { name: /^电脑：/ })).toHaveCount(0);
  });
});

test("模拟 daemon · 远程连接：勾选决定显示哪些电脑，至少一台，重启保留", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(computer(page, "MacBook")).toBeVisible();
    await remotes(page).hover();
    await expect(page.getByText("远程连接 2/2", { exact: true })).toBeVisible();
    await remotes(page).click();
    await expect(row(page, "全部电脑")).toContainText("2 台");
    await expect(row(page, "本机")).toContainText(/在做 \d+/);
    await expect(row(page, "MacBook")).toBeChecked();
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await shot(page, "rail-computers");

    // 取消 MacBook：侧栏不再列出，它有事要处理时留一个小点和件数。
    await row(page, "MacBook").click();
    await expect(row(page, "MacBook")).not.toBeChecked();
    await expect(row(page, "MacBook")).toContainText(/\d+ 件需要你/);
    await expect(row(page, "本机")).toHaveAttribute("aria-disabled", "true");
    await expect(row(page, "全部电脑")).not.toBeChecked();
    await shot(page, "rail-computers-hidden");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(remotes(page)).toHaveAccessibleName("远程连接 1/2");
    await expect(remotes(page).locator("[data-dot]")).toBeVisible();
    await expect(remotes(page)).toHaveAccessibleDescription(/没显示的电脑上有 \d+ 件需要你/);
    await expect(computer(page, "MacBook")).toHaveCount(0);

    // 新任务不能选它，搜索、全部对话和浏览记录里也没有。
    await expect(page.getByRole("main").getByRole("button", { name: /本机/ })).toHaveCount(0);
    const palette = page.getByRole("dialog", { name: "搜索任务和操作" });
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("检查移动端构建");
    await expect(palette.getByRole("option")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await switchView(page, "全部对话");
    await expect(nav(page).getByText("检查测试配置").or(nav(page).getByText("查看测试配置")).first()).toBeVisible();
    await expect(nav(page).getByText("检查移动端构建")).toHaveCount(0);
    await switchView(page, "按文件夹");

    const reopened = await start();
    await expect(remotes(reopened)).toHaveAccessibleName("远程连接 1/2");
    await expect(computer(reopened, "本机")).toBeVisible();
    await expect(computer(reopened, "MacBook")).toHaveCount(0);
    // “全部电脑”一次恢复。
    await toggleComputers(reopened, "全部电脑");
    await expect(computer(reopened, "MacBook")).toBeVisible();
    await expect(remotes(reopened).locator("[data-dot]")).toHaveCount(0);
  });
});

test("模拟 daemon · 取消勾选时，打开的对话留着，草稿搬到还显示的电脑", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const header = page.locator("header");
    await computer(page, "MacBook").getByText("检查移动端构建").click();
    await nav(page).getByText("查看测试配置").click();
    await computer(page, "MacBook").getByText("检查移动端构建").click();
    await toggleComputers(page, "MacBook");
    await expect(computer(page, "MacBook")).toHaveCount(0);
    await expect(header).toContainText("检查移动端构建");
    await expect(box(page)).toBeEnabled();

    // 离开后，后退跳过它。
    await nav(page).getByText("查看测试配置").click();
    await page.getByRole("button", { name: "浏览记录", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "浏览记录" }).getByRole("option")).toHaveText([/^查看测试配置/, /^新任务/]);
    await page.keyboard.press("Escape");

    // 本机的草稿搬到 MacBook，写好的话带过去。
    await toggleComputers(page, "MacBook");
    await entry(page, "新任务").click();
    await box(page).fill("换台电脑做");
    await toggleComputers(page, "本机");
    await expect(page.getByRole("main").getByRole("img", { name: "电脑：MacBook" })).toBeVisible();
    await expect(box(page)).toHaveText("换台电脑做");
    await expect(computer(page, "本机")).toHaveCount(0);
    await expect(agents(page)).toHaveCount(0);
  });
});

test("模拟 daemon · 英文界面：图标栏、总管组和远程连接的文案", async () => {
  await withDesktop("mock", async (start, home) => {
    seedLanguage(join(home, "profile"), "en");
    const page = await start();
    await expect(nav(page).getByRole("region", { name: "Super Agent", exact: true })).toBeVisible();
    await expect(nav(page).getByText(/^Dispatched by /).first()).toBeVisible();
    await page.getByRole("button", { name: "More ways to start" }).click();
    await expect(page.getByRole("menuitem", { name: "New Super Agent" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Remote connections 2/2" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: /^All computers/ })).toBeChecked();
    await expect(page.getByRole("menuitem", { name: "Add computer" })).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await shot(page, "rail-computers-en");
  });
});
