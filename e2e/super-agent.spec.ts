import { expect, test, type Locator, type Page } from "@playwright/test";
import { agentSettings, chooseOption, collaboration, createAgent, newAgent, observe, openNewAgent, pickManaged, send, sessions, shot, tenon, withDesktop } from "./desktop";

const approval = (page: Page) => page.getByRole("combobox", { name: "子任务审批" });
const role = (page: Page) => page.getByRole("textbox", { name: "角色说明" });
const save = (page: Page) => page.getByRole("region", { name: "角色说明" }).getByRole("button", { name: "保存" });
const conversation = (page: Page) => page.getByRole("textbox", { name: "消息" });
/** 这个 App 所在电脑的标识。 */
const localMark = (at: Locator) => at.getByRole("img", { name: "本机", exact: true });

/** 在全局设置里开关“总管审批”，再回到总管的对话。 */
async function setGlobal(page: Page, on: boolean) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("region", { name: "设置", exact: true });
  await page.getByRole("button", { name: "Domo 与交办" }).click();
  const toggle = settings.getByRole("checkbox", { name: "Domo 审批" });
  // 只有本机一台电脑，不用选。
  await expect(page.getByRole("combobox", { name: "设置哪台电脑" })).toHaveCount(0);
  await expect(toggle).toBeChecked({ checked: !on });
  await toggle.click();
  await expect(toggle).toBeChecked({ checked: on });
  await page.keyboard.press("Escape");
}

test("真实 daemon · 单个 Domo 的子任务审批：全局开时单独关、全局关时单独开、恢复跟随", async () => {
  await collaboration(async (page, home) => {
    await newAgent(page, "发布", ["sample"], "启用 Domo");
    await send(page, "列出负责项目");
    await expect(page.getByRole("main").getByText("完成：sample")).toBeVisible();
    const own = () => sessions(home)[0]!.superAgentSettings?.agentApproval;
    // 审批工具只在生效的开关打开时提供，用附加内容明细核对实际效果。
    const tool = (await agentSettings(page)).getByRole("listitem").filter({ hasText: /· approve$|· approve\d/ });
    const selected = approval(page).locator("option:checked");

    await expect(selected).toHaveText("跟随全局（现在开启）");
    await expect(tool).toHaveCount(1);
    await approval(page).selectOption({ label: "关闭" });
    await expect(tool).toHaveCount(0);
    expect(own()).toBe(false);
    await page.keyboard.press("Escape");

    await setGlobal(page, false);
    await agentSettings(page);
    await expect(selected).toHaveText("关闭");
    await approval(page).selectOption({ label: "开启" });
    await expect(tool).toHaveCount(1);
    expect(own()).toBe(true);

    await approval(page).selectOption("follow");
    await expect(selected).toHaveText("跟随全局（现在关闭）");
    await expect(tool).toHaveCount(0);
    expect(own()).toBeUndefined();
    await expect(page.getByRole("region", { name: "权限" })).toContainText("由你选“本次允许”或“本对话允许”");

    // 命令行改了，页面跟着变。
    tenon(home, "session", "super-agent", sessions(home)[0]!.id, "--agent-approval", "on");
    await expect(selected).toHaveText("开启");
  });
});

test("真实 daemon · 角色说明：未保存离开不丢，原文保存，重启后仍在，清空后不再注入", async () => {
  test.setTimeout(120_000);
  await collaboration(async (first, home, start) => {
    let page = first;
    await newAgent(page, "发布", ["sample"], "启用 Domo");
    await send(page, "列出负责项目");
    await expect(page.getByRole("main").getByText("完成：sample")).toBeVisible();
    const saved = () => sessions(home)[0]!.superAgentSettings?.roleInstructions;
    const text = "  你负责发布 🚀\n\n合并前先跑完整测试 👩🏽‍💻\n";

    await agentSettings(page);
    await expect(role(page)).toHaveValue("");
    await expect(page.getByText("0 / 4000")).toBeVisible();
    await expect(save(page)).toBeDisabled();
    await role(page).fill(text);
    await expect(page.getByText(`${[...text].length} / 4000`)).toBeVisible();
    await page.keyboard.press("Escape");
    const left = page.getByRole("dialog").filter({ hasText: "角色说明还没保存" });
    await expect(left).toBeVisible();
    expect(saved()).toBeUndefined();
    await shot(page, "super-agent-unsaved");
    await left.getByRole("button", { name: "回去" }).click();
    await expect(role(page)).toHaveValue(text);
    await expect(page.getByText("有修改还没保存")).toBeVisible();

    // 没点保存就重启，写的内容也还在。
    page = await start();
    await page.getByRole("navigation").getByRole("button", { name: /^发布/ }).first().click();
    await agentSettings(page);
    await expect(role(page)).toHaveValue(text);
    expect(saved()).toBeUndefined();

    // 没存成：说明原因和现在实际保存的内容，写的内容留着。
    await page.evaluate(() => {
      const post = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (this: MessagePort, line: string) {
        if (typeof line === "string" && line.includes('"SetSuperAgentSettings"')) {
          MessagePort.prototype.postMessage = post;
          line = line.replace(/"sessionId":"[^"]+"/, '"sessionId":"missing"');
        }
        post.call(this, line, {});
      };
    });
    await save(page).click();
    await expect(page.getByRole("alert")).toContainText("没能保存，你写的内容还在");
    await expect(page.getByRole("alert")).toContainText("现在保存的仍是空白");
    await expect(role(page)).toHaveValue(text);
    await save(page).click();
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(saved()).toBe(text);
    await expect(page.getByRole("listitem").filter({ hasText: "roleInstructions" })).toContainText(String(Math.ceil([...text].length / 4)));
    await page.keyboard.press("Escape");
    await expect(page.getByText("角色说明还没保存")).toHaveCount(0);

    page = await start();
    await page.getByRole("navigation").getByRole("button", { name: /^发布/ }).first().click();
    await agentSettings(page);
    await expect(role(page)).toHaveValue(text);
    await expect(page.getByText("有修改还没保存")).toHaveCount(0);

    // 按 Unicode 码点计数，一个表情算一个。
    await role(page).fill("🚀".repeat(4001));
    await expect(page.getByText("4001 / 4000 · 超出 1 个字")).toBeVisible();
    await expect(save(page)).toBeDisabled();
    await role(page).fill("🚀".repeat(4000));
    await save(page).click();
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    expect(saved()).toBe("🚀".repeat(4000));

    await role(page).fill(" \n ");
    await save(page).click();
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    await expect(role(page)).toHaveValue("");
    expect(saved()).toBeUndefined();
    await expect(page.getByRole("listitem").filter({ hasText: "roleInstructions" })).toHaveCount(0);
  });
});

test("模拟 daemon · Domo 设置页：侧栏保留，返回后滚动位置和草稿不变，普通任务仍是弹窗", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const header = page.locator("header");
    await page.setViewportSize({ width: 1000, height: 560 });
    await nav.getByText("Domo：跟进导出功能").click();
    const feed = page.locator(".tn-feed > *").first();
    await expect(page.getByRole("main").getByText("测试补完了，等你确认后合并。周五前不发布。")).toBeInViewport();
    await feed.hover();
    await page.mouse.wheel(0, -160);
    await expect(page.getByRole("button", { name: /^回到底部/ })).toBeEnabled();
    await conversation(page).fill("还没发出去的话");
    await page.waitForTimeout(600);
    const before = await feed.evaluate((node) => node.scrollTop);
    expect(before).toBeGreaterThan(0);

    const view = await agentSettings(page);
    await expect(nav.getByText("Domo：跟进导出功能")).toBeVisible();
    await expect(conversation(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "后退", exact: true })).toHaveCount(0);
    for (const name of ["基本", "负责项目", "权限", "记忆与插件"]) await expect(view.getByRole("region", { name })).toBeVisible();
    await expect(view.getByRole("checkbox", { name: "tenon", exact: true })).toBeChecked();
    await expect(view.getByRole("checkbox", { name: "tenon", exact: true })).toBeEnabled();
    // 所在电脑、换 Agent 和本机项目分组都带本机标识，其他电脑不带。
    await expect(localMark(view.getByRole("region", { name: "基本" }))).toHaveCount(2);
    const projects = view.getByRole("region", { name: "负责项目" });
    await expect(localMark(projects.getByRole("group", { name: "本机", exact: true }))).toBeVisible();
    await expect(localMark(projects.getByRole("group", { name: "MacBook", exact: true }))).toHaveCount(0);
    await view.getByRole("button", { name: "返回" }).click();
    await expect(view).toHaveCount(0);
    expect(await feed.evaluate((node) => node.scrollTop)).toBe(before);
    await expect(conversation(page)).toHaveValue("还没发出去的话");
    await agentSettings(page);
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);
    expect(await feed.evaluate((node) => node.scrollTop)).toBe(before);

    // /handoff 对总管打开同一页，能换 Agent。
    await conversation(page).fill("/handoff");
    await conversation(page).press("Enter");
    await expect(view.getByRole("button", { name: "选择目标" })).toBeVisible();

    // 改名：回车保存，Esc 还原且不离开。
    const name = view.getByRole("textbox", { name: "名称" });
    await name.fill("导出负责人");
    await name.press("Enter");
    await expect(nav.getByText("导出负责人")).toBeVisible();
    await name.fill("不要这个");
    await name.press("Escape");
    await expect(name).toHaveValue("导出负责人");

    // 放行方式和对话里的是同一项。
    await view.getByRole("region", { name: "权限" }).getByRole("button", { name: /^(跟随|每一步|改文件|让 Agent)/ }).click();
    await page.getByRole("menuitemradio", { name: /^改文件不用问/ }).click();
    await expect(view.getByRole("button", { name: "改文件不用问" })).toBeVisible();

    // 跳到全局的自动整理，后退回到设置页。
    await view.getByRole("button", { name: "去设置" }).click();
    await expect(page.getByRole("region", { name: "Domo 自动整理对话" })).toBeInViewport();
    await page.keyboard.press("ControlOrMeta+[");
    await expect(view).toBeVisible();

    // 立即整理用现有功能，整理后仍在设置页。
    await view.getByRole("button", { name: "立即整理" }).click();
    await expect(view.getByRole("button", { name: "立即整理" })).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(page.getByText("较早的对话已整理").last()).toBeVisible();

    // 一轮进行中：能改的照常改，不能改的说明原因。
    await send(page, "再看一眼");
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();
    await agentSettings(page);
    await expect(view.getByRole("checkbox", { name: "使用 Memory" })).toBeDisabled();
    await expect(view.getByRole("checkbox", { name: "允许 Agent 交办任务" })).toBeDisabled();
    await expect(view.getByText("这一轮结束后才能换 Agent 继续")).toBeVisible();
    await expect(view.getByText("等这次回复结束后再整理")).toBeVisible();
    await approval(page).selectOption("off");
    await expect(approval(page)).toHaveValue("off");
    // 盖在下面的审批卡不接按键：回车不会批准，Esc 只是返回。
    await view.getByRole("heading", { name: "Domo 设置" }).click();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();

    // 普通任务仍是弹窗。
    await nav.getByText("查看测试配置").click();
    await expect(header.getByRole("button", { name: "Domo 设置" })).toHaveCount(0);
    await header.getByRole("button", { name: "对话设置" }).click();
    const dialog = page.getByRole("dialog", { name: "对话设置" });
    await expect(dialog).toContainText("能否继续交办可以");
    await expect(dialog.getByRole("checkbox", { name: "使用 Memory" })).toBeVisible();
    await expect(dialog).not.toContainText("角色说明");
    await shot(page, "super-agent-regular-dialog");
  });
});

test("模拟 daemon · 新建 Domo：不预选项目，取消不留下，旧版电脑置灰并提示更新", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const agents = page.locator("nav").first().getByRole("region", { name: "Domo", exact: true }).getByRole("listitem");
    await expect(agents.filter({ hasText: "Domo：跟进导出功能" })).toBeVisible();
    const before = await agents.count();
    let dialog = await openNewAgent(page);
    const create = dialog.getByRole("button", { name: "创建", exact: true });
    await expect(dialog.getByRole("button", { name: "未选择" })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "名称" })).toBeFocused();
    await expect(create).toBeDisabled();
    await dialog.getByRole("button", { name: "电脑：本机" }).click();
    const old = page.getByRole("menuitemradio", { name: /MacBook/ });
    await expect(old).toHaveAttribute("aria-disabled", "true");
    await expect(old).toContainText("需要更新");
    await shot(page, "super-agent-new-outdated");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await dialog.getByRole("textbox", { name: "名称" }).fill("   ");
    await expect(create).toBeDisabled();
    await dialog.getByRole("textbox", { name: "名称" }).fill("不要了");
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(agents).toHaveCount(before);
    await expect(page.getByRole("navigation").getByText("不要了")).toHaveCount(0);

    await page.getByRole("navigation").getByText("查看测试配置").click();
    dialog = await openNewAgent(page);
    // 上次填的不留。
    await expect(dialog.getByRole("textbox", { name: "名称" })).toHaveValue("");
    // 正看着 tenon 的任务，也不选中它。
    await expect(dialog.getByRole("button", { name: "未选择" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // 命令面板打开同一个弹窗。一个项目都不选也能建，设置里不列出 Domo 自己的文件夹。
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").fill("新建 Domo");
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "未选择" })).toBeVisible();
    await createAgent(page, dialog, "用户反馈");
    await expect(agents).toHaveCount(before + 1);
    const view = await agentSettings(page);
    for (const box of await view.getByRole("region", { name: "负责项目" }).getByRole("checkbox").all()) await expect(box).not.toBeChecked();
  });
});

test("模拟 daemon · 新建 Domo：Agent 和模型在同一弹窗选择，返回保留表单", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const form = await openNewAgent(page);
    await form.getByRole("textbox", { name: "名称" }).fill("发布计划");
    await pickManaged(page, form, "tenon");
    await form.getByRole("button", { name: /^角色说明/ }).click();
    await role(page).fill("负责发布计划");
    await form.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Agent 和模型", exact: true });
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(form).toBeHidden();
    const search = picker.getByRole("combobox", { name: "找模型" });
    await expect(search).toBeFocused();
    await expect(picker.getByRole("option", { name: /跟随默认/ })).toHaveText(/^跟随默认\s*现在用 Opus 5.6$/);
    await picker.getByRole("menuitemradio", { name: "codex/personal", exact: true }).click();
    await search.fill("gpt-6.3-astra");
    await expect(picker.getByRole("option")).toHaveCount(1);
    await search.press("Enter");
    await search.clear();
    const models = picker.getByRole("listbox", { name: "模型" });
    const selected = models.getByRole("option", { name: "GPT 6.3 Astra", exact: true, selected: true });
    await models.getByRole("option", { name: "GPT 6.2 Sol", exact: true }).hover();
    await expect(selected).toBeInViewport({ ratio: 1 });
    await expect(models.getByRole("option", { name: /跟随默认/ })).toBeInViewport({ ratio: 1 });
    await expect(selected).toHaveClass(/bg-selected/);
    await chooseOption(page, picker.getByRole("combobox", { name: "思考深度" }), "Persistent");
    const speed = picker.getByRole("radiogroup", { name: "速度" });
    await expect(speed).toBeVisible();
    await shot(page, "new-agent-picker-light");
    await page.evaluate(async () => {
      await window.tenon!.setTheme({ appearance: "dark" });
      document.documentElement.dataset.size = "large";
    });
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(true);
    await expect(speed).toBeVisible();
    expect(await speed.getByRole("radio", { name: "Standard", exact: true }).evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
    await shot(page, "new-agent-picker-dark-large");
    await page.keyboard.press("Escape");
    const summary = form.getByRole("button", { name: "GPT 6.3 Astra · Persistent", exact: true });
    await expect(summary).toBeFocused();
    await expect(form.getByRole("textbox", { name: "名称" })).toHaveValue("发布计划");
    await expect(form.getByRole("button", { name: "tenon", exact: true })).toBeVisible();
    await expect(role(page)).toHaveValue("负责发布计划");
    await summary.click();
    await picker.getByRole("button", { name: "返回", exact: true }).click();
    await expect(summary).toBeFocused();
    await createAgent(page, form, "发布计划");
    await expect(page.getByRole("main").getByRole("button", { name: "GPT 6.3 Astra · Persistent", exact: true })).toBeVisible();
  });
});

test("模拟 daemon · 新建 Domo 的弹窗截图：中英文、深浅色", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("navigation").getByText("查看测试配置").click();
    const dialog = await openNewAgent(page);
    await dialog.getByRole("textbox", { name: "名称" }).fill("发布");
    const theme = async (appearance: "light" | "dark") => {
      await page.evaluate((value) => window.tenon!.setTheme({ appearance: value }), appearance);
      await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(appearance === "dark");
      await page.waitForTimeout(250);
    };
    for (const appearance of ["light", "dark"] as const) {
      await theme(appearance);
      await shot(page, `new-agent-${appearance}`);
    }
    await dialog.getByRole("button", { name: /^角色说明/ }).click();
    await dialog.getByRole("textbox", { name: "角色说明" }).fill("你负责发布。\n合并前先跑完整测试，周五不发版。");
    for (const appearance of ["dark", "light"] as const) {
      await theme(appearance);
      await shot(page, `new-agent-role-${appearance}`);
    }
  });
});

test("真实 daemon · 新建 Domo：建好不发消息，名字不变，角色说明从第一句话起生效；没建成时内容保留，没存上时留作草稿", async () => {
  await collaboration(async (page, home) => {
    await observe(page);
    const fail = (type: string, from: RegExp, to: string) => page.evaluate(([marker, source, value]) => {
      const post = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (this: MessagePort, line: string) {
        if (typeof line === "string" && line.includes(marker!)) {
          MessagePort.prototype.postMessage = post;
          line = line.replace(new RegExp(source!), value!);
        }
        post.call(this, line, {});
      };
    }, [`"type":"${type}"`, from.source, to]);
    let dialog = await openNewAgent(page, "启用 Domo");
    const fill = async (name: string, text: string) => {
      await dialog.getByRole("textbox", { name: "名称" }).fill(name);
      await dialog.getByRole("button", { name: /^角色说明/ }).click();
      await dialog.getByRole("textbox", { name: "角色说明" }).fill(text);
    };
    await fill("发布", "你负责发布");
    await fail("CreateSession", /"runtimeId":"[^"]+"/, '"runtimeId":"missing"');
    await dialog.getByRole("button", { name: "创建", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("没能创建");
    await expect(dialog.getByRole("textbox", { name: "名称" })).toHaveValue("发布");
    await expect(dialog.getByRole("textbox", { name: "角色说明" })).toHaveValue("你负责发布");
    expect(sessions(home)).toHaveLength(0);
    await shot(page, "new-agent-failed");

    await createAgent(page, dialog, "发布");
    const [agent] = sessions(home);
    expect(agent).toMatchObject({ title: "发布", titleSource: "user", superAgentSettings: { roleInstructions: "你负责发布", avatar: { type: "builtin" } } });
    const turns = () => page.evaluate(() => window.received.flatMap((event) => event.type === "TurnStarted" ? [event.turn.text] : []));
    expect(await turns()).toEqual([]);
    const row = page.getByRole("navigation").getByRole("region", { name: "Domo", exact: true }).getByRole("listitem");
    await expect(row).toContainText("发布");
    await shot(page, "new-agent-empty");
    await send(page, "列出负责项目");
    await expect(page.getByRole("main").getByText(/^完成：/)).toBeVisible();
    expect(await turns()).toEqual(["列出负责项目"]);
    await expect(row).toContainText("发布");
    expect(sessions(home)[0]).toMatchObject({ title: "发布", titleSource: "user" });

    dialog = await openNewAgent(page);
    await fill("反馈", "你负责反馈");
    await fail("SetSuperAgentSettings", /"sessionId":"[^"]+"/, '"sessionId":"missing"');
    await createAgent(page, dialog, "反馈");
    await expect(page.getByText("角色说明留在 Domo 设置里")).toHaveCount(1);
    await agentSettings(page);
    await expect(role(page)).toHaveValue("你负责反馈");
    await expect(page.getByText("有修改还没保存")).toBeVisible();
    await save(page).click();
    await expect.poll(() => sessions(home).find((item) => item.title === "反馈")!.superAgentSettings?.roleInstructions).toBe("你负责反馈");
  });
});

test("模拟 daemon · 旧版电脑上的 Domo：角色说明和子任务审批提示更新，不能开话题，其余照常可用", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("navigation").getByText("Domo：移动端").click();
    await expect(page.locator("header").getByRole("button", { name: "Domo 设置" })).toBeVisible();
    await expect(page.locator("header").getByRole("button", { name: "开话题" })).toHaveCount(0);
    const view = await agentSettings(page);
    await expect(view.getByText("这台电脑上的 Tenon 版本较旧，还不支持这项设置")).toHaveCount(3);
    await expect(role(page)).toBeDisabled();
    await expect(localMark(view.getByRole("region", { name: "基本" }))).toHaveCount(0);
    await expect(approval(page)).toBeDisabled();
    await view.getByRole("textbox", { name: "名称" }).fill("移动端 Domo");
    await view.getByRole("textbox", { name: "名称" }).press("Enter");
    await expect(page.getByRole("navigation").getByText("移动端 Domo")).toBeVisible();
    await expect(view.getByRole("checkbox", { name: "自动放行" })).toBeEnabled();
    await shot(page, "super-agent-outdated");
  });
});

test("模拟 daemon · Domo 设置页截图：中英文、深浅色、窄窗口", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await page.setViewportSize({ width: 1280, height: 1500 });
    const open = async (language: "zh" | "en", dark: boolean) => {
      await page.getByRole("button", { name: /^(设置|Settings)$/ }).click();
      await page.getByRole("button", { name: /^(通用|General)$/ }).click();
      await chooseOption(page, page.getByRole("combobox", { name: /^(语言|Language)$/ }), language === "zh" ? "中文" : "English");
      await page.getByRole("button", { name: /^(外观|Appearance)$/ }).click();
      await page.getByRole("radio", { name: dark ? /^(深色|Dark)$/ : /^(浅色|Light)$/ }).click();
      await page.keyboard.press("Escape");
      await nav.getByText("Domo：跟进导出功能").click();
      await page.locator("header").getByRole("button", { name: /^Domo (设置|settings)$/ }).click();
      await expect(page.getByRole("heading", { name: /^Domo (设置|settings)$/ })).toBeVisible();
      await expect(page.getByRole("listitem").filter({ hasText: "plugin:super-agent" }).first()).toBeVisible();
    };
    await open("zh", false);
    await role(page).fill("你负责导出功能。\n合并前先跑完整测试，周五不发版。🚀");
    await save(page).click();
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    await shot(page, "super-agent-zh-light");
    await open("zh", true);
    await shot(page, "super-agent-zh-dark");
    await open("en", false);
    await shot(page, "super-agent-en-light");
    await open("en", true);
    await shot(page, "super-agent-en-dark");
    await page.setViewportSize({ width: 760, height: 900 });
    await shot(page, "super-agent-en-dark-narrow");
    await open("zh", false);
    await expect(page.getByRole("region", { name: "权限" }).getByText("跟随 Agent")).toBeVisible();
    await shot(page, "super-agent-zh-light-narrow");
    await page.getByRole("region", { name: "记忆与插件" }).scrollIntoViewIfNeeded();
    await shot(page, "super-agent-zh-light-narrow-bottom");
  });
});
