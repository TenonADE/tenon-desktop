import { expect, test } from "@playwright/test";
import { send, shot, withDesktop } from "./desktop";

test("模拟 daemon · 插件：安装预览、启停与跨机开关、视图和动作、会话绑定与代批、审批卡、唤醒轮", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    // 目录选择框交给系统对话框，这里替成固定的演示目录。
    await electron().evaluate(({ dialog }) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: ["/Users/demo/plugins/probe"] })) as typeof dialog.showOpenDialog;
    });

    // 插件页：运行中、失败待重试，跨机开关默认关闭。
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "设置" });
    const superAgent = settings.getByRole("listitem", { name: "插件 Super agent" });
    const remoteHand = settings.getByRole("listitem", { name: "插件 Remote hand" });
    await expect(superAgent).toContainText("运行中");
    await expect(remoteHand).toContainText("失败");
    await expect(remoteHand.getByRole("alert")).toContainText("60 秒内已重启 3 次");
    await expect(remoteHand.getByRole("checkbox", { name: "跨机通道" })).not.toBeChecked();
    await expect(superAgent.getByRole("checkbox", { name: "跨机通道" })).toHaveCount(0);
    await shot(page, "plugins-page");
    await superAgent.getByRole("button", { name: "展开详情" }).click();
    await expect(superAgent.getByRole("list", { name: "注意力队列 视图" })).toContainText("等你：受托会话运行迁移");
    await shot(page, "plugins-view");

    // 动作表单：枚举、布尔、宿主选择器、文本；结果写回视图。
    const form = superAgent.getByRole("form", { name: "动作 更新策略" });
    await expect(form.getByRole("button", { name: "更新策略" })).toBeDisabled();
    await form.getByRole("combobox", { name: "协调会话" }).selectOption({ label: "Super agent 协调（唤醒）" });
    await form.getByRole("textbox", { name: "备注" }).fill("只批只读");
    await form.getByRole("button", { name: "更新策略" }).click();
    await expect(form.getByRole("status")).toContainText("先问我 · false · root · 只批只读");
    await expect(superAgent.getByRole("list", { name: "注意力队列 视图" })).toContainText("只批只读");

    // 重试、跨机开关先说明再打开。
    await remoteHand.getByRole("button", { name: "重试" }).click();
    await expect(remoteHand).toContainText("运行中");
    await remoteHand.getByRole("checkbox", { name: "跨机通道" }).click();
    const peer = page.getByRole("dialog", { name: "打开 Remote hand 的跨机通道？" });
    await expect(peer).toContainText("对本机的授权须为完全档");
    await peer.getByRole("button", { name: "打开" }).click();
    await expect(remoteHand.getByRole("checkbox", { name: "跨机通道" })).toBeChecked();

    // 从目录安装：先预览清单、全部贡献和注入量，确认后才安装，装后默认停用。
    await settings.getByRole("button", { name: "从目录安装…" }).click();
    const preview = page.getByRole("dialog", { name: "安装 Probe？" });
    await expect(preview).toContainText("/Users/demo/plugins/probe");
    await expect(preview).toContainText("会话工具 probe_echo");
    await expect(preview).toContainText("动作「回显」");
    await expect(preview).toContainText("视图「最近消息」");
    await expect(preview).toContainText(/估算注入约 \d+ tokens/);
    await shot(page, "plugins-preview");
    await preview.getByRole("button", { name: "安装" }).click();
    const probe = settings.getByRole("listitem", { name: "插件 Probe" });
    await expect(probe).toContainText("已停用");
    await probe.getByRole("checkbox", { name: "启用" }).click();
    await expect(probe).toContainText("运行中");
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();

    // 审批卡：插件判断中仍可作答。
    await nav.getByText("受托：运行迁移（代批判断中）").click();
    await expect(page.getByText("Super agent 判断中，你仍可直接作答")).toBeInViewport();
    await shot(page, "plugins-reviewing");
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(page.getByText("已允许（本次）")).toBeVisible();
    await expect(page.getByText("判断中，你仍可直接作答")).toHaveCount(0);

    // 审批卡：由插件代批，显示插件和原因。
    await nav.getByText("受托：读取配置（已代批）").click();
    // 消息流是虚拟列表，等条目真正进入视口再截图。
    await expect(page.getByText("由 Super agent 代批")).toBeInViewport();
    await expect(page.getByText(/只读测试配置，在任务范围内。/)).toBeVisible();
    await shot(page, "plugins-approved");

    // 唤醒轮：不是用户气泡；插件错误按分类显示。会话设置里显示绑定和代批。
    await nav.getByText("Super agent 协调（唤醒）").click();
    await expect(page.getByText("Super agent 唤醒")).toBeInViewport();
    await expect(page.getByText("请判断子会话读取测试配置的审批 a1。")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("插件出错：插件已退出");
    await shot(page, "plugins-wake");
    await page.locator("header").getByRole("button", { name: "会话设置" }).click();
    const session = page.getByRole("dialog", { name: "会话设置" });
    await expect(session.getByRole("checkbox", { name: "绑定 Super agent" })).toBeChecked();
    await expect(session.getByRole("checkbox", { name: "代批" })).toBeChecked();
    await expect(session).toContainText("plugin:super-agent · approve");
    await session.getByRole("checkbox", { name: "绑定 Probe" }).click();
    await expect(session).toContainText("plugin:probe · probe_echo");
    await shot(page, "plugins-session-settings");
    await session.getByRole("checkbox", { name: "绑定 Super agent" }).click();
    await expect(session.getByRole("checkbox", { name: "代批" })).toHaveCount(0);
    await expect(session).not.toContainText("plugin:super-agent");
    await page.keyboard.press("Escape");

    // 新会话可选绑定，代批默认关闭。
    await page.getByRole("button", { name: "新会话" }).click();
    await page.getByRole("button", { name: "插件", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Super agent" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "插件 · 1" })).toBeVisible();
    await send(page, "协调发布前检查");
    await expect(page.getByText(/收到：「协调发布前检查」/)).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();
    await page.locator("header").getByRole("button", { name: "会话设置" }).click();
    await expect(session.getByRole("checkbox", { name: "绑定 Super agent" })).toBeChecked();
    await expect(session.getByRole("checkbox", { name: "代批" })).not.toBeChecked();
  });
});
