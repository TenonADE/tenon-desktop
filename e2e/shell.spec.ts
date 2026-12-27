import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { translate, type MessageKey } from "../src/shared/i18n";
import { shot, withDesktop } from "./desktop";

const t = (key: MessageKey, params?: Record<string, string | number>) => translate("zh", key, params);

const grip = (page: Page) => page.getByRole("separator", { name: t("sidebar.resize") });
const nav = (page: Page) => page.getByRole("navigation");
/** 主区左边缘，即侧栏含图标栏的宽度。 */
const edge = async (page: Page) => Math.round((await page.getByRole("main").boundingBox())!.x);

async function dragTo(page: Page, x: number) {
  const box = (await grip(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(x, 400, { steps: 5 });
  await page.mouse.up();
}

async function resize(electron: ElectronApplication, width: number, height: number) {
  await electron.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size[0]!, size[1]!), [width, height]);
}

test("模拟 daemon · 侧栏拖宽、复位、收起与 ⌘B，重启后保留，窄窗口让位", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await expect(nav(page).getByText("tenon", { exact: true })).toBeVisible();
    expect(await edge(page)).toBe(308);

    await dragTo(page, 420);
    expect(await edge(page)).toBe(420);
    await dragTo(page, 900);
    expect(await edge(page)).toBe(544);
    await dragTo(page, 200);
    expect(await edge(page)).toBe(308);
    await dragTo(page, 420);
    await grip(page).dblclick();
    expect(await edge(page)).toBe(308);
    await grip(page).press("ArrowRight");
    expect(await edge(page)).toBe(318);

    // 拖到不足最小值的一半就收起，图标栏保留，宽度不变。
    await dragTo(page, 100);
    await expect(nav(page)).toBeHidden();
    await expect.poll(() => edge(page)).toBe(60);
    await expect(page.getByRole("button", { name: t("app.settings"), exact: true })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(nav(page)).toBeVisible();
    await expect.poll(() => edge(page)).toBe(318);

    // 主区至少留 420，窗口恢复后回到用户设定的宽度。
    await dragTo(page, 470);
    await resize(electron(), 760, 520);
    await expect.poll(() => edge(page)).toBe(332);
    expect((await page.getByRole("main").boundingBox())!.width).toBeGreaterThanOrEqual(420);
    await resize(electron(), 1280, 820);
    await expect.poll(() => edge(page)).toBe(470);

    // 折叠的项目、宽度和收起状态都存在本机。
    await nav(page).getByRole("button", { name: t("sidebar.project", { name: "tenon" }) }).click();
    await expect(nav(page).getByText("查看测试配置")).toBeHidden();
    await page.getByRole("button", { name: t("sidebar.collapse") }).click();
    await expect(nav(page)).toBeHidden();

    const reopened = await start();
    await expect(reopened.getByRole("button", { name: t("sidebar.expand") })).toBeVisible();
    await expect(nav(reopened)).toBeHidden();
    await reopened.getByRole("button", { name: t("sidebar.expand") }).click();
    await expect.poll(() => edge(reopened)).toBe(470);
    await expect(nav(reopened).getByRole("button", { name: t("sidebar.project", { name: "tenon" }) })).toHaveAttribute("aria-expanded", "false");
    await expect(nav(reopened).getByText("查看测试配置")).toBeHidden();
  });
});

test("模拟 daemon · 侧栏再显示 N 个、子任务、项目内新建和预览卡", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const tenon = nav(page).locator("section").filter({ has: page.getByRole("heading", { name: "tenon" }) });
    const more = tenon.getByRole("button", { name: /^再显示 \d+ 个$/ });
    await expect(more).toBeVisible();

    // 等你处理的在前 5 条之外也显示，普通的旧任务收起。
    await expect(tenon.getByText("查看测试配置")).toBeVisible();
    await expect(tenon.getByText("核对开发流程")).toHaveCount(0);
    await more.click();
    await expect(tenon.getByText("核对开发流程")).toBeVisible();
    await tenon.getByRole("button", { name: t("sidebar.showLess"), exact: true }).click();
    await expect(tenon.getByText("核对开发流程")).toHaveCount(0);

    // 子任务缩进在父任务下，可以折叠。
    const parent = tenon.getByRole("listitem").filter({ hasText: "并行跑基准" });
    await expect(parent.getByRole("listitem")).toContainText(["审查基准脚本", "受托：跑基准"]);
    await parent.getByText("并行跑基准").hover();
    await parent.getByRole("button", { name: t("sidebar.subtasks", { name: "并行跑基准" }) }).click();
    await expect(parent.getByText("受托：跑基准")).toBeHidden();

    // 先全部展开：有行被收起时，等待中的预览卡会取消。
    await more.click();
    // 预览卡：停一会儿出现，移到下一行直接换内容，离开后消失。
    const card = page.locator("[data-side]:not([role])").filter({ hasText: t("common.localHost") });
    await tenon.getByText("交接：本机 → MacBook → 本机").hover();
    await expect(card).toHaveCount(0);
    await expect(card).toContainText("本机 · tenon");
    await expect(card).toContainText("31 个测试全部通过。");
    await shot(page, "shell-preview");
    await tenon.getByText("查看测试配置").hover();
    await expect(card).toContainText("查看测试配置", { timeout: 400 });
    await expect(card).toContainText(t("status.waiting"));
    await tenon.getByText("查看测试配置").click();
    await expect(card).toHaveCount(0);
    await tenon.getByText("准备报告").hover();
    await expect(card).toContainText("准备报告");
    await page.mouse.move(900, 300);
    await expect(card).toHaveCount(0);
    // 还没出现就点进去，之后也不再弹出。
    await tenon.getByText("准备报告").click();
    await page.waitForTimeout(900);
    await expect(card).toHaveCount(0);

    // 在指定项目里新建。
    await nav(page).getByText("website", { exact: true }).hover();
    await nav(page).locator("section").filter({ has: page.getByRole("heading", { name: "website" }) })
      .getByRole("button", { name: t("sidebar.newTaskIn") }).click();
    await expect(page.getByRole("button", { name: "website", exact: true })).toBeVisible();
  });
});

test("模拟 daemon · ⌘K 命令面板与快捷键", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const header = page.locator("header");
    const palette = page.getByRole("dialog", { name: t("palette.title") });
    const options = palette.getByRole("option");
    const search = async (text: string) => {
      await page.keyboard.press("ControlOrMeta+k");
      await expect(palette.getByRole("combobox")).toBeFocused();
      await page.keyboard.type(text);
    };
    await expect(nav(page).getByText("查看测试配置")).toBeVisible();

    // 输入框聚焦时也能打开。没有输入时先列等你处理的。
    await page.getByRole("textbox", { name: "消息" }).click();
    await search("");
    await expect(options.first().getByLabel(t("status.waiting"))).toBeVisible();
    await expect(options.first()).toHaveAttribute("data-highlighted");
    await page.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("data-highlighted");
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // 按项目名和标题找任务，回车打开，包括被收起的。
    await search("tenon 核对开发");
    await expect(options).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(palette).toHaveCount(0);
    await expect(header.getByText("核对开发流程")).toBeVisible();
    await expect(nav(page).getByText("核对开发流程")).toBeVisible();

    await page.keyboard.press("ControlOrMeta+n");
    await expect(header.getByText("核对开发流程")).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("app.newSession"), exact: true })).toHaveAttribute("aria-current", "true");

    // 操作：切换深浅、打开设置。设置页是主区整页，按钮显示为当前；面板打开时其他快捷键不生效。
    await search("深色");
    await expect(options).toHaveText([t("palette.toDark")]);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(true);
    await page.keyboard.press("ControlOrMeta+,");
    const settings = page.getByRole("region", { name: t("settings.title") });
    await expect(settings).toBeVisible();
    await expect(page.getByRole("button", { name: t("app.settings"), exact: true })).toHaveAttribute("aria-current", "true");
    // 整页不带侧栏，⌘B 不起作用，返回后恢复原样。
    await expect(nav(page)).toBeHidden();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(nav(page)).toBeHidden();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(settings).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await expect(nav(page)).toBeVisible();
    await search("没有这个词");
    await expect(palette.getByText(t("palette.nothing"))).toBeVisible();
    // 命令面板的「设置」打开设置页；「任务概览」只在打开任务时出现。
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await search("对话概览");
    await expect(options).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    // 从命令面板打开设置页，再返回。
    await search("设置");
    await expect(options).toHaveText([/^设置/]);
    await page.keyboard.press("Enter");
    await expect(palette).toHaveCount(0);
    await expect(settings).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
  });
});

test("模拟 daemon · ⌘K 能找项目和已归档的对话，找不到时说明搜的是什么", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const palette = page.getByRole("dialog", { name: t("palette.title") });
    const group = (name: string) => palette.getByRole("group", { name });
    const search = async (text: string) => {
      await page.keyboard.press("ControlOrMeta+k");
      await expect(palette.getByRole("combobox")).toBeFocused();
      await page.keyboard.type(text);
    };
    await expect(nav(page).getByText("查看测试配置")).toBeVisible();

    // 项目按名称和路径找，选中后在里面新建对话。
    await search("website");
    await expect(group(t("palette.projects")).getByRole("option").first()).toContainText("~/Developer/website");
    await page.waitForTimeout(300);
    await shot(page, "palette-projects");
    await group(t("palette.projects")).getByRole("option").first().click();
    await expect(page.getByRole("main").getByRole("button", { name: "website", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息" })).toBeFocused();

    // 归档后只在“已归档”里出现，打开还能看。
    await nav(page).getByText("运行测试", { exact: true }).hover();
    await nav(page).getByRole("button", { name: "归档“运行测试”" }).click();
    await expect(nav(page).getByText("运行测试", { exact: true })).toHaveCount(0);
    await search("运行测试");
    await expect(palette.getByRole("option")).toHaveCount(1);
    await expect(group(t("archived.title")).getByRole("option")).toContainText("website");
    await shot(page, "palette-archived");
    await page.keyboard.press("Enter");
    await expect(page.locator("header")).toContainText("运行测试");

    await search("不存在的词");
    await expect(palette.getByText(t("palette.nothing"))).toBeVisible();
    await shot(page, "palette-nothing");
  });
});
