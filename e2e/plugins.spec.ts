import { expect, test } from "@playwright/test";
import { send, shot, withDesktop } from "./desktop";

test("模拟 daemon · 插件：安装预览、启停与跨机开关、视图和动作、会话绑定、审批卡、唤醒轮", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    // 目录选择框交给系统对话框，这里替成固定的演示目录。
    await electron().evaluate(({ dialog }) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: ["/Users/demo/plugins/probe"] })) as typeof dialog.showOpenDialog;
    });

    // 插件页：列表两列卡片，运行中、失败待重试；点卡片进详情。
    await page.getByRole("group", { name: "主要入口" }).getByRole("button", { name: "插件", exact: true }).click();
    const plugins = page.getByRole("region", { name: "插件" });
    const superAgent = plugins.getByRole("listitem", { name: "插件 Super agent" });
    const remoteHand = plugins.getByRole("listitem", { name: "插件 Remote hand" });
    await expect(superAgent).toContainText("运行中");
    await expect(superAgent).toContainText("拆任务、派给助手");
    await expect(remoteHand).toContainText("失败");
    await shot(page, "plugins-page");

    await superAgent.getByRole("button", { name: "查看 Super agent 的详情" }).click();
    await expect(plugins.getByRole("heading", { name: "Super agent" })).toBeVisible();
    await expect(plugins.getByRole("heading", { name: "用途" })).toBeVisible();
    await shot(page, "plugins-view");

    // 从详情打开面板，列表项可以跳到对应的任务。
    const open = plugins.getByRole("button", { name: "注意力队列" });
    await open.click();
    const queue = page.getByRole("complementary", { name: "右侧边栏" }).getByRole("list", { name: "注意力队列" });
    await expect(queue).toContainText("等你：受托会话运行迁移");
    await queue.getByRole("button", { name: /等你/ }).click();
    await expect(page.locator("header").getByRole("button", { name: "任务设置" })).toBeVisible();
    await page.getByRole("button", { name: "后退" }).click();
    await expect(queue).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Backslash");
    await page.getByRole("group", { name: "主要入口" }).getByRole("button", { name: "插件", exact: true }).click();
    await superAgent.getByRole("button", { name: "查看 Super agent 的详情" }).click();

    // 断线重连后仍能执行动作。
    await page.getByRole("button", { name: "模拟断线" }).click();
    const reconnecting = page.getByRole("status").filter({ hasText: "正在重连" });
    await expect(reconnecting).toBeVisible();
    await expect(reconnecting).toBeHidden();

    // 宿主选择器只列本机任务，动作结果显示在表单里，面板随之更新。
    const form = plugins.getByRole("form", { name: "动作 更新策略" });
    await expect(form.getByRole("option", { name: "检查移动端构建" })).toHaveCount(0);
    await expect(form.getByRole("button", { name: "更新策略" })).toBeDisabled();
    await form.getByRole("combobox", { name: "协调会话" }).selectOption({ label: "Super agent 协调（唤醒）" });
    await form.getByRole("textbox", { name: "备注" }).fill("只批只读");
    await form.getByRole("button", { name: "更新策略" }).click();
    await expect(form.getByRole("status")).toContainText("先问我 · false · root · 只批只读");
    await open.click();
    await expect(queue).toContainText("只批只读");
    await page.keyboard.press("ControlOrMeta+Backslash");
    await page.getByRole("group", { name: "主要入口" }).getByRole("button", { name: "插件", exact: true }).click();
    await superAgent.getByRole("button", { name: "查看 Super agent 的详情" }).click();
    await plugins.getByRole("button", { name: "返回" }).click();
    await expect(superAgent).toBeVisible();

    // 失败原因和重试、跨机开关先说明再打开。
    await remoteHand.getByRole("button", { name: "查看 Remote hand 的详情" }).click();
    await expect(plugins.getByRole("heading", { name: "Remote hand" })).toBeVisible();
    await expect(plugins.getByRole("alert")).toContainText("60 秒内已重启 3 次");
    await expect(plugins.getByRole("checkbox", { name: "跨电脑通道" })).not.toBeChecked();
    await expect(plugins.getByRole("checkbox", { name: "移除" })).toHaveCount(0);
    await plugins.getByRole("button", { name: "重试" }).click();
    await expect(plugins.getByText("运行中")).toBeVisible();
    await plugins.getByRole("checkbox", { name: "跨电脑通道" }).click();
    const peer = page.getByRole("dialog", { name: "打开 Remote hand 的跨电脑通道？" });
    await expect(peer).toContainText("对本机的授权须为完全档");
    await peer.getByRole("button", { name: "打开" }).click();
    await expect(plugins.getByRole("checkbox", { name: "跨电脑通道" })).toBeChecked();
    await plugins.getByRole("button", { name: "返回" }).click();
    await expect(remoteHand).toBeVisible();
    await expect(remoteHand.getByRole("checkbox", { name: "启用" })).toBeChecked();

    // 从目录安装：先预览清单、全部贡献和注入量，确认后才安装，装后默认停用。
    await plugins.getByRole("button", { name: "从目录安装…" }).click();
    const preview = page.getByRole("dialog", { name: "安装 Probe？" });
    await expect(preview).toContainText("/Users/demo/plugins/probe");
    await expect(preview).toContainText("任务工具 probe_echo");
    await expect(preview).toContainText("动作「回显」");
    await expect(preview).toContainText("面板「最近消息」");
    await expect(preview).toContainText(/估算附加内容约 \d+ tokens/);
    await shot(page, "plugins-preview");
    await preview.getByRole("button", { name: "安装" }).click();
    const probe = plugins.getByRole("listitem", { name: "插件 Probe" });
    await expect(probe).toContainText("已停用");
    await probe.getByRole("checkbox", { name: "启用" }).click();
    await expect(probe).toContainText("运行中");
    await page.keyboard.press("Escape");
    await expect(plugins).toBeHidden();

    // 唤醒轮：不是用户气泡；插件错误按分类显示。会话设置里显示绑定。
    await nav.getByText("Super agent 协调（唤醒）", { exact: true }).click();
    // 消息流是虚拟列表，等条目真正进入视口再截图。
    await expect(page.getByText("由插件 Super agent 唤醒")).toBeInViewport();
    await expect(page.getByText("Check the task ledger for updates.")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("插件出错：插件已退出");
    await shot(page, "plugins-wake");
    await page.locator("header").getByRole("button", { name: "任务设置" }).click();
    const session = page.getByRole("dialog", { name: "任务设置" });
    await expect(session.getByRole("checkbox", { name: "绑定 Super agent" })).toBeChecked();
    await expect(session).toContainText("plugin:super-agent · task");
    await session.getByRole("checkbox", { name: "绑定 Probe" }).click();
    await expect(session).toContainText("plugin:probe · probe_echo");
    await shot(page, "plugins-session-settings");
    await session.getByRole("checkbox", { name: "绑定 Super agent" }).click();
    await expect(session).not.toContainText("plugin:super-agent");
    await page.keyboard.press("Escape");

    // 新会话可选绑定。
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await page.getByRole("main").getByRole("button", { name: "插件", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Super agent" }).click();
    await page.keyboard.press("Escape");
    // 总管自动打开记忆，不能在这里取消。
    await expect(page.getByRole("button", { name: "插件 · 2" })).toBeVisible();
    await page.getByRole("button", { name: "插件 · 2" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Memory" })).toBeChecked();
    await expect(page.getByRole("menuitemcheckbox", { name: "Memory" })).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await shot(page, "plugins-agent-memory");
    await page.keyboard.press("Escape");
    await send(page, "协调发布前检查");
    await expect(page.getByText(/收到：「协调发布前检查」/)).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();
    await page.locator("header").getByRole("button", { name: "任务设置" }).click();
    await expect(session.getByRole("checkbox", { name: "绑定 Super agent" })).toBeChecked();
    await expect(session.getByRole("checkbox", { name: "绑定 Memory" })).toBeChecked();
  });
});

test("模拟 daemon · 内置插件：记忆对所有任务生效，给另一台电脑启停插件和启用总管", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    const entries = page.getByRole("group", { name: "主要入口" });
    const plugins = page.getByRole("region", { name: "插件" });
    await entries.getByRole("button", { name: "插件", exact: true }).click();
    await plugins.getByRole("button", { name: "查看 Memory 的详情" }).click();
    const everywhere = plugins.getByRole("checkbox", { name: "对所有任务生效" });
    await expect(everywhere).toBeDisabled();
    await plugins.getByRole("checkbox", { name: "启用" }).click();
    await expect(everywhere).toBeEnabled();
    await expect(everywhere).not.toBeChecked();
    await everywhere.click();
    await expect(everywhere).toBeChecked();
    await shot(page, "plugins-memory");
    // 停用后复位，下次启用仍只对单独打开的任务生效。
    await plugins.getByRole("checkbox", { name: "启用" }).click();
    await expect(everywhere).not.toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    // 换到 MacBook：内置插件可以启停，安装不行；总管没启用时入口显示“启用”。
    await page.getByRole("button", { name: "电脑：本机" }).click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await expect(entries.getByRole("button", { name: "启用总管" })).toBeVisible();
    await entries.getByRole("button", { name: "插件", exact: true }).click();
    await expect(plugins.getByRole("note")).toContainText("可以在这里启用或停用 MacBook 的内置插件");
    await expect(plugins.getByRole("button", { name: "从目录安装…" })).toHaveCount(0);
    const memory = plugins.getByRole("listitem", { name: "插件 Memory" });
    await memory.getByRole("checkbox", { name: "启用" }).click();
    await expect(memory).toContainText("运行中");
    await shot(page, "plugins-other-computer");
    await entries.getByRole("button", { name: "启用总管" }).click();
    await expect(page.getByRole("heading", { name: "想让总管盯哪件事？" })).toBeVisible();
    await expect(entries.getByRole("button", { name: "新建总管" })).toBeVisible();
  });
});
