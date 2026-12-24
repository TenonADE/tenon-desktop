import { expect, test, type Page } from "@playwright/test";
import { translate, type MessageKey } from "../src/shared/i18n";
import { mockOnline, pickSub, shot, switchView, withDesktop } from "./desktop";

const t = (key: MessageKey, params?: Record<string, string | number>) => translate("zh", key, params);

const nav = (page: Page) => page.getByRole("navigation").first();
const computer = (page: Page, name: string) => nav(page).getByRole("group", { name, exact: true });
const section = (page: Page, name: string) => nav(page).getByRole("region", { name, exact: true });
/** 任务自己的一行，不含子任务。 */
const row = (scope: ReturnType<typeof section>, title: string) => scope.getByRole("button", { name: new RegExp("^" + title) }).first();

test("模拟 daemon · 按文件夹：两台电脑分组，工作树合并并标分支，离线置灰仍可看", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const local = computer(page, "本机");
    const macbook = computer(page, "MacBook");
    await expect(nav(page).getByRole("heading", { level: 2 })).toHaveText(["本机", "MacBook直连"]);
    await expect(macbook.getByText("直连", { exact: true })).toBeVisible();
    await expect(local.getByText("直连", { exact: true })).toHaveCount(0);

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

test("模拟 daemon · 需要你：按文件夹时是一行，总管派出的合并，出错的看过、等你的处理完就少一件", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const needs = section(page, "需要你");
    // “设计 token”跑到审批后数量固定下来。
    const summary = needs.getByRole("button", { name: "10 件需要你", exact: true });
    await expect(summary).toHaveAttribute("aria-expanded", "false");
    await expect(needs.getByRole("listitem")).toHaveCount(0);
    await summary.click();
    // 新回复不算，出错的算。
    await expect(row(needs, "检查 codex CLI 更新")).toHaveCount(0);
    await expect(row(needs, "继续核对（额度用完）")).toContainText("本机 · tenon · main");

    // 总管只计面板上的决定，不重复计入会话或正在由上级判断的请求。
    await expect(row(needs, "受托：真机安装测试")).toHaveCount(0);
    await needs.getByRole("button", { name: /^Super agent 协调（唤醒）\s*· 1 件$/ }).click();
    await expect(needs.getByRole("button", { name: /^Super agent 协调（唤醒）\s*· 1 件$/ })).toHaveAttribute("aria-current", "true");
    await shot(page, "views-needs-you");

    // 等审批的看过还在，处理完才离开。
    await row(computer(page, "MacBook"), "受托：真机安装测试").click();
    await expect(page.locator("header")).toContainText("受托：真机安装测试");
    await expect(needs.getByRole("button", { name: "10 件需要你", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(needs.getByRole("button", { name: "9 件需要你", exact: true })).toBeVisible();
    await expect(needs.getByRole("button", { name: /^Super agent 协调（唤醒）\s*· 1 件$/ })).toHaveCount(0);

    // 出错的打开看过就离开，原位置仍有出错标记。
    await row(needs, "读取测试配置（进程退出）").click();
    await expect(needs.getByRole("button", { name: "8 件需要你", exact: true })).toBeVisible();
    await expect(row(needs, "读取测试配置（进程退出）")).toHaveCount(0);
    await expect(row(computer(page, "本机"), "读取测试配置（进程退出）").getByLabel(t("status.error"))).toBeVisible();
  });
});

test("模拟 daemon · 总管停用后需要你保留子任务入口", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "插件", exact: true }).first().click();
    await page.getByRole("listitem", { name: /插件 Super agent/i }).getByRole("checkbox", { name: "启用" }).click();
    await page.keyboard.press("Escape");
    const needs = section(page, "需要你");
    await needs.getByRole("button", { name: /件需要你$/ }).click();
    await row(needs, "受托：真机安装测试").click();
    await expect(page.locator("header")).toContainText("受托：真机安装测试");
    await expect(page.getByRole("button", { name: /^本次允许/ })).toBeVisible();
  });
});

test("模拟 daemon · 全部对话：需要你、总管和置顶在前，总管派出的标明由谁派出，新活动排到最前", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(section(page, "需要你").getByRole("button", { name: "10 件需要你" })).toBeVisible();
    await switchView(page, "全部对话");
    await expect(nav(page).getByRole("heading")).toHaveText(["需要你10", "总管", "全部对话"]);
    const all = section(page, "全部对话");
    await expect(row(all, "调整侧栏间距")).toContainText("本机 · tenon · feat/ui");
    await expect(row(all, "调整侧栏间距").locator("time")).toHaveText(/分钟前$/);
    await expect(row(all, "检查 codex CLI 更新")).toContainText("本机 · 无项目");

    for (const [title, place] of [["受托：真机安装测试", "MacBook · mobile · develop"], ["受托：运行迁移（上级判断中）", "本机 · tenon"]] as const) {
      await expect(row(all, title)).toContainText(place);
      await expect(row(all, title).getByRole("img", { name: "由 Super agent 协调（唤醒） 派出" })).toBeVisible();
    }
    await expect(all.getByText("Super agent 协调（唤醒）", { exact: true })).toHaveCount(0);

    // 发一句话后排到最前。
    const first = all.getByRole("listitem").first();
    await expect(first).not.toContainText("整理 README");
    await row(all, "整理 README").click();
    await page.getByRole("textbox", { name: "消息" }).fill("继续整理");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(first).toContainText("整理 README");
    await expect(first.locator("time")).toHaveText("刚刚");

    await row(all, "整理 README").click({ button: "right" });
    await page.getByRole("menuitem", { name: "置顶", exact: true }).click();
    await pickSub(page, page.getByRole("menuitemcheckbox", { name: "全局" }));
    await expect(nav(page).getByRole("heading")).toHaveText([/^需要你\d+$/, "总管", "置顶", "全部对话"]);
    await expect(section(page, "置顶").getByRole("listitem")).toHaveCount(1);
    await expect(row(all, "整理 README")).toHaveCount(0);
    await shot(page, "views-all");

    // 离线电脑的对话仍在列表里。选择的视图重启后保留。
    await switchView(page, "按文件夹");
    await mockOnline(page, "MacBook", false);
    await switchView(page, "全部对话");
    await expect(row(all, "检查移动端构建")).toBeVisible();
    const reopened = await start();
    await expect(section(reopened, "全部对话")).toBeVisible();
    await switchView(reopened, "按文件夹");
    await expect(nav(reopened).getByRole("heading", { name: "tenon" })).toBeVisible();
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
      await expect.poll(async () => Math.round((await page.getByRole("main").boundingBox())!.x)).toBe(289);
      for (const label of await nav(page).getByRole("heading").all()) {
        const [width, height] = await label.evaluate((element) => [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight]);
        expect([width, height]).toEqual([0, 0]);
      }
      // 每一行都不超出侧栏。
      expect(await nav(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    };
    await expect(nav(page).getByRole("heading", { level: 2 })).toHaveText(["本机", "MacBook直连"]);
    await fits();
    await switchView(page, "全部对话");
    await expect(nav(page).getByRole("heading").first()).toHaveText(/^需要你\d+$/);
    await fits();
    // 六个按钮从左到右依次排开，都在侧栏里。
    const boxes = await Promise.all((["sidebar.collapse", "history.back", "history.forward", "sidebar.search", "view.label", "history.title"] as const)
      .map(async (key) => (await page.getByRole("button", { name: t(key), exact: true }).boundingBox())!));
    boxes.forEach((box, i) => expect(box.x + box.width).toBeLessThanOrEqual(boxes[i + 1]?.x ?? 289));
    await page.getByRole("button", { name: t("app.settings"), exact: true }).click();
    await page.getByRole("combobox", { name: "语言" }).selectOption("en");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(nav(page).getByRole("heading").first()).toHaveText(/^Needs you\d+$/);
    await fits();
    await shot(page, "views-narrow-en");
  });
});
