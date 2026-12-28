import { expect, test } from "@playwright/test";
import { agentMore, agentSettings, entries, newAgent, openNewAgent, projectSettings, send, shot, withDesktop } from "./desktop";

test("模拟 daemon · 插件：安装预览、启停、视图和动作、会话绑定、审批卡、唤醒轮", async () => {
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
    const superAgent = plugins.getByRole("listitem", { name: "插件 Domo" });
    const checks = plugins.getByRole("listitem", { name: "插件 Checks" });
    await expect(superAgent).toContainText("运行中");
    await expect(superAgent).toContainText("内置");
    await expect(superAgent.getByRole("checkbox")).toHaveCount(0);
    await expect(superAgent).toContainText("拆任务、委派给 Agent");
    await expect(checks).toContainText("失败");
    await shot(page, "plugins-page");

    await superAgent.getByRole("button", { name: "查看 Domo 的详情" }).click();
    await expect(plugins.getByRole("heading", { name: "Domo" })).toBeVisible();
    await expect(plugins.getByText("内置", { exact: true })).toBeVisible();
    await expect(plugins.getByRole("checkbox", { name: "启用" })).toHaveCount(0);
    await expect(plugins.getByRole("heading", { name: "用途" })).toBeVisible();
    await shot(page, "plugins-view");

    // 任务面板只属于总管，没打开总管时不能从这里打开。
    await expect(plugins.getByRole("button", { name: "任务面板" })).toHaveCount(0);

    // 断线重连后仍能执行动作。断线按钮在侧栏里，先离开插件页。
    const entry = entries(page).getByRole("button", { name: "插件", exact: true });
    await entry.click();
    await page.getByRole("button", { name: "模拟断线" }).click();
    const reconnecting = page.getByRole("status").filter({ hasText: "正在重连" });
    await expect(reconnecting).toBeVisible();
    await expect(reconnecting).toBeHidden();
    await entry.click();
    await superAgent.getByRole("button", { name: "查看 Domo 的详情" }).click();

    // 宿主选择器只列本机任务，动作结果显示在表单里。
    const form = plugins.getByRole("form", { name: "动作 更新策略" });
    await expect(form.getByRole("option", { name: "检查移动端构建" })).toHaveCount(0);
    await expect(form.getByRole("button", { name: "更新策略" })).toBeDisabled();
    await form.getByRole("combobox", { name: "协调会话" }).selectOption({ label: "Domo 协调（唤醒）" });
    await form.getByRole("textbox", { name: "备注" }).fill("只批只读");
    await form.getByRole("button", { name: "更新策略" }).click();
    await expect(form.getByRole("status")).toContainText("先问我 · false · root · 只批只读");
    await plugins.getByRole("button", { name: "返回" }).click();
    await expect(superAgent).toBeVisible();

    // 失败原因和重试。
    await checks.getByRole("button", { name: "查看 Checks 的详情" }).click();
    await expect(plugins.getByRole("heading", { name: "Checks" })).toBeVisible();
    await expect(plugins.getByRole("alert")).toContainText("60 秒内已重启 3 次");
    await expect(plugins.getByRole("checkbox", { name: "移除" })).toHaveCount(0);
    await plugins.getByRole("button", { name: "重试" }).click();
    await expect(plugins.getByText("运行中")).toBeVisible();
    await plugins.getByRole("button", { name: "返回" }).click();
    await expect(checks).toBeVisible();
    await expect(checks.getByRole("checkbox", { name: "启用" })).toBeChecked();

    // 从目录安装：先预览清单、全部贡献和注入量，确认后才安装，装后默认停用。
    await plugins.getByRole("button", { name: "从目录安装…" }).click();
    const preview = page.getByRole("dialog", { name: "安装 Probe？" });
    await expect(preview).toContainText("/Users/demo/plugins/probe");
    await expect(preview).toContainText("给 Agent 的工具 probe_echo");
    await expect(preview).toContainText("动作“回显”");
    await expect(preview).toContainText("面板“最近消息”");
    await expect(preview).toContainText(/每次约多占 \d+ tokens（估算）/);
    await shot(page, "plugins-preview");
    await preview.getByRole("button", { name: "安装" }).click();
    const probe = plugins.getByRole("listitem", { name: "插件 Probe" });
    await expect(probe).toContainText("已停用");
    await probe.getByRole("checkbox", { name: "启用" }).click();
    await expect(probe).toContainText("运行中");
    await page.keyboard.press("Escape");
    await expect(plugins).toBeHidden();

    // 唤醒轮：不是用户气泡；插件错误按分类显示。会话设置里显示绑定。
    await nav.getByText("Domo 协调（唤醒）", { exact: true }).click();
    // 消息流是虚拟列表，等条目真正进入视口再截图。
    await expect(page.getByText("由插件 Domo 唤醒")).toBeInViewport();
    await expect(page.getByText("Check the task ledger for updates.")).toBeVisible();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("插件出错");
    await expect(alert).toContainText("这一轮因插件出错中止了");
    await expect(alert).not.toContainText("插件已退出");
    await alert.getByRole("button", { name: "详情" }).click();
    await expect(alert).toContainText("插件已退出");
    await shot(page, "plugins-wake");
    const session = await agentSettings(page);
    // 总管只能新建，插件列表里没有它自己的开关。
    const more = await agentMore(session);
    await expect(more.getByRole("checkbox", { name: "Domo" })).toHaveCount(0);
    await expect(more.getByRole("listitem").filter({ hasText: "Domo" })).toHaveCount(1);
    await expect(more.getByRole("listitem").filter({ hasText: "Probe" })).toHaveCount(0);
    await more.getByRole("checkbox", { name: "Probe" }).click();
    await expect(more.getByRole("listitem").filter({ hasText: "Probe" })).toHaveCount(1);
    await shot(page, "plugins-session-settings");
    await page.keyboard.press("Escape");

    // 项目可选插件，但不能变成总管。
    const project = await projectSettings(page, "tenon");
    await project.getByRole("checkbox", { name: "Probe" }).click();
    await expect(project.getByRole("checkbox", { name: "Domo" })).toHaveCount(0);
    await project.getByRole("button", { name: "保存" }).click();
    await expect(project).toHaveCount(0);
    await projectSettings(page, "tenon");
    await expect(project.getByRole("checkbox", { name: "Probe" })).toBeChecked();
    await project.getByRole("button", { name: "取消" }).click();
    // 新建总管时自动打开记忆。
    await newAgent(page, "发布检查");
    await send(page, "协调发布前检查");
    await expect(page.getByRole("main").getByText(/收到：「协调发布前检查」/)).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();
    await agentMore(await agentSettings(page));
    await expect(more.getByRole("checkbox", { name: "记忆" })).toBeChecked();
  });
});

test("模拟 daemon · 内置插件：记忆对所有任务生效，给另一台电脑启停插件，旧版电脑不能新建 Domo", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    const plugins = page.getByRole("region", { name: "插件" });
    await entries(page).getByRole("button", { name: "插件", exact: true }).click();
    await plugins.getByRole("button", { name: "查看 记忆 的详情" }).click();
    const everywhere = plugins.getByRole("checkbox", { name: "对所有对话生效" });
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

    // 在插件页里换到 MacBook：内置插件可以启停，安装不行。
    await entries(page).getByRole("button", { name: "插件", exact: true }).click();
    await plugins.getByRole("button", { name: "电脑：本机" }).click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await expect(plugins.getByRole("note")).toContainText("可以在这里启用或停用 MacBook 的内置插件");
    await expect(plugins.getByRole("button", { name: "从目录安装…" })).toHaveCount(0);
    const memory = plugins.getByRole("listitem", { name: "插件 记忆" });
    await memory.getByRole("checkbox", { name: "启用" }).click();
    await expect(memory).toContainText("运行中");
    await shot(page, "plugins-other-computer");
    // 草稿在旧版 MacBook 上时，新建 Domo 自动选仍在显示的本机。
    await entries(page).getByRole("button", { name: "插件", exact: true }).click();
    await page.getByRole("main").getByRole("button", { name: "电脑：本机" }).click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await expect(page.getByRole("main").getByRole("button", { name: "电脑：MacBook" })).toBeVisible();
    const dialog = await openNewAgent(page);
    await expect(dialog.getByRole("button", { name: "电脑：本机" })).toBeVisible();
  });
});
