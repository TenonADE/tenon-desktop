import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { PluginList } from "@tenonade/protocol";
import { startDaemon, stop, tenon, withDesktop, withoutAssistants } from "./desktop";

const settingsFile = (home: string) => join(home, "profile", "settings.json");
const onboarded = (home: string) => JSON.parse(readFileSync(settingsFile(home), "utf8")).onboarded;
const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const toggle = (page: Page, name: string) => page.getByRole("checkbox", { name, exact: true });

/** 没有引导记录的 settings.json，和刚装好、或从旧版本升级时一样。 */
function forget(home: string) {
  mkdirSync(join(home, "profile"), { recursive: true });
  writeFileSync(settingsFile(home), JSON.stringify({ language: "zh", theme: { appearance: "light" } }));
}

/** 各插件开没开，记忆看它是否对所有对话生效。 */
function plugins(home: string) {
  const list = (tenon(home, "plugin", "list") as PluginList).plugins;
  return Object.fromEntries(list.map(({ manifest: { id }, enabled, autoBind }) => [id, autoBind ?? enabled]));
}

async function openSettings(page: Page) {
  await page.keyboard.press("ControlOrMeta+,");
  await expect(page.getByRole("region", { name: "帮助" })).toContainText("重新检测 Agent，查看 Domo 和搭档的介绍。已有设置保持不变。");
  await button(page, "重新打开").click();
  await expect(heading(page, "这台电脑上的 Agent")).toBeFocused();
}

/** 内置插件和一个有模型的模拟 Agent，都是真实 daemon。 */
async function fresh(run: (start: () => Promise<Page>, home: string) => Promise<void>) {
  await withDesktop("onboarding", async (start, home) => {
    const daemon = await startDaemon(home, home, true, true);
    try {
      forget(home);
      await run(start, home);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
}

test("真实 daemon · 新用户首次显示引导，关掉的一项点下一步后生效，建好 Domo 和搭档后进入首页", async () => {
  await fresh(async (start, home) => {
    const before = await start();
    await expect(heading(before, "这台电脑上的 Agent")).toBeFocused();
    expect(onboarded(home)).toBe(false);
    // 主界面没有挂载，快捷键不生效。
    await expect(before.getByRole("navigation")).toHaveCount(0);
    await before.keyboard.press("ControlOrMeta+k");
    await before.keyboard.press("ControlOrMeta+,");
    await expect(before.getByRole("dialog")).toHaveCount(0);
    const steps = before.getByRole("list", { name: "引导步骤" });
    await expect(steps.locator("[aria-current=step]")).toHaveText("Agent");

    // 没走完就退出，下次还会出现。
    const page = await start();
    await button(page, "下一步").click();
    await expect(heading(page, "选择外观和功能")).toBeFocused();
    const names = ["记忆", "提问卡", "系统通知", "文件", "Git", "终端", "用量", "请求"];
    for (const name of names) await expect(toggle(page, name)).toBeChecked();
    await page.getByRole("radio", { name: "薄荷", exact: true }).click();
    await expect(page.getByRole("radio", { name: "薄荷", exact: true })).toBeChecked();
    await toggle(page, "Git").uncheck();
    expect(plugins(home)).toMatchObject({ memory: false, git: true });
    await button(page, "下一步").click();

    await expect(heading(page, "了解 Domo 和搭档")).toBeFocused();
    expect(plugins(home)).toMatchObject({ memory: true, files: true, git: false, terminal: true, usage: true, requests: true });
    // 回去看到的是写入后的现状。
    await button(page, "上一步").click();
    await expect(toggle(page, "Git")).not.toBeChecked();
    await expect(toggle(page, "记忆")).toBeChecked();
    await button(page, "下一步").click();

    const domo = page.getByRole("tabpanel", { name: "新建 Domo" });
    await expect(domo.getByRole("button", { name: "创建 Domo" })).toBeDisabled();
    await domo.getByRole("textbox", { name: "名称" }).fill("产品发布");
    await domo.getByRole("button", { name: "更多设置" }).click();
    await domo.getByRole("textbox", { name: "长期要求" }).fill("周五不发版");
    await domo.getByRole("button", { name: "创建 Domo" }).click();
    await expect(domo.getByRole("status")).toHaveText("已创建“产品发布”可以在侧栏的 Domo 里找到它。");
    await domo.getByRole("button", { name: "新建搭档" }).click();

    const partner = page.getByRole("tabpanel", { name: "新建搭档" });
    const name = partner.getByRole("textbox", { name: "名称" });
    const create = partner.getByRole("button", { name: "创建搭档" });
    await expect(name).toBeFocused();
    await name.fill("润色");
    await expect(partner.getByRole("status")).toHaveText("在对话里输入 @润色 就能委派给它");
    await create.click();
    await expect(partner.getByText("已创建“润色”")).toBeVisible();
    await partner.getByRole("button", { name: "再建一个" }).click();
    await expect(name).toBeFocused();
    await name.fill(" 润色 ");
    await expect(partner.getByText("已有同名的搭档")).toBeVisible();
    await expect(create).toBeDisabled();
    // 切走再回来，填的内容还在。
    await page.getByRole("tab", { name: "新建 Domo" }).click();
    await page.getByRole("tab", { name: "新建搭档" }).click();
    await expect(name).toHaveValue(" 润色 ");
    expect((tenon(home, "partner", "list") as { partners: { name: string }[] }).partners.map((item) => item.name)).toEqual(["润色"]);

    expect(onboarded(home)).toBe(false);
    await button(page, "进入 Tenon").click();
    await expect(box(page)).toBeFocused();
    await expect(page.getByRole("navigation").getByRole("region", { name: "Domo", exact: true }).getByText("产品发布")).toBeVisible();
    await expect.poll(() => onboarded(home)).toBe(true);

    const again = await start();
    await expect(box(again)).toBeFocused();
    await expect(heading(again, "这台电脑上的 Agent")).toHaveCount(0);
    // 从设置重开时显示现状。
    await openSettings(again);
    await button(again, "下一步").click();
    await expect(toggle(again, "Git")).not.toBeChecked();
    for (const item of names.filter((other) => other !== "Git")) await expect(toggle(again, item)).toBeChecked();
    // 关掉记忆只是不再对所有对话生效，插件仍在运行。
    await toggle(again, "记忆").uncheck();
    await button(again, "下一步").click();
    await expect(heading(again, "了解 Domo 和搭档")).toBeFocused();
    const memory = (tenon(home, "plugin", "list") as PluginList).plugins.find(({ manifest }) => manifest.id === "memory");
    expect(memory).toMatchObject({ enabled: true, autoBind: false });
  });
});

test("真实 daemon · 第 2 步退出或返回都不写入，退出后不再显示", async () => {
  await fresh(async (start, home) => {
    const page = await start();
    const initial = plugins(home);
    expect(initial).toMatchObject({ memory: false, files: true });
    await button(page, "下一步").click();
    await toggle(page, "文件").uncheck();
    await button(page, "上一步").click();
    await expect(heading(page, "这台电脑上的 Agent")).toBeFocused();
    await button(page, "下一步").click();
    await expect(toggle(page, "文件")).not.toBeChecked();
    await button(page, "退出引导").click();
    await expect(box(page)).toBeFocused();
    await expect.poll(() => onboarded(home)).toBe(true);
    expect(plugins(home)).toEqual(initial);
    await page.keyboard.press("ControlOrMeta+,");
    await expect(toggle(page, "系统通知")).not.toBeChecked();
    await expect(box(await start())).toBeFocused();
  });
});

test("真实 daemon · 用过旧版本的升级后不显示引导", async () => {
  await fresh(async (start, home) => {
    const page = await start();
    await button(page, "退出引导").click();
    // 收起侧栏会写入 tenon:shell，和旧版本留下的一样。
    await page.keyboard.press("ControlOrMeta+b");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("tenon:shell"))).not.toBeNull();
    await expect.poll(() => onboarded(home)).toBe(true);
    forget(home);
    await expect(box(await start())).toBeFocused();
    expect(onboarded(home)).toBe(true);
  });
});

test("真实 daemon · 后台服务连不上时可以跳过第 2 步，也说明为什么不能创建", async () => {
  await withDesktop("onboarding-offline", async (start, home) => {
    writeFileSync(join(home, "config.json"), "{");
    forget(home);
    const page = await start();
    await expect(page.getByRole("status").filter({ hasText: "后台服务没能启动" })).toBeVisible();
    await button(page, "跳过").click();
    await expect(page.getByText("连上后台服务后可以选择功能")).toBeVisible();
    await button(page, "跳过").click();
    const domo = page.getByRole("tabpanel", { name: "新建 Domo" });
    await domo.getByRole("textbox", { name: "名称" }).fill("发布");
    await expect(domo.getByText("还没连上后台服务，连上后才能创建。")).toBeVisible();
    await expect(button(page, "创建 Domo")).toBeDisabled();
    await button(page, "进入 Tenon").click();
    await expect(page.getByRole("navigation")).toBeVisible();
  });
});

test("模拟 daemon · 从设置重开显示现状，写入失败留在这一步，改过的还在，重试后继续", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await openSettings(page);
    await button(page, "下一步").click();
    await expect(toggle(page, "用量")).toBeChecked();
    await expect(toggle(page, "记忆")).not.toBeChecked();
    // 这台电脑没有的不列。
    await expect(toggle(page, "Git")).toHaveCount(0);
    await toggle(page, "记忆").check();
    await toggle(page, "提问卡").check();
    await page.evaluate(() => {
      const { stringify } = JSON;
      JSON.stringify = (value, ...rest: []) => {
        if (value?.command?.type !== "SetPluginEnabled") return stringify(value, ...rest);
        JSON.stringify = stringify;
        return stringify({ ...value, command: { ...value.command, pluginId: "missing" } });
      };
    });
    await button(page, "下一步").click();
    await expect(page.getByRole("alert").filter({ hasText: "有功能没能改好" })).toBeVisible();
    await expect(heading(page, "选择外观和功能")).toBeVisible();
    await expect(toggle(page, "记忆")).toBeChecked();
    await button(page, "下一步").click();
    await expect(heading(page, "了解 Domo 和搭档")).toBeFocused();
    // 退出后回到设置，刚才的改动已经生效。
    await button(page, "退出引导").click();
    await expect(button(page, "重新打开")).toBeVisible();
    await openSettings(page);
    await button(page, "下一步").click();
    await expect(toggle(page, "记忆")).toBeChecked();
    await expect(toggle(page, "提问卡")).toBeChecked();
  });
});

test("模拟 daemon · 没有能用的 Agent 时说明原因，不能创建，仍可进入", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await withoutAssistants(page);
    await expect(page.getByRole("region", { name: "这台电脑上还没有能用的 Agent" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+,");
    await button(page, "重新打开").click();
    await expect(heading(page, "登录你的 Agent")).toBeFocused();
    await button(page, "跳过").click();
    await button(page, "下一步").click();
    for (const [tab, create] of [["新建 Domo", "创建 Domo"], ["新建搭档", "创建搭档"]] as const) {
      await page.getByRole("tab", { name: tab }).click();
      const panel = page.getByRole("tabpanel", { name: tab });
      await panel.getByRole("textbox", { name: "名称" }).fill("发布");
      await expect(panel.getByText("还没有能用的 Agent。回到第 1 步装好并登录一个，就能创建。")).toBeVisible();
      await expect(panel.getByRole("button", { name: create })).toBeDisabled();
    }
    await button(page, "进入 Tenon").click();
    await expect(page.getByRole("region", { name: "这台电脑上还没有能用的 Agent" })).toBeVisible();
  });
});
