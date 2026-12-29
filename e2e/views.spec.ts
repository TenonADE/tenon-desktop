import { expect, test, type Page } from "@playwright/test";
import { translate, type MessageKey } from "../src/shared/i18n";
import { chooseOption, mockOnline, shot, showActivity, toggleComputers, withDesktop } from "./desktop";

const t = (key: MessageKey, params?: Record<string, string | number>) => translate("zh", key, params);

const nav = (page: Page) => page.getByRole("navigation").first();
const computer = (page: Page, name: string) => nav(page).getByRole("group", { name, exact: true });
const section = (page: Page, name: string) => nav(page).getByRole("region", { name, exact: true });
/** 任务自己的一行，不含子任务。 */
const row = (scope: ReturnType<typeof section>, title: string) => scope.getByRole("button", { name: new RegExp("^" + title) }).first();

test("模拟 daemon · 按项目：两台电脑分组，工作树合并并标分支，离线置灰仍可看", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const local = computer(page, "本机");
    const macbook = computer(page, "MacBook");
    await expect(nav(page).getByRole("heading", { level: 2 })).toHaveText(["Domo", "本机", "MacBook直连"]);
    await expect(macbook.getByText("直连", { exact: true })).toBeVisible();
    await expect(local.getByText("直连", { exact: true })).toHaveCount(0);

    const host = local.getByRole("button", { name: "本机", exact: true });
    const folder = local.getByRole("button", { name: "项目 tenon", exact: true });
    // 图标画出来的大小随字号换档，都在同一列里居中，名字左缘对齐。
    for (const [size, computerSize, projectSize] of [["small", 16, 14], ["large", 20, 18], ["standard", 18, 16]] as const) {
      await page.evaluate((value) => { document.documentElement.dataset.size = value; }, size);
      const [hostIcon, folderIcon] = [(await host.locator("img").boundingBox())!, (await folder.locator("img").boundingBox())!];
      expect([hostIcon.width, folderIcon.width]).toEqual([computerSize, projectSize]);
      expect(hostIcon.x + hostIcon.width / 2).toBe(folderIcon.x + folderIcon.width / 2);
      expect((await host.getByText("本机", { exact: true }).boundingBox())!.x).toBe((await folder.getByText("tenon", { exact: true }).boundingBox())!.x);
    }
    // 附加工作树不单独成文件夹，任务行标出分支；两台电脑相同的仓库 ID 不混在一起。
    await expect(local.getByRole("heading", { level: 3 })).toHaveText(["tenon", "website", "无项目"]);
    await expect(macbook.getByRole("heading", { level: 3 })).toHaveText(["mobile"]);
    await expect(row(local, "调整侧栏间距")).toContainText("feat/ui");
    await expect(row(local, "查看测试配置")).not.toContainText("main");
    await expect(row(macbook, "检查移动端构建")).toContainText("ci/mobile");

    // 折叠一台电脑，键盘也能操作，重启后保留。
    const fold = local.getByRole("button", { name: "本机", exact: true });
    await fold.focus();
    await page.keyboard.press("Enter");
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(row(local, "查看测试配置")).toBeHidden();
    const reopened = await start();
    const again = computer(reopened, "本机").getByRole("button", { name: "本机", exact: true });
    await expect(again).toHaveAttribute("aria-expanded", "false");
    await again.click();

    await mockOnline(reopened, "MacBook", false);
    const offline = computer(reopened, "MacBook");
    await expect(offline.getByText("离线", { exact: true })).toBeVisible();
    await expect(offline.getByRole("button", { name: "在 MacBook 上添加项目" })).toHaveCount(0);
    const task = row(offline, "检查移动端构建");
    expect(await task.evaluate((element) => {
      let opacity = 1;
      for (let at: Element | null = element; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
      return opacity;
    })).toBeLessThan(1);
    await task.click();
    await expect(reopened.getByRole("main").getByText("检查移动端构建").last()).toBeVisible();
    await reopened.getByRole("textbox", { name: "消息" }).fill("继续");
    await expect(reopened.getByRole("button", { name: "发送", exact: true })).toBeDisabled();
    await shot(reopened, "views-offline");
    await mockOnline(reopened, "MacBook", true);
    await expect(offline.getByText("直连", { exact: true })).toBeVisible();
  });
});

test("模拟 daemon · 需要你：按项目时是一行，不列 Domo，它派出的标明由谁派出，出错的看过、等你的处理完就少一件", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const needs = section(page, "需要你");
    // “设计 token”跑到审批后数量固定下来。
    const summary = needs.getByRole("button", { name: "9 件需要你", exact: true });
    await expect(summary).toHaveAttribute("aria-expanded", "false");
    await expect(needs.getByRole("listitem")).toHaveCount(0);
    await summary.click();
    // 新回复不算，出错的算。
    await expect(row(needs, "检查 codex CLI 更新")).toHaveCount(0);
    await expect(row(needs, "继续核对（额度用完）")).toContainText(/额度已用完.*Weekly limit reached/);

    // Domo 要你决定的事只写在它自己那行，它派出的由那个任务单独列，标明由谁派出。
    await expect(row(needs, "Domo：准备 1.0 发布")).toHaveCount(0);
    await expect(row(needs, "受托：真机安装测试").getByRole("img", { name: "由 本机 上的 Domo 协调（唤醒） 委派" })).toBeVisible();
    const agent = row(section(page, "Domo"), "Domo：准备 1.0 发布");
    await expect(agent).toContainText("先发内测版，还是直接发正式版？");
    await expect(agent.getByRole("img", { name: t("status.waiting") })).toBeVisible();
    await shot(page, "views-needs-you");

    // 等审批的看过还在，处理完才离开。
    await row(needs, "受托：真机安装测试").click();
    await expect(page.locator("header")).toContainText("受托：真机安装测试");
    await expect(needs.getByRole("button", { name: "9 件需要你", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(needs.getByRole("button", { name: "8 件需要你", exact: true })).toBeVisible();

    // 出错的打开看过就离开，原位置仍有出错标记。
    await row(needs, "读取测试配置（进程退出）").click();
    await expect(needs.getByRole("button", { name: "7 件需要你", exact: true })).toBeVisible();
    await expect(row(needs, "读取测试配置（进程退出）")).toHaveCount(0);
    await expect(row(computer(page, "本机"), "读取测试配置（进程退出）").getByLabel(t("status.error"))).toBeVisible();
  });
});

test("模拟 daemon · 只显示旧版电脑时仍能从需要你打开 Domo 派出的任务", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await toggleComputers(page, "本机");
    const needs = section(page, "需要你");
    await needs.getByRole("button", { name: /件需要你$/ }).click();
    await row(needs, "受托：真机安装测试").click();
    await expect(page.locator("header")).toContainText("受托：真机安装测试");
    await expect(page.getByRole("button", { name: /^本次允许/ })).toBeVisible();
  });
});

test("模拟 daemon · 侧栏最窄时，工具栏不重叠，两种视图的中英文标题都完整显示", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const grip = (await page.getByRole("separator", { name: t("sidebar.resize") }).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(200, 400, { steps: 5 });
    await page.mouse.up();
    const fits = async () => {
      await expect.poll(async () => Math.round((await page.getByRole("main").boundingBox())!.x)).toBe(308);
      for (const label of await nav(page).getByRole("heading").all()) {
        const [width, height] = await label.evaluate((element) => [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight]);
        expect([width, height]).toEqual([0, 0]);
      }
      // 每一行都不超出侧栏。
      expect(await nav(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    };
    await expect(nav(page).getByRole("heading", { level: 2 })).toHaveText(["Domo", "本机", "MacBook直连"]);
    await fits();
    await showActivity(page);
    await expect(nav(page).getByRole("heading").nth(1)).toHaveText(/^需要你\d+$/);
    await fits();
    // 四个按钮从左到右依次排开，都在侧栏里。
    const boxes = await Promise.all((["sidebar.collapse", "history.back", "history.forward", "history.title"] as const)
      .map(async (key) => (await page.getByRole("button", { name: t(key), exact: true }).boundingBox())!));
    boxes.forEach((box, i) => expect(box.x + box.width).toBeLessThanOrEqual(boxes[i + 1]?.x ?? 308));
    await page.getByRole("button", { name: t("app.settings"), exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(nav(page).getByRole("heading").nth(1)).toHaveText(/^Needs you\d+$/);
    await fits();
    await shot(page, "views-narrow-en");
  });
});
