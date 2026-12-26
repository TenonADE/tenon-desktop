import { expect, test } from "@playwright/test";
import { chooseOption, mockOnline, send, shot, showAll, withDesktop } from "./desktop";

// 模拟 daemon 协商了 remoteRun：远端 Run 只按协议模拟目标，不连另一台机器。
test("模拟 daemon · 其他电脑上的 Runtime、镜像会话、按机器分段、交接与唤醒轮 token", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const header = page.locator("header");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();

    // 新会话：同一菜单里另列其他电脑上的 Runtime，只读档的不能选。
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    const project = page.getByRole("dialog", { name: "项目" }).getByRole("option");
    await page.getByRole("main").getByRole("button", { name: "tenon", exact: true }).click();
    await project.filter({ hasText: "无项目" }).click();
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    await expect(page.getByRole("menu")).toContainText("其他电脑上的助手 · 镜像");
    await expect(page.getByRole("menuitemradio", { name: /^lab · codex\/personal/ })).toHaveAttribute("aria-disabled", "true");
    const target = page.getByRole("menuitemradio", { name: /^MacBook · codex\/personal/ });
    // 两边都没启用 Remote hand：原地说明，点了才启用，启用后直接选中。
    await expect(target).toContainText("要先启用 Remote hand");
    await target.click();
    const enable = page.getByRole("group", { name: "要先启用 Remote hand" });
    await expect(enable).toContainText("还没启用：本机、MacBook");
    await shot(page, "remote-enable");
    await enable.getByRole("button", { name: "在两台电脑上启用" }).click();
    await expect(enable).toHaveCount(0);
    await expect(target).toHaveAttribute("aria-checked", "true");
    await expect(target).toContainText("镜像 · remote-hand · 完全权限");
    await shot(page, "remote-new-session");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Codex · MacBook · 镜像" })).toBeVisible();
    // 其他电脑上的助手不支持“无项目”：项目留空，等用户选。
    await page.getByRole("main").getByRole("button", { name: "选择项目", exact: true }).click();
    await project.filter({ hasText: "tenon" }).first().click();
    await send(page, "在 MacBook 上看一下登录页");
    await expect(header.getByText("在 MacBook 上运行 · 镜像")).toBeVisible();
    await expect(page.getByText(/收到：「在 MacBook 上看一下登录页」/)).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();

    // 镜像会话：标题旁标明电脑；准备和钩子是插件活动行；写回失败按插件错误显示。
    await showAll(page);
    await nav.getByText("镜像：修复登录页暗色样式").click();
    await expect(header.getByText("在 MacBook 上运行 · 镜像")).toBeVisible();
    await expect(page.getByText("以下在 MacBook 上运行")).toBeVisible();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("插件出错");
    await expect(alert).toContainText("这一轮因插件出错中止了");
    await expect(alert).not.toContainText("remote-hand · turn.ending");
    await alert.getByRole("button", { name: "详情" }).click();
    await expect(alert).toContainText("remote-hand · turn.ending: 写回冲突");
    await expect(page.getByText("Remote hand · 准备工作文件夹 · 已完成 · 镜像就绪")).toBeVisible();
    await shot(page, "remote-mirror-title");

    // 交接历史：每段标出运行的机器。
    await nav.getByText("交接：本机 → MacBook → 本机").click();
    await expect(page.getByText("以下在 MacBook 上运行")).toBeVisible();
    // 消息流是虚拟列表，等条目真正进入视口再截图。
    await expect(page.getByText("以下回到本机运行")).toBeInViewport();
    await expect(page.getByText("31 个测试全部通过。")).toBeInViewport();
    await expect(header.getByText("上运行 · 镜像")).toHaveCount(0);
    await shot(page, "remote-handoff-history");

    // 交接：在输入框选本机的助手，发送后在新对话里回到本机。
    await nav.getByText("镜像：修复登录页暗色样式").click();
    await page.getByRole("main").locator("button[data-harness]").click();
    await page.getByRole("menuitemradio", { name: /^codex\/personal/ }).click();
    await page.keyboard.press("Escape");
    await expect(header.getByText("在 MacBook 上运行 · 镜像")).toBeVisible();
    await send(page, "在本机接着改");
    await expect(page.getByRole("region", { name: "接着「镜像：修复登录页暗色样式」继续" })).toBeVisible();
    await expect(header.getByText("上运行 · 镜像")).toHaveCount(0);
    await page.getByRole("button", { name: "停止" }).click();

    // 唤醒轮：显示本轮 token。
    await nav.getByText("Domo 协调（唤醒 token）").click();
    await expect(page.getByText("这一轮输入 3.4k · 输出 150 token")).toBeInViewport();
    await shot(page, "remote-wake-tokens");
  });
});

test("模拟 daemon · 英文深色：Domo 换助手时原地启用 Remote hand，另一台离线时说明去哪启用", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await mockOnline(page, "MacBook", false);
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
    await page.getByRole("button", { name: "Appearance" }).click();
    await page.getByRole("radio", { name: "Dark" }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await showAll(page);
    await nav.getByText("Domo 协调（唤醒 token）").click();
    const open = page.locator("header").getByRole("button", { name: "Domo settings" });
    await open.click();
    const settings = page.getByRole("region", { name: "Domo settings" });
    const pick = async () => {
      await settings.getByRole("button", { name: "Choose target" }).click();
      await page.getByRole("menuitemradio", { name: /^MacBook · codex\/personal/ }).click();
    };
    const enable = settings.getByRole("group", { name: "Enable Remote hand first" });
    await pick();
    await expect(enable).toContainText("Can't enable it for MacBook from here");
    await expect(enable.getByRole("button")).toHaveCount(0);
    await shot(page, "remote-handoff-offline-en-dark");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "More actions for MacBook" }).click();
    await page.getByRole("menuitem", { name: "Go online" }).click();
    await open.click();
    await pick();
    await expect(enable).toContainText("Not enabled yet: 本机, MacBook");
    await shot(page, "remote-handoff-enable-en-dark");
    await enable.getByRole("button", { name: "Enable on both computers" }).click();
    await expect(enable).toHaveCount(0);
    // 启用不等于交接，再选一次才换过去。
    await expect(settings).not.toContainText("running on MacBook");
    await pick();
    await expect(settings).toContainText("running on MacBook");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Plugins", exact: true }).click();
    const plugins = page.getByRole("region", { name: "Plugins" });
    await plugins.getByRole("button", { name: "View details for Memory" }).click();
    await plugins.getByRole("checkbox", { name: "Enable" }).click();
    await expect(plugins.getByRole("checkbox", { name: "Use in all chats" })).toBeEnabled();
    await shot(page, "plugins-memory-en-dark");
  });
});

test("模拟 daemon · 其他电脑上的助手：设置里开启、新建对话选中并发送、换助手在新对话继续、选择时开启", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const header = page.locator("header");
    const open = () => page.getByRole("main").locator("button[data-harness]").click();
    const grok = page.getByRole("menuitemradio", { name: /^MacBook · grok\/personal/ });
    const toggle = page.getByRole("region", { name: "其他电脑上的助手" }).getByRole("group", { name: "MacBook" }).getByRole("checkbox", { name: "Grok · personal" });
    const openSettings = async () => {
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "助手", exact: true }).click();
    };

    // 默认关闭。只列支持的，只能用镜像的和都不支持的不在这里。
    await openSettings();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByRole("region", { name: "其他电脑上的助手" }).getByRole("checkbox")).toHaveCount(2);
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.getByRole("button", { name: "返回", exact: true }).click();

    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await open();
    const group = page.getByRole("group", { name: "其他电脑上的助手", exact: true });
    await expect(group.getByRole("menuitemradio")).toHaveCount(2);
    await expect(page.getByRole("group", { name: "其他电脑上的助手 · 镜像" }).getByRole("menuitemradio")).toHaveCount(2);
    await expect(page.getByRole("menuitemradio", { name: /^MacBook · agy/ })).toHaveCount(0);
    await grok.click();
    await expect(grok).toHaveAttribute("aria-checked", "true");
    await shot(page, "remote-picker");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Grok · MacBook", exact: true })).toBeVisible();
    await send(page, "看一下登录页");
    await expect(header.getByText("在 MacBook 上运行", { exact: true })).toBeVisible();
    await expect(page.getByText(/收到：「看一下登录页」/)).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();

    // 换助手：发送后在新对话继续。
    await showAll(page);
    await nav.getByText("总结这个项目", { exact: true }).click();
    await open();
    await page.getByRole("menuitemradio", { name: /^MacBook · claude\/personal/ }).click();
    await page.keyboard.press("Escape");
    await send(page, "接着做");
    await expect(page.getByRole("region", { name: "接着「总结这个项目」继续" })).toBeVisible();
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
