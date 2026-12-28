import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ListRuntimesResult } from "@tenonade/protocol";
import { agentMore, agentSettings, collaboration, createAgent, entries, newAgent, openNewAgent, pickManaged, projectSettings, send, sessions, shot, tenon } from "./desktop";

test("真实 daemon · 关闭委派和记忆后，按标题和 ID 引用原话、回复并跳回来源", async () => {
  await collaboration(async (page, home) => {
    tenon(home, "delegation", "tools", "off");
    const box = page.getByRole("textbox", { name: "消息" });
    await send(page, "登录重构");
    await expect(page.getByRole("main").getByText("完成：登录重构", { exact: true })).toBeVisible();
    const old = sessions(home)[0]!;
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await box.fill("参考@登录");
    const option = page.getByRole("option", { name: /登录重构/ });
    await expect(option).toBeVisible();
    await box.press("Enter");
    await expect(box).toHaveValue("参考@登录重构 ");
    await page.getByRole("button", { name: "移除引用 登录重构" }).click();
    await expect(box).not.toHaveValue(/登录重构/);
    await box.fill("帮我回复 @" + old.id);
    await expect(option).toBeVisible();
    await shot(page, "collaboration-mention");
    await option.click();
    await box.press("Enter");
    await expect(page.getByRole("main").getByText("完成：读到 完成：登录重构", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "@登录重构", exact: true }).click();
    await expect(page.getByText("按第二个方案继续", { exact: true })).toBeVisible();
    await expect(page.getByRole("main").getByText("完成：已按回复继续", { exact: true })).toBeVisible();
    const from = page.getByRole("button", { name: "来自“帮我回复 @登录重构”" });
    await expect(from).toBeInViewport();
    await shot(page, "collaboration-reply");
    await from.click();
    await expect(page.locator("header")).toContainText("帮我回复 @登录重构");
    expect(sessions(home)).toHaveLength(2);
  });
});

async function openMemory(page: Page) {
  await entries(page).getByRole("button", { name: "插件", exact: true }).click();
  await page.getByRole("button", { name: "查看 记忆 的详情" }).click();
  const plugins = page.getByRole("region", { name: "插件" });
  return { plugins, enabled: plugins.getByRole("checkbox", { name: "启用" }), everywhere: plugins.getByRole("checkbox", { name: "对所有对话生效" }) };
}

test("真实 daemon · 记忆对所有任务生效：不用单独打开，Domo 用自己的私有记忆", async () => {
  await collaboration(async (page, home) => {
    const { plugins, enabled, everywhere } = await openMemory(page);
    await expect(plugins.getByText("内置", { exact: true })).toBeVisible();
    await expect(plugins.getByRole("button", { name: "移除" })).toHaveCount(0);
    await expect(enabled).not.toBeChecked();
    await expect(everywhere).toBeDisabled();
    await enabled.click();
    await expect(plugins.getByText("运行中")).toBeVisible();
    await expect(everywhere).not.toBeChecked();
    await everywhere.click();
    await expect(everywhere).toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await send(page, "记录构建命令");
    await expect(page.getByRole("main").getByText("完成：已记录")).toBeVisible();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await send(page, "读取构建命令");
    await expect(page.getByRole("main").getByText("完成：pnpm build")).toBeVisible();
    expect(sessions(home).every((s) => !s.plugins?.length)).toBe(true);
    expect(readdirSync(join(home, "sample"))).toEqual([]);
    const settings = await projectSettings(page, "sample");
    await expect(settings).toContainText("已对所有对话生效");
    await expect(settings.getByRole("checkbox", { name: "记忆" })).toBeChecked();
    await expect(settings.getByRole("checkbox", { name: "记忆" })).toBeDisabled();
    await settings.getByRole("button", { name: "取消" }).click();

    await newAgent(page, "发布");
    await send(page, "读取构建命令");
    await expect(page.getByRole("main").getByText("完成：没有记忆")).toBeVisible();
    await openMemory(page);
    await enabled.click();
    await expect(plugins.getByText("已停用")).toBeVisible();
    await expect(everywhere).not.toBeChecked();
  });
});

test("真实 daemon · 记忆按项目打开：已有对话也能用，别的项目不受影响；Domo 自动打开，增减负责项目时保留", async () => {
  await collaboration(async (page, home) => {
    // 在项目设置里打开，没启用的插件一并启用，之前就有的对话从下一轮起可用。
    await send(page, "先看看项目");
    await expect(page.getByRole("main").getByText("完成：先看看项目")).toBeVisible();
    let dialog = await projectSettings(page, "sample");
    const memory = () => dialog.getByRole("checkbox", { name: "记忆" });
    await expect(memory()).not.toBeChecked();
    await memory().click();
    await dialog.getByRole("button", { name: "保存" }).click();
    await expect(dialog).toHaveCount(0);
    await send(page, "记录构建命令");
    await expect(page.getByRole("main").getByText("完成：已记录")).toBeVisible();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await send(page, "读取构建命令");
    await expect(page.getByRole("main").getByText("完成：pnpm build")).toBeVisible();
    expect(sessions(home).every((s) => !s.plugins?.length)).toBe(true);
    dialog = await projectSettings(page, "website");
    await expect(memory()).not.toBeChecked();
    await dialog.getByRole("button", { name: "取消" }).click();

    const form = await openNewAgent(page);
    await pickManaged(page, form, "sample", "website");
    await expect(form.getByRole("button", { name: "sample 等 2 个项目" })).toBeVisible();
    await shot(page, "collaboration-managed");
    await createAgent(page, form, "发布");
    await send(page, "列出负责项目");
    await expect(page.getByRole("main").getByText("完成：sample、website")).toBeVisible();
    const settings = await agentSettings(page);
    const bound = (await agentMore(settings)).getByRole("checkbox", { name: "记忆" });
    await expect(bound).toBeChecked();
    const managed = settings.getByRole("list", { name: "负责项目" }).getByRole("listitem");
    await expect(managed).toHaveText(["sample", "website"]);
    await settings.getByRole("button", { name: "不再负责 website" }).click();
    await expect(managed).toHaveText(["sample"]);
    await expect(bound).toBeChecked();
    await page.keyboard.press("Escape");
    const agent = sessions(home).find((s) => s.title === "发布");
    expect(agent!.plugins!.map((p) => p.pluginId)).toEqual(["super-agent", "memory"]);
    expect(agent!.plugins![0]!.projectIds).toHaveLength(1);

    // 第二个总管有自己的记忆。
    await newAgent(page, "反馈", ["sample"]);
    await send(page, "读取构建命令");
    await expect(page.getByRole("main").getByText("完成：没有记忆")).toBeVisible();

    // 没有改成对所有对话生效。
    const { enabled, everywhere } = await openMemory(page);
    await expect(enabled).toBeChecked();
    await expect(everywhere).not.toBeChecked();
  });
});

test("真实 daemon · auto 派 Pi 的三种选择和本会话许可", async () => {
  await collaboration(async (page, home) => {
    const runtime = (tenon(home, "runtime", "list") as ListRuntimesResult).runtimes.find((r) => r.harness === "pi")!;
    await page.getByRole("button", { name: "自动", exact: true }).click();
    await page.getByRole("menuitemradio", { name: /^自动/ }).click();
    await send(page, "核对项目");
    await expect(page.getByRole("main").getByText("完成：核对项目")).toBeVisible();
    const parent = sessions(home)[0]!;
    expect(parent.config.permissionMode).toBe("auto");
    const delegate = (task: string) => tenon(home, "delegate", "--from", parent.id, "--task", task, "--runtime", runtime.id, "--notify", "none");
    const action = (name: string) => page.getByRole("button", { name, exact: true });
    expect(delegate("拒绝任务").state).toBe("queued");
    await expect(action("本对话允许")).toBeInViewport();
    await expect(page.getByText("当前对话为“自动”。创建 Pi 任务需要“完全访问”。")).toBeVisible();
    await shot(page, "collaboration-permission");
    await action("拒绝").click();
    await expect(action("拒绝")).toHaveCount(0);
    expect(sessions(home)).toHaveLength(1);
    expect(delegate("首次委派").state).toBe("queued");
    await action("本次允许").click();
    await expect(action("委派给 Pi").filter({ hasText: "首次委派" })).toContainText("已完成");
    expect(delegate("本会话许可").state).toBe("queued");
    await action("本对话允许").click();
    await expect(action("委派给 Pi").filter({ hasText: "本会话许可" })).toContainText("已完成");
    expect(delegate("不再询问").childSessionId).toBeTruthy();
    await expect(action("本对话允许")).toHaveCount(0);
    expect(sessions(home).find((s) => s.id === parent.id)?.config.permissionMode).toBe("auto");
  });
});

test("真实 daemon · 图标栏的“任务”：回到上次的位置，包括 Domo 和草稿，没有任务时也有反应", async () => {
  await collaboration(async (page) => {
    const tasks = entries(page).getByRole("button", { name: "对话", exact: true });
    const fresh = entries(page).getByRole("button", { name: "新对话", exact: true });
    const plugins = entries(page).getByRole("button", { name: "插件", exact: true });
    const nav = page.getByRole("navigation");
    const box = page.getByRole("textbox", { name: "消息" });

    // 一个任务都没有：从整页回到新任务，已经在新任务时收起或展开侧栏。
    await plugins.click();
    await expect(plugins).toHaveAttribute("aria-current", "true");
    await tasks.click();
    await expect(fresh).toHaveAttribute("aria-current", "true");
    await tasks.click();
    await expect(nav).toBeHidden();
    await tasks.click();
    await expect(nav).toBeVisible();

    // 刚建好、还没说话的 Domo 也是上次的位置，没发出的话还在。
    await newAgent(page, "发布", ["sample"]);
    await box.fill("列出负责项目");
    await plugins.click();
    await tasks.click();
    await expect(page.locator("header")).toContainText("发布");
    await expect(box).toHaveText("列出负责项目");

    // 只有总管时，“任务”回到这个总管。
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(page.getByRole("main").getByText("完成：sample")).toBeVisible();
    const group = nav.getByRole("region", { name: "Domo", exact: true });
    await expect(group.getByRole("listitem")).toHaveCount(1);
    await fresh.click();
    await tasks.click();
    await expect(page.locator("header")).toContainText("发布");

    await fresh.click();
    await send(page, "先看看项目");
    await expect(page.getByRole("main").getByText("完成：先看看项目")).toBeVisible();
    await expect(group.getByRole("button", { name: "先看看项目" })).toHaveCount(0);
    await group.getByRole("button", { name: "发布" }).first().click();
    await plugins.click();
    await plugins.click();
    await expect(page.locator("header")).toContainText("发布");
    await expect(tasks).toHaveAttribute("aria-current", "true");
  });
});
