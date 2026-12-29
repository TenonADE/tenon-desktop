import { expect, test } from "@playwright/test";
import { chooseOption, send, shot, showAll, withDesktop } from "./desktop";

// 模拟 daemon 协商了 remoteRun：远端 Run 只按协议模拟目标，不连另一台机器。
test("模拟 daemon · 其他电脑上的 Agent、会话标题、按机器分段、交接与唤醒轮 token", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const header = page.locator("header");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();

    // 新对话：同一菜单里另列其他电脑上的 Agent，只读档的不能选，不支持的不列。“无项目”也能用。
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await page.getByRole("main").getByRole("button", { name: "tenon", exact: true }).click();
    await page.getByRole("dialog", { name: "项目" }).getByRole("option").filter({ hasText: "无项目" }).click();
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    const lab = page.getByRole("menuitemradio", { name: /^lab · codex\/personal/ });
    await expect(lab).toHaveAttribute("aria-disabled", "true");
    await expect(lab).toContainText("对方只给了只读权限");
    const target = page.getByRole("menuitemradio", { name: /^MacBook · claude\/personal/ });
    await target.click();
    await expect(target).toHaveAttribute("aria-checked", "true");
    await shot(page, "remote-new-session");
    await page.keyboard.press("Escape");
    await send(page, "在 MacBook 上看一下登录页");
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toBeVisible();
    await expect(page.getByText(/收到：「在 MacBook 上看一下登录页」/)).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();

    // 标题旁标明电脑；轮次钩子是插件活动行；钩子失败按插件错误显示。
    await showAll(page);
    await nav.getByText("在 MacBook 上修复登录页暗色样式").click();
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toBeVisible();
    await expect(page.getByText("以下在 MacBook 上运行")).toBeVisible();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("插件出错");
    await expect(alert).toContainText("这一轮因插件出错中止了");
    await expect(alert).not.toContainText("checks · turn.ending");
    await alert.getByRole("button", { name: "详情" }).click();
    await expect(alert).toContainText("checks · turn.ending: 检查未通过");
    await expect(page.getByText("Checks · 这一轮开始前 · 已完成 · 已读取检查规则").first()).toBeVisible();
    await shot(page, "remote-title");

    // 交接历史：每段标出运行的机器。
    await nav.getByText("交接：本机 → MacBook → 本机").click();
    await expect(page.getByText("以下在 MacBook 上运行")).toBeVisible();
    // 消息流是虚拟列表，等条目真正进入视口再截图。
    await expect(page.getByText("以下回到本机运行")).toBeInViewport();
    await expect(page.getByText("31 个测试全部通过。")).toBeInViewport();
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toHaveCount(0);
    await shot(page, "remote-handoff-history");

    // 交接：在输入框选本机的 Agent，发送后在新对话里回到本机。
    await nav.getByText("在 MacBook 上修复登录页暗色样式").click();
    await page.getByRole("main").locator("button[data-harness]").click();
    await page.getByRole("menuitemradio", { name: /^codex\/personal/ }).click();
    await page.keyboard.press("Escape");
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toBeVisible();
    await send(page, "在本机接着改");
    await expect(page.getByRole("region", { name: "接着“在 MacBook 上修复登录页暗色样式”继续" })).toBeVisible();
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "停止" }).click();

    // 唤醒轮：显示本轮 token。
    await nav.getByText("Domo 协调（唤醒 token）").click();
    await expect(page.getByText("这一轮输入 3.4k · 输出 150 token")).toBeInViewport();
    await shot(page, "remote-wake-tokens");
  });
});

test("模拟 daemon · 英文深色：Domo 在 Agent 选择器里原地开启其他电脑上的 Agent 并换过去", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
    await page.getByRole("button", { name: "Appearance" }).click();
    await page.getByRole("radio", { name: "Dark" }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await showAll(page);
    await page.getByRole("navigation").getByText("Domo 协调（唤醒 token）").click();
    await page.locator("header").getByRole("button", { name: "Domo settings" }).click();
    const settings = page.getByRole("region", { name: "Domo settings" });
    await settings.locator("button[data-harness]").click();
    await page.getByRole("menuitemradio", { name: /^MacBook · grok\/personal/ }).click();
    const enable = page.getByRole("group", { name: "Turn on Grok on MacBook first" });
    await shot(page, "remote-handoff-enable-en-dark");
    await enable.getByRole("button", { name: "Turn on and use" }).click();
    await expect(enable).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    // 设置页里选的也等发送才换。
    await expect(page.getByText(/^Sending switches to Grok on MacBook/)).toBeVisible();
    await page.getByRole("textbox", { name: "Message" }).fill("Carry on");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.locator("header").getByRole("button", { name: "Domo settings" }).click();
    await expect(settings).toContainText("Running on MacBook");
    await page.keyboard.press("Escape");
    await expect(page.locator("header")).toContainText("Domo 协调（唤醒 token）");

    await page.getByRole("button", { name: "Plugins", exact: true }).click();
    const plugins = page.getByRole("region", { name: "Plugins" });
    await plugins.getByRole("button", { name: "View details for Memory" }).click();
    await plugins.getByRole("checkbox", { name: "Enable" }).click();
    await expect(plugins.getByRole("checkbox", { name: "Use in all chats" })).toBeEnabled();
    await shot(page, "plugins-memory-en-dark");
  });
});

test("模拟 daemon · 其他电脑上的 Agent：设置里开启、新建对话选中并发送、换 Agent 在新对话继续、选择时开启", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const header = page.locator("header");
    const open = () => page.getByRole("main").locator("button[data-harness]").click();
    const grok = page.getByRole("menuitemradio", { name: /^MacBook · grok\/personal/ });
    const toggle = page.getByRole("region", { name: "其他电脑上的 Agent" }).getByRole("group", { name: "MacBook" }).getByRole("checkbox", { name: "Grok · personal" });
    const openSettings = async () => {
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "Agent", exact: true }).click();
    };

    // 默认关闭。只列支持的，只给只读权限的不能开。
    await openSettings();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByRole("region", { name: "其他电脑上的 Agent" }).getByRole("checkbox")).toHaveCount(3);
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.getByRole("button", { name: "返回", exact: true }).click();

    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await open();
    const group = page.getByRole("group", { name: "其他电脑上的 Agent", exact: true });
    await expect(group.getByRole("menuitemradio")).toHaveCount(3);
    await expect(page.getByRole("menuitemradio", { name: /^MacBook · agy/ })).toHaveCount(0);
    await grok.click();
    await expect(grok).toHaveAttribute("aria-checked", "true");
    await shot(page, "remote-picker");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Grok 5 · MacBook", exact: true })).toBeVisible();
    await send(page, "看一下登录页");
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toBeVisible();
    await expect(page.getByText(/收到：「看一下登录页」/)).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();

    // 换 Agent：发送后在新对话继续。
    await showAll(page);
    await nav.getByText("总结这个项目", { exact: true }).click();
    await open();
    await page.getByRole("menuitemradio", { name: /^MacBook · claude\/personal/ }).click();
    await page.keyboard.press("Escape");
    await send(page, "接着做");
    await expect(page.getByRole("region", { name: "接着“总结这个项目”继续" })).toBeVisible();
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();

    // 关掉后在选择器里点它，先说明再开启，开启后直接选中。
    await openSettings();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await page.getByRole("button", { name: "返回", exact: true }).click();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await open();
    await grok.click();
    const enable = page.getByRole("group", { name: "要先开启 MacBook 上的 Grok" });
    await expect(enable).toContainText("它所在电脑的登录和额度");
    await shot(page, "remote-turn-on");
    await enable.getByRole("button", { name: "开启并使用" }).click();
    await expect(enable).toHaveCount(0);
    await expect(grok).toHaveAttribute("aria-checked", "true");
    await expect(grok).not.toContainText("要先开启");
  });
});
