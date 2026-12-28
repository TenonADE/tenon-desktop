import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entries, mockOnline, remotes, seedLanguage, shot, showActivity, toggleComputers, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const entry = (page: Page, name: string) => entries(page).getByRole("button", { name, exact: true });
const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const agents = (page: Page) => nav(page).getByRole("region", { name: "Domo", exact: true });
const computer = (page: Page, name: string) => nav(page).getByRole("group", { name, exact: true });
const row = (page: Page, name: string) => page.getByRole("menuitemcheckbox", { name: new RegExp("^" + name) });

test("模拟 daemon · 图标栏：每个图标的首次点击和再次点击，草稿和侧栏状态都还在", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(nav(page).getByText("查看测试配置")).toBeVisible();
    await expect(entries(page).getByRole("button")).toHaveCount(6);
    await box(page).fill("还没写完的话");

    // 整页隐藏侧栏，不能展开；再点一次回到没发出的草稿。
    let backX: number | undefined;
    for (const name of ["用量", "插件", "设置"]) {
      await entry(page, name).click();
      await expect(entry(page, name)).toHaveAttribute("aria-current", "true");
      await expect(entries(page).locator("[aria-current]")).toHaveCount(1);
      await expect(nav(page)).toBeHidden();
      await expect(page.getByRole("button", { name: /^(展开侧栏|收起侧栏|后退|前进)$/ })).toHaveCount(0);
      if (name !== "用量") {
        const back = page.getByRole("button", { name: "返回", exact: true });
        await expect(back).toBeVisible();
        if (name === "插件") backX = (await back.boundingBox())!.x;
        else await expect.poll(async () => (await back.boundingBox())!.x).toBe(backX);
      }
      await page.keyboard.press("ControlOrMeta+b");
      await expect(nav(page)).toBeHidden();
      await entry(page, name).click();
      await expect(entry(page, "新对话")).toHaveAttribute("aria-current", "true");
      await expect(nav(page)).toBeVisible();
      await expect(box(page)).toHaveText("还没写完的话");
      // “任务”也能回来。
      await entry(page, name).click();
      await entry(page, "对话").click();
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
    await entry(page, "新对话").click();
    await expect(box(page)).toHaveText("还没写完的话");
    await entry(page, "对话").click();
    await expect(page.locator("header")).toContainText("准备报告");
    await entry(page, "对话").click();
    await expect(nav(page)).toBeHidden();
    await expect(page.locator("header")).toContainText("准备报告");

    // 收起后去整页再回来，仍是收起的。
    await entry(page, "用量").click();
    await entry(page, "用量").click();
    await expect(page.locator("header")).toContainText("准备报告");
    await expect(nav(page)).toBeHidden();
    await entry(page, "对话").click();
    await expect(nav(page)).toBeVisible();
  });
});

test("模拟 daemon · 收起侧栏或在整页时，“任务”显示需要你的数量", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const badge = entry(page, "对话").locator("[data-badge]");
    await expect(nav(page).getByRole("button", { name: "9 件需要你" })).toBeVisible();
    await expect(badge).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+b");
    // 加上三个 Domo 自己的。
    await expect(badge).toHaveText("12");
    await expect(entry(page, "对话")).toHaveAccessibleDescription("12 件需要你");
    await page.mouse.move(700, 700);
    await shot(page, "rail-collapsed");
    await page.keyboard.press("ControlOrMeta+b");
    await expect(badge).toHaveCount(0);
    await entry(page, "设置").click();
    await expect(badge).toHaveText("12");
  });
});

test("模拟 daemon · Domo 单独成组：多个 Domo 跨电脑，两种视图共用，离线置灰仍能打开，派出的任务不列出", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await expect(agents(page).getByRole("listitem")).toHaveCount(8);
    // 派出的任务不在项目下，也不在 Domo 下。
    await expect(computer(page, "MacBook").getByText("检查移动端构建")).toBeVisible();
    await expect(nav(page).getByText(/^受托：真机安装测试/)).toHaveCount(0);

    // MacBook 上的一个。
    const remote = agents(page).getByRole("button", { name: /^Domo：移动端/ }).first();
    await expect(remote).toContainText("MacBook");
    await remote.click();
    await page.mouse.move(700, 700);
    await shot(page, "rail-agents-light");
    await showActivity(page);
    await expect(agents(page).getByRole("listitem")).toHaveCount(8);
    await expect(nav(page).getByText("Domo：移动端")).toHaveCount(1);
    await showActivity(page, false);

    // 离线置灰，点击回到原对话。
    await mockOnline(page, "MacBook", false);
    await expect(remote.locator("xpath=ancestor::*[@data-row]")).toHaveCSS("opacity", "0.5");
    await entry(page, "新对话").click();
    await remote.click();
    await expect(page.locator("header")).toContainText("Domo：移动端");
    await expect(agents(page).getByRole("listitem")).toHaveCount(8);
    await electron().evaluate(({ nativeTheme }) => { nativeTheme.themeSource = "dark"; });
    await page.mouse.move(700, 700);
    await shot(page, "rail-agents-dark");

    // 从别的页面回来，仍是这个总管。
    await entry(page, "用量").click();
    await entry(page, "对话").click();
    await expect(page.locator("header")).toContainText("Domo：移动端");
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

    // 新任务不能选它，搜索、状态视图和浏览记录里也没有。
    await expect(page.getByRole("main").getByRole("button", { name: "电脑：本机" })).toHaveCount(0);
    const palette = page.getByRole("dialog", { name: "搜索对话、消息、项目和操作" });
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette.getByRole("combobox")).toBeFocused();
    await page.keyboard.type("检查移动端构建");
    await expect(palette.getByRole("option")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await showActivity(page);
    await expect(nav(page).getByText("检查测试配置").or(nav(page).getByText("查看测试配置")).first()).toBeVisible();
    await expect(nav(page).getByText("检查移动端构建")).toHaveCount(0);
    await showActivity(page, false);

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
    await expect(page.getByRole("dialog", { name: "浏览记录" }).getByRole("option")).toHaveText([/^查看测试配置/, /^新对话/]);
    await page.keyboard.press("Escape");

    // 本机的草稿搬到 MacBook，写好的话带过去。
    await toggleComputers(page, "MacBook");
    await entry(page, "新对话").click();
    await box(page).fill("换台电脑做");
    await toggleComputers(page, "本机");
    await expect(page.getByRole("main").getByRole("img", { name: "电脑：MacBook" })).toBeVisible();
    await expect(box(page)).toHaveText("换台电脑做");
    await expect(computer(page, "本机")).toHaveCount(0);
    await expect(agents(page).getByRole("listitem")).toHaveText([/Domo：移动端/]);
    await expect(agents(page).getByRole("button", { name: "新建 Domo" })).toHaveCount(0);
  });
});

test("模拟 daemon · 英文界面：图标栏、Domo 组和远程连接的文案", async () => {
  await withDesktop("mock", async (start, home) => {
    seedLanguage(join(home, "profile"), "en");
    const page = await start();
    await expect(nav(page).getByRole("region", { name: "Domo", exact: true })).toBeVisible();
    await nav(page).getByRole("button", { name: /^Needs you: \d+$/ }).click();
    await expect(nav(page).getByRole("img", { name: /^Dispatched by / }).first()).toBeVisible();
    const add = agents(page).getByRole("button", { name: "New Domo" });
    await add.hover();
    await expect(page.getByText("New Domo", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Remote connections 2/2" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: /^All computers/ })).toBeChecked();
    await expect(page.getByRole("menuitem", { name: "Add computer" })).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await shot(page, "rail-computers-en");
  });
});
