import { expect, test, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { chooseOption, shot, withDesktop } from "./desktop";

const rail = (page: Page) => page.getByRole("group", { name: /^(主要入口|Main actions)$/ });
const settings = (page: Page) => page.getByRole("region", { name: /^(设置|Settings)$/ });
/** 左侧面板里的设置分类，“返回”和标题在它上面。 */
const sections = (page: Page) => page.getByRole("group", { name: /^(设置分类|Settings sections)$/ }).getByRole("button");
const section = (page: Page, name: string) => sections(page).filter({ hasText: name });
const plugins = (page: Page) => page.getByRole("region", { name: /^(插件|Plugins)$/ });

async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size[0]!, size[1]!), [width, height]);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
}

/** 主区内没有横向溢出，按钮和文字都没有被裁掉。 */
async function noOverflow(page: Page) {
  const main = page.getByRole("main");
  expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const clipped = await main.locator("h2, h3, [role=group] button").evaluateAll((items) => items.map((el) => [el.textContent, el.scrollWidth - el.clientWidth]).filter(([, diff]) => (diff as number) > 1));
  expect(clipped).toEqual([]);
}

test("模拟 daemon · 设置、插件和用量共用页标题样式，与各自正文对齐", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    const measure = async (heading: Locator, body: Locator) => {
      await expect(heading).toBeVisible();
      await expect(body).toBeVisible();
      // 直接检查整窗背景，外观设置里的预览块也使用相同的渐变。
      await expect(page.getByRole("main").locator("..")).toHaveCSS("background-image", /radial-gradient/);
      const title = (await heading.boundingBox())!;
      const content = (await body.boundingBox())!;
      expect(Math.abs(title.x - content.x)).toBeLessThanOrEqual(2);
      expect(content.y).toBeGreaterThanOrEqual(title.y + title.height);
      return [title.y, await heading.evaluate((el) => getComputedStyle(el).fontSize)];
    };

    for (const variant of [
      { width: 1280, height: 820, appearance: "light", size: "standard" },
      { width: 760, height: 620, appearance: "dark", size: "large" },
    ] as const) {
      await resize(electron(), page, variant.width, variant.height);
      await rail(page).getByRole("button", { name: "设置", exact: true }).click();
      if (variant.size === "large") {
        await section(page, "外观").click();
        await page.getByRole("radio", { name: "深色", exact: true }).click();
        await page.getByRole("radio", { name: "大", exact: true }).click();
        await expect(page.locator("html")).toHaveAttribute("data-size", "large");
        await section(page, "通用").click();
      }
      const general = settings(page).getByRole("heading", { name: "通用", level: 3 });
      const expected = await measure(general, settings(page).getByRole("region", { name: "偏好" }));
      await noOverflow(page);

      await rail(page).getByRole("button", { name: "插件", exact: true }).click();
      const list = plugins(page);
      const title = list.getByRole("heading", { name: "插件", level: 2 });
      expect(await measure(title, list.getByRole("list", { name: "已安装的插件" }))).toEqual(expected);
      const install = list.getByRole("button", { name: "从目录安装…" });
      await expect(install).toBeInViewport();
      const [heading, action] = await Promise.all([title.boundingBox(), install.boundingBox()]);
      expect(action!.x).toBeGreaterThan(heading!.x + heading!.width);
      await noOverflow(page);

      await rail(page).getByRole("button", { name: "用量", exact: true }).click();
      const usage = page.getByRole("region", { name: "用量", exact: true });
      expect(await measure(usage.getByRole("heading", { name: "用量" }), usage.getByRole("list", { name: "用量" }))).toEqual(expected);
      await noOverflow(page);
      await shot(page, `pages-usage-${variant.appearance}-${variant.width}`);
    }
  });
});

test("模拟 daemon · 插件页：列表 → 详情 → 返回，启停开关", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    const entry = rail(page).getByRole("button", { name: "插件", exact: true });
    await entry.click();
    await expect(entry).toHaveAttribute("aria-current", "true");
    const list = plugins(page);
    await expect(list.getByRole("heading", { name: "插件", level: 2 })).toBeVisible();
    await expect(list.getByRole("button", { name: "从目录安装…" })).toBeVisible();
    // 两列卡片：名称、版本、内置标记、一句用途、状态和开关。
    const grid = list.getByRole("list", { name: "已安装的插件" });
    const boxes = await grid.getByRole("listitem").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
    expect(boxes[0]).toBe(boxes[1]);
    expect(boxes[2]).toBeGreaterThan(boxes[0]!);
    const memory = list.getByRole("listitem", { name: "插件 Memory" });
    await expect(memory).toContainText("内置");
    await expect(memory).toContainText("v0.1.0");
    await expect(memory).toContainText("已停用");
    await expect(memory).toContainText("让 Agent 记住你的偏好和项目约定");
    const superAgent = list.getByRole("listitem", { name: "插件 Domo" });
    await expect(superAgent).toContainText("运行中");
    await expect(superAgent).toContainText("拆任务、派给 Agent");
    // 其他插件没有用途一行。
    await expect(list.getByRole("listitem", { name: "插件 Checks" })).not.toContainText("用途");

    // 启停：Memory 从停用到运行，再停用。
    const toggle = memory.getByRole("checkbox", { name: "启用" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(memory).toContainText("运行中");
    await expect(toggle).toBeChecked();
    await shot(page, "pages-plugins-list-zh");
    await toggle.click();
    await expect(memory).toContainText("已停用");

    // 详情：点卡片进入，含用途、权限、面板、动作和返回按钮。
    await superAgent.getByRole("button", { name: "查看 Domo 的详情" }).click();
    await expect(list.getByRole("heading", { name: "Domo", level: 2 })).toBeVisible();
    await expect(list.getByRole("heading", { name: "用途" })).toBeVisible();
    await expect(list.getByText("面板「任务面板」")).toBeVisible();
    await expect(list.getByRole("form", { name: "动作 更新策略" })).toBeVisible();
    await shot(page, "pages-plugin-detail-zh");
    await list.getByRole("button", { name: "返回" }).click();
    await expect(list.getByRole("heading", { name: "插件", level: 2 })).toBeVisible();

    // Esc 从详情回列表，再按一次回首页；主区显示插件页时不显示任务标题栏按钮。
    await list.getByRole("listitem", { name: "插件 Checks" }).getByRole("button", { name: "查看 Checks 的详情" }).click();
    await expect(list.getByRole("heading", { name: "Checks", level: 2 })).toBeVisible();
    await expect(list.getByRole("alert")).toContainText("60 秒内已重启 3 次");
    await page.keyboard.press("Escape");
    await expect(list.getByRole("heading", { name: "插件", level: 2 })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(page.getByRole("button", { name: "新对话", exact: true })).toHaveAttribute("aria-current", "true");
  });
});

test("模拟 daemon · 设置页：分类切换、Esc 返回原任务、命令面板入口", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const header = page.locator("header");
    await nav.getByText("查看测试配置").click();
    await expect(header.getByRole("button", { name: "对话设置" })).toBeVisible();
    await expect(header.getByRole("button", { name: "对话概览" })).toBeVisible();

    // ⌘, 打开设置，⌘⇧O 随任务视图卸载失效，标题栏不再有任务按钮。
    await page.keyboard.press("ControlOrMeta+,");
    const view = settings(page);
    await expect(view).toBeVisible();
    await expect(page.getByRole("heading", { name: "设置", level: 2 })).toBeVisible();
    await expect(page.getByRole("button", { name: "对话设置" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "对话概览" })).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Shift+o");
    await expect(page.getByRole("complementary", { name: "对话概览" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "对话概览" })).toHaveCount(0);

    // 各分类可切换。
    await expect(sections(page)).toHaveText(["通用", "外观", "快捷键", "更新", "电脑与连接", "Agent", "搭档", "Domo 与交办", "日志"]);
    await expect(view.getByRole("heading", { name: "通用", level: 3 })).toBeVisible();
    await expect(view.getByRole("combobox", { name: "语言" })).toBeVisible();
    // 图标放大后仍在可视范围，只有名字会被省略。
    const picker = page.getByRole("combobox", { name: "设置哪台电脑" });
    await expect(picker.locator("img").locator("..")).toHaveCSS("overflow", "visible");
    await picker.click();
    await expect(page.getByRole("option", { name: /MacBook/ }).locator("img").locator("..")).toHaveCSS("overflow", "visible");
    await page.keyboard.press("Escape");
    await shot(page, "pages-settings-general-zh");
    await section(page, "外观").click();
    await expect(view.getByRole("heading", { name: "外观", level: 3 })).toBeVisible();
    await expect(view.getByRole("radio", { name: "浅色" })).toBeVisible();
    await shot(page, "pages-settings-appearance-zh");
    await section(page, "Agent").click();
    await expect(view.getByRole("heading", { name: "Agent", level: 3 })).toBeVisible();
    const claude = view.getByRole("list", { name: "已发现的 Agent" }).getByRole("listitem", { name: "claude/personal" });
    await expect(claude).toBeVisible();
    await shot(page, "pages-settings-assistant-zh");
    // 钻入二级详情页，按 Esc 先退回一级列表。
    await claude.getByRole("button").click();
    await expect(view.getByRole("button", { name: "Agent" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(claude).toBeVisible();
    await section(page, "Domo 与交办").click();
    await expect(view.getByRole("heading", { name: "Domo 与交办", level: 3 })).toBeVisible();
    await expect(view.getByRole("checkbox", { name: "允许 Agent 交办任务" })).toBeChecked();
    await expect(view.getByRole("checkbox", { name: "Domo 审批" })).toBeChecked();
    await shot(page, "pages-settings-delegation-zh");
    await section(page, "更新").click();
    await expect(view.getByRole("region", { name: "Tenon 更新" })).toBeVisible();
    await shot(page, "pages-settings-updates-zh");
    await section(page, "日志").click();
    await expect(view.getByRole("region", { name: "日志", exact: true })).toBeVisible();
    await section(page, "快捷键").click();
    await expect(view.getByRole("heading", { name: "快捷键", level: 3 })).toBeVisible();
    await shot(page, "pages-settings-shortcuts-zh");
    const shortcuts = view.getByRole("list", { name: "快捷键" });
    await expect(shortcuts.getByRole("listitem")).toHaveText([
      "新对话⌘N", "搜索对话、消息、项目和操作⌘K", "显示或隐藏侧栏⌘B", "后退⌘[", "前进⌘]", "浏览记录⌘⇧H", "对话概览⌘⇧O", "右侧边栏⌘\\", "设置⌘,", "切换放行方式⇧Tab",
    ]);

    // Esc 回到刚才的任务。
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);
    await expect(header.getByText("查看测试配置", { exact: true })).toBeVisible();
    await expect(page.locator("header").getByRole("button", { name: "对话设置" })).toBeVisible();

    // 命令面板：「插件」和「设置」；打开对话时有「对话概览」，首页没有。
    const palette = page.getByRole("dialog", { name: "搜索对话、消息、项目和操作" });
    const search = async (text: string) => {
      await page.keyboard.press("ControlOrMeta+k");
      await expect(palette.getByRole("combobox")).toBeFocused();
      await page.keyboard.type(text);
    };
    await search("对话概览");
    await expect(palette.getByRole("option")).toHaveText([/^对话概览/]);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await search("插件");
    const pluginOption = palette.getByRole("option", { name: /^插件$/ });
    await expect(pluginOption).toHaveCount(1);
    await pluginOption.click();
    await expect(palette).toHaveCount(0);
    await expect(plugins(page)).toBeVisible();
    // 停在独立页面时没有概览可开。
    await search("对话概览");
    await expect(palette.getByRole("option")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(plugins(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.getByRole("heading", { name: /^(早上好|下午好|晚上好|夜深了)/ })).toBeVisible();
    await search("对话概览");
    await expect(palette.getByText("没有找到。这里搜对话标题、项目名称，以及你和 Agent 说过的话，不搜命令输出、代码改动和思考过程")).toBeVisible();
    await expect(palette.getByRole("option")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // 从命令面板打开设置页，再返回首页。
    await search("设置");
    await expect(palette.getByRole("option")).toHaveText([/^设置/]);
    await page.keyboard.press("Enter");
    await expect(settings(page)).toBeVisible();
    await page.getByRole("button", { name: "返回", exact: true }).click();
    await expect(settings(page)).toHaveCount(0);
  });
});

test("模拟 daemon · 英文深色与窄窗口 760 宽：插件页和设置页不溢出", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await chooseOption(page, settings(page).getByRole("combobox", { name: "语言" }), "English");
    await section(page, "Appearance").click();
    await settings(page).getByRole("radio", { name: "Dark" }).click();
    await noOverflow(page);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await rail(page).getByRole("button", { name: "Plugins", exact: true }).click();
    const list = plugins(page);
    await expect(list.getByRole("heading", { name: "Plugins", level: 2 })).toBeVisible();
    await shot(page, "pages-plugins-list-en-dark");
    await list.getByRole("listitem", { name: "Plugin Domo" }).getByRole("button", { name: "View details for Domo" }).click();
    await expect(list.getByRole("heading", { name: "Domo", level: 2 })).toBeVisible();
    await shot(page, "pages-plugin-detail-en-dark");
    await list.getByRole("button", { name: "Back" }).click();

    // 窄窗口：整页不带侧栏，插件页仍放得下两列，设置分类仍可切换，内容不横向溢出。
    await resize(electron(), page, 760, 620);
    const grid = list.getByRole("list", { name: "Installed plugins" });
    const boxes = await grid.getByRole("listitem").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
    expect(boxes[1]).toBe(boxes[0]);
    await noOverflow(page);
    await shot(page, "pages-plugins-list-760");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await rail(page).getByRole("button", { name: "Settings", exact: true }).click();
    const view = settings(page);
    await expect(page.getByRole("heading", { name: "Settings", level: 2 })).toBeVisible();
    await shot(page, "pages-settings-general-en-dark");
    await section(page, "Appearance").click();
    await expect(view.getByRole("heading", { name: "Appearance", level: 3 })).toBeVisible();
    await shot(page, "pages-settings-appearance-en-dark");
    await section(page, "Agents").click();
    await expect(view.getByRole("heading", { name: "Agents", level: 3 })).toBeVisible();
    await shot(page, "pages-settings-assistant-en-dark");
    await section(page, "Domo & delegation").click();
    await expect(view.getByRole("heading", { name: "Domo & delegation", level: 3 })).toBeVisible();
    await expect(view.getByRole("checkbox", { name: "Let agents delegate tasks" })).toBeChecked();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await noOverflow(page);
    await shot(page, "pages-settings-760");
    await section(page, "Shortcuts").click();
    await expect(view.getByRole("list", { name: "Shortcuts" })).toBeVisible();
    await noOverflow(page);
    await shot(page, "pages-settings-shortcuts-760");
    await shot(page, "pages-settings-shortcuts-en-dark");
  });
});
