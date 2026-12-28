import { expect, test, type Page } from "@playwright/test";
import { send, shot, withDesktop } from "./desktop";

const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const queue = (page: Page) => page.getByRole("list", { name: "排队的内容" });
/** 我发的话，后面接着时间。 */
const bubble = (page: Page, text: string) => page.locator(".selectable", { hasText: new RegExp(`^${text}(\\d{2}:\\d{2})?$`) });

/** 侧栏每个项目默认只显示最近几条，较早的任务要先展开。 */
async function openEarlier(page: Page, title: string) {
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: /^再显示 \d+ 个$/ }).first().click();
  await nav.getByText(title, { exact: true }).click();
}

/** 开一个新任务，停在第一次审批处：这一轮仍在进行。 */
async function waiting(page: Page, title: string) {
  await page.getByRole("button", { name: "新对话", exact: true }).click();
  await send(page, title);
  await expect(page.getByText(`收到：「${title}」`)).toBeVisible();
  await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();
}

test("模拟 daemon · 草稿按任务分开保存，切换和重启后还在，发送后清掉", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    // 首页打开就能写，已在首页时再点新建也回到输入框。
    await expect(box(page)).toBeFocused();
    await box(page).blur();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await expect(box(page)).toBeFocused();
    const rows = page.getByRole("region", { name: "接着做" }).getByRole("button");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toHaveAccessibleName(/等待你$/);

    await box(page).fill("首页写到一半");
    await expect(page.getByRole("region", { name: "接着做" })).toHaveCSS("opacity", "0");
    await openEarlier(page, "总结这个项目");
    await expect(box(page)).toHaveValue("");
    await box(page).fill("参考 @核对开发");
    await page.getByRole("option", { name: /核对开发流程/ }).click();
    await expect(box(page)).toHaveValue("参考 @核对开发流程 ");
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await expect(box(page)).toHaveValue("首页写到一半");

    const reopened = await start();
    await expect(box(reopened)).toHaveValue("首页写到一半");
    await openEarlier(reopened, "总结这个项目");
    await expect(box(reopened)).toHaveValue("参考 @核对开发流程 ");
    await expect(reopened.getByRole("button", { name: "查看对话 核对开发流程" })).toBeVisible();
    await box(reopened).press("Enter");
    await expect(box(reopened)).toHaveValue("");
    await expect(reopened.getByText("参考 @核对开发流程", { exact: true })).toBeVisible();

    const again = await start();
    await expect(box(again)).toHaveValue("首页写到一半");
    await openEarlier(again, "总结这个项目");
    await expect(box(again)).toHaveValue("");
  });
});

test("模拟 daemon · ⇧Tab 切换放行方式并跳过完全放手；弹层选模型和深度，新任务和下一轮都生效", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const mode = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(mode("跟随 Agent")).toBeVisible();
    await box(page).focus();
    for (const name of ["每一步都问我", "改文件不用问", "让 Agent 自己判断", "只看不改", "每一步都问我"]) {
      await page.keyboard.press("Shift+Tab");
      await expect(mode(name)).toBeVisible();
    }
    await expect(box(page)).toBeFocused();
    // 完全放手只能点选。
    await mode("每一步都问我").click();
    const full = page.getByRole("menuitemradio", { name: /^完全放手/ });
    const confirm = page.getByRole("dialog", { name: "改成“完全放手”？" });
    await full.click();
    await expect(confirm).toContainText("自动放行时 Agent 照常请求批准，由 Tenon 自动同意");
    await confirm.getByRole("button", { name: "取消" }).click();
    await expect(confirm).toBeHidden();
    await mode("每一步都问我").click();
    await full.click();
    await confirm.getByRole("button", { name: "完全放手" }).click();
    await expect(confirm).toBeHidden();
    await expect(mode("完全放手")).toBeVisible();
    await shot(page, "composer-full-access");
    // 确认过一次就不再问。
    await mode("完全放手").click();
    await page.getByRole("menuitemradio", { name: /^改文件不用问/ }).click();
    await mode("改文件不用问").click();
    await full.click();
    await expect(mode("完全放手")).toBeVisible();
    await box(page).press("Shift+Tab");
    await expect(mode("每一步都问我")).toBeVisible();

    // 搜索并用键盘选模型，再选深度。
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    const search = page.getByRole("combobox", { name: "找模型" });
    await expect(search).toBeFocused();
    await search.fill("sonnet");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await page.getByRole("slider", { name: "思考深度" }).fill("2");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Sonnet 5.6 · High" })).toBeVisible();
    await waiting(page, "换个模型试试");
    await expect(page.getByRole("button", { name: "Sonnet 5.6 · High" })).toBeVisible();
    await expect(mode("每一步都问我")).toBeVisible();

    // 已有任务里没换 Agent 时，改动从下一轮生效：这一轮结束后配置仍是新选的。
    await page.getByRole("button", { name: "Sonnet 5.6 · High" }).click();
    await expect(page.getByText("从下一轮开始生效")).toBeVisible();
    await page.getByRole("option", { name: /^Opus/ }).click();
    await page.keyboard.press("Escape");
    // 新模型也有这一档深度，保留。
    await expect(page.getByRole("button", { name: "Opus 5.6 · High" })).toBeVisible();
    await page.getByRole("button", { name: /^拒绝/ }).click();
    await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
    await send(page, "再来一轮");
    await expect(page.getByText("收到：「再来一轮」")).toBeVisible();
    // 发出后没有退回旧模型。
    await expect(page.getByRole("button", { name: "Opus 5.6 · High" })).toBeVisible();
  });
});

test("模拟 daemon · 勾选常用模型后其余收进其他模型；重启后新对话仍是上次的整套选择", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("group", { name: "设置分类" }).getByRole("button", { name: "Agent", exact: true }).click();
    const settings = page.getByRole("region", { name: "设置", exact: true });
    await settings.getByRole("button", { name: /^Claude · personal/ }).click();
    await settings.getByRole("checkbox", { name: "常用：Sonnet 5.6" }).check();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    // 没勾选但正在用的仍在外面。
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    const options = page.getByRole("option");
    await expect(options).toHaveText(["Opus 5.6", "Sonnet 5.6", "其他模型（1）"]);
    await options.last().click();
    await expect(options).toHaveText(["Opus 5.6", "Sonnet 5.6", "其他模型（1）", "Haiku 5.5"]);
    await page.getByRole("combobox", { name: "找模型" }).fill("haiku");
    await expect(options).toHaveText(["Haiku 5.5"]);
    await page.getByRole("combobox", { name: "找模型" }).fill("");
    await options.getByText("Sonnet 5.6").click();
    await page.getByRole("slider", { name: "思考深度" }).fill("0");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "跟随 Agent" }).click();
    await page.getByRole("menuitemradio", { name: /^只看不改/ }).click();
    await waiting(page, "记住这一套");

    await page.reload();
    await page.getByRole("button", { name: "新对话", exact: true }).first().click();
    await expect(page.getByRole("button", { name: "Sonnet 5.6 · Low", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "只看不改", exact: true })).toBeVisible();
  });
});

test("模拟 daemon · 进行中插话和排队：马上说、修改、移除、结束后自动发送，停止后停住", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await waiting(page, "给列表加筛选");
    await expect(box(page)).toHaveAttribute("placeholder", /^插一句话/);
    await expect(page.getByRole("button", { name: "停止" })).toBeVisible();

    // 有事等确认时 ⇧Tab 仍只切换放行方式。
    await box(page).press("Shift+Tab");
    await expect(page.getByRole("button", { name: "每一步都问我", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();

    // 回车插话：进当前这一轮，不另开一轮。
    await box(page).fill("顺便支持按月份");
    await expect(page.getByRole("button", { name: "插话" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await box(page).press("Enter");
    await expect(bubble(page, "顺便支持按月份")).toBeVisible();
    await expect(box(page)).toHaveValue("");
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();

    // ⌘回车排队。
    for (const text of ["补一个空状态", "再跑一遍测试", "这条不要了", "写错的话"]) {
      await box(page).fill(text);
      await box(page).press("ControlOrMeta+Enter");
    }
    const items = queue(page).getByRole("listitem");
    await expect(items).toHaveText([/^补一个空状态/, /^再跑一遍测试/, /^这条不要了/, /^写错的话/]);
    await shot(page, "composer-queue");
    await items.nth(2).getByRole("button", { name: "移除" }).click();
    await items.nth(2).getByRole("button", { name: "放回输入框修改" }).click();
    await expect(box(page)).toHaveValue("写错的话");
    await box(page).fill("");
    await items.first().getByRole("button", { name: "马上说" }).click();
    await expect(bubble(page, "补一个空状态")).toBeVisible();
    await expect(items).toHaveText([/^再跑一遍测试/]);

    // 断线、切走再回来都还在。
    await page.getByRole("button", { name: "模拟断线" }).click();
    await expect(page.getByRole("status").filter({ hasText: "正在重连" })).toBeVisible();
    await expect(items).toHaveText([/^再跑一遍测试/]);
    await expect(page.getByRole("status").filter({ hasText: "正在重连" })).toBeHidden();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await page.getByRole("navigation").getByText("给列表加筛选").click();
    await expect(items).toHaveText([/^再跑一遍测试/]);

    // 这一轮结束后自动发送，只发一次。
    await page.getByRole("button", { name: /^拒绝/ }).click();
    await expect(page.getByText("收到：「再跑一遍测试」")).toBeVisible();
    await expect(items).toHaveCount(0);
    await expect(bubble(page, "再跑一遍测试")).toHaveCount(1);

    // 用户停止后不自动发，等用户决定。
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();
    await box(page).fill("停下后再说");
    await box(page).press("ControlOrMeta+Enter");
    await page.getByRole("button", { name: "停止" }).click();
    await expect(page.getByText("上一轮没有做完，排队的内容先停在这里。")).toBeVisible();
    await expect(items).toHaveText([/^停下后再说/]);
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
    await page.getByRole("button", { name: "继续发送" }).click();
    await expect(page.getByText("收到：「停下后再说」")).toBeVisible();
    await expect(items).toHaveCount(0);
  });
});

test("模拟 daemon · 上下文和额度：百分比常驻，点开看明细", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await waiting(page, "看看用量");
    await expect(page.getByRole("button", { name: "5 小时额度 40%" })).toBeVisible();
    const context = page.getByRole("button", { name: "上下文 23%" });
    await context.click();
    const details = page.getByRole("dialog");
    await expect(details).toContainText("46K / 200K");
    await expect(details).toContainText("Claude 额度");
    await expect(details).toContainText(/5 小时.*已用 40% · .+ 恢复/);
    await expect(details).toContainText("更新于");
    await page.keyboard.press("Escape");
    // 没有上报过的任务不显示。
    await openEarlier(page, "整理 README");
    await expect(page.getByRole("button", { name: /^上下文/ })).toHaveCount(0);
  });
});

test("模拟 daemon · 最小窗口：文字逐级收起，按钮仍有名字，弹层不出界", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(760, 520));
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(760);
    const inside = async (role: "dialog" | "menu") => {
      const area = (await page.getByRole(role).last().boundingBox())!;
      const view = await page.evaluate(() => [innerWidth, innerHeight]);
      expect(area.x).toBeGreaterThanOrEqual(0);
      expect(area.y).toBeGreaterThanOrEqual(0);
      expect(area.x + area.width).toBeLessThanOrEqual(view[0]!);
      expect(area.y + area.height).toBeLessThanOrEqual(view[1]!);
    };
    await expect(box(page)).toBeInViewport();
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "找模型" })).toBeVisible();
    await inside("dialog");
    await page.getByRole("option", { name: /^Opus/ }).click();
    await page.getByRole("slider", { name: "思考深度" }).fill("4");
    await shot(page, "composer-min-model");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // 主区 504 宽：深度收起，名字里仍读得到。
    const model = page.getByRole("button", { name: "Opus 5.6 · Max" });
    await expect(model.getByText("Max")).toBeHidden();
    await expect(model.getByText("Opus 5.6")).toBeVisible();
    await page.getByRole("button", { name: "跟随 Agent" }).click();
    await expect(page.getByRole("menu").getByText("完全放手")).toBeVisible();
    await inside("menu");
    await page.keyboard.press("Escape");
    await shot(page, "composer-min-home");
    await waiting(page, "窄窗口里也能用");
    await expect(page.getByRole("button", { name: "停止" })).toBeInViewport();
    await shot(page, "composer-min-task");
  });
});

test("模拟 daemon · 重启时草稿的项目和 Agent 已移除，输入框保留文字并提示核对", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await page.evaluate(() => {
      localStorage.setItem("tenon:inputs:local", JSON.stringify({
        $draft: { text: "待核对", mentions: [], target: { projectId: "removed", runtimeId: "removed" } },
      }));
    });
    const reopened = await start();
    await expect(box(reopened)).toHaveValue("待核对");
    await expect(reopened.getByText("草稿原来的项目已不存在，请核对发送位置")).toBeVisible({ timeout: 4000 });
    await expect(reopened.getByText("草稿原来的 Agent 已不存在，请核对 Agent 和权限")).toBeVisible({ timeout: 4000 });
  });
});

test("模拟 daemon · @ 没有相符的就收起，按 Esc 后接着写不再弹出", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const menu = page.getByRole("listbox", { name: "@ 搭档、对话或文件" });
    const input = box(page);
    await input.pressSequentially("参考 @核对开发");
    await expect(page.getByRole("option", { name: /核对开发流程/ })).toBeVisible();
    await shot(page, "composer-mention");
    await expect(page.getByRole("option", { name: /子 agent：/ })).toHaveCount(0);
    await input.press("Escape");
    await expect(menu).toBeHidden();
    await input.pressSequentially("流程");
    await expect(menu).toBeHidden();

    // 重新打一个 @ 又能查找，没有相符的自动收起，Enter 照常发送。
    await input.fill("");
    await input.pressSequentially("@核对");
    await expect(menu).toBeVisible();
    await input.pressSequentially("没有这个名字");
    await expect(menu).toBeHidden();
    // 列表空了之后还在查文件，查完才收起。
    await expect(page.getByText("正在查找…")).toBeHidden();
    await expect(page.getByText("没有相符的", { exact: false })).toHaveCount(0);
    await shot(page, "composer-mention-none");
    await input.press("Enter");
    await expect(page.getByText("收到：「@核对没有这个名字」")).toBeVisible();
  });
});
