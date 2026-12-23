import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { send, shot, tenon, withDesktop } from "./desktop";

const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const menu = (page: Page) => page.getByRole("listbox", { name: "命令" });
const lookup = (page: Page) => page.getByRole("listbox", { name: "引用任务或文件" });
const nav = (page: Page) => page.getByRole("navigation").first();
const project = (page: Page, computer: string, name: string) =>
  nav(page).getByRole("group", { name: computer, exact: true }).getByRole("heading", { name: `项目 ${name}` });

async function removeFrom(page: Page, computer: string, name: string) {
  await project(page, computer, name).hover();
  await nav(page).getByRole("group", { name: computer, exact: true }).getByRole("button", { name: `“${name}”项目的更多操作` }).click();
}

test("模拟 daemon · / 命令：新任务和任务里都能列出，过滤、键盘选择、填入、收起，Tenon 命令直接执行", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    // 新任务还没有会话，也能列出助手的命令。
    await box(page).fill("/");
    await expect(menu(page).getByRole("group", { name: "Claude 自带" }).getByRole("option")).toHaveCount(2);
    await expect(menu(page).getByRole("group", { name: "技能" }).getByRole("option", { name: /release-notes/ })).toContainText("<version>");
    await expect(menu(page).getByRole("group", { name: "Tenon" })).toHaveCount(0);
    await shot(page, "commands-new-task");

    // 按说明也能找到；Esc 收起后文字留着。
    await box(page).fill("/outdated");
    await expect(menu(page).getByRole("option")).toHaveText([/tidy-docs/]);
    await box(page).press("Escape");
    await expect(menu(page)).toBeHidden();
    await expect(box(page)).toHaveValue("/outdated");

    // 上下选择，Tab 填入后焦点还在输入框。
    await box(page).fill("/re");
    await expect(menu(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await box(page).press("ArrowDown");
    await box(page).press("Tab");
    await expect(box(page)).toHaveValue("/release-notes ");
    await expect(box(page)).toBeFocused();
    await expect(menu(page)).toBeHidden();

    // 路径和句子里的 / 不弹菜单，组字时的回车不选。
    for (const text of ["/usr/bin", "/usr", "看看 /re", "src/app"]) {
      await box(page).fill(text);
      await expect(menu(page)).toBeHidden();
    }
    await box(page).fill("/com");
    await expect(menu(page)).toBeVisible();
    await box(page).evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
    await expect(box(page)).toHaveValue("/com");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("/compact ");

    // Codex 的技能换成它自己的写法。
    await nav(page).getByText("运行测试", { exact: true }).click();
    await box(page).fill("/tidy");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("$tidy-docs ");
    // 光标在下一帧才放到末尾，马上换文字会接在后面。
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

    // 换助手打开任务设置，新任务回首页，都不发消息。
    await box(page).fill("/");
    await expect(menu(page).getByRole("group", { name: "Tenon" }).getByRole("option")).toHaveText([/^\/new/, /^\/handoff/]);
    await shot(page, "commands-task");
    await box(page).fill("/handoff");
    await box(page).press("Enter");
    const settings = page.getByRole("dialog", { name: "任务设置" });
    await expect(settings).toContainText("换助手继续");
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
    await expect(box(page)).toHaveValue("");
    await box(page).fill("/new");
    await box(page).press("Enter");
    await expect(page.getByRole("button", { name: "tenon", exact: true }).last()).toBeVisible();
    await expect(box(page)).toHaveValue("/compact ");

    // 进行中：/ 命令排队，/stop 停止这一轮。
    await box(page).fill("");
    await send(page, "先看一眼");
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();
    await box(page).fill("/compact 保留结论");
    await expect(page.getByRole("button", { name: "排队", exact: true })).toBeVisible();
    await box(page).fill("/stop");
    await box(page).press("Enter");
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeHidden();
    await expect(box(page)).toHaveValue("");
  });
});

test("模拟 daemon · @ 同时找任务和文件，选中文件填入相对路径；其他电脑上列那台电脑的命令", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await box(page).fill("@");
    await expect(lookup(page).getByRole("group", { name: "任务", exact: true }).getByRole("option")).toHaveCount(5);
    await expect(lookup(page).getByRole("group", { name: "MacBook 上的任务 · 只能读取" }).getByRole("option")).toHaveCount(2);
    await expect(lookup(page).getByRole("group", { name: "文件" }).getByRole("option")).toHaveCount(6);
    await shot(page, "commands-files");
    await box(page).fill("看看 @client");
    await expect(lookup(page).getByRole("option")).toHaveCount(2);
    await box(page).press("ArrowDown");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("看看 src/lib/client.test.ts ");
    await expect(lookup(page)).toBeHidden();
    await box(page).fill("看看 @没有这个");
    await expect(page.getByText("没有匹配的任务或文件")).toBeVisible();

    await nav(page).getByText("检查移动端构建", { exact: true }).click();
    await box(page).fill("/");
    await expect(menu(page).getByRole("group", { name: "技能" }).getByRole("option")).toHaveCount(2);
    await expect(menu(page).getByRole("group", { name: /自带$/ })).toHaveCount(0);
    // 任务查自己的工作目录，新任务查登记的目录。
    await box(page).fill("@mobile.yml");
    await expect(lookup(page).getByRole("option")).toHaveText(["mobile.ymlci/"]);
    await box(page).fill("");
  });
});

test("模拟 daemon · 查找没返回时回车不发送，Esc 后或查完没有结果可以发送，光标移开就收起", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await nav(page).getByText("运行测试", { exact: true }).click();
    await box(page).fill("看看 @client");
    await expect(lookup(page).getByRole("option")).toHaveCount(2);
    // 光标离开查找词就收起，移回来重新查找。
    await box(page).press("Home");
    await expect(lookup(page)).toBeHidden();
    await box(page).press("End");
    await expect(lookup(page).getByRole("option")).toHaveCount(2);
    await box(page).press("ArrowDown");
    await expect(lookup(page).getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");

    // 停住计时器，查找一直等在防抖里。
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000);
    await box(page).fill("看看 @zzz");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("看看 @zzz");
    await expect(page.getByRole("status").filter({ hasText: "正在查找" })).toBeVisible();
    await box(page).press("Escape");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("");
    await box(page).fill("再看 @zzz");
    await page.clock.resume();
    await expect(page.getByText("没有匹配的任务或文件")).toBeVisible();
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("");

    // 命令还没列出来时同样拦下，列出后再按就填入。
    await nav(page).getByText("检查移动端构建", { exact: true }).click();
    await page.clock.pauseAt(Date.now() + 120_000);
    await box(page).fill("/tidy");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("/tidy");
    await expect(page.getByText("正在读取助手的命令…")).toBeVisible();
    await page.clock.resume();
    await expect(menu(page).getByRole("option")).toHaveCount(1);
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("$tidy-docs ");
  });
});

test("模拟 daemon · 移除项目：说明不删文件，进行中的拒绝，其他电脑同样可用，打开着的任务回首页", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    // 同一仓库的两个工作树各自修改和移除；主工作树里有任务在等。
    await removeFrom(page, "本机", "tenon");
    await expect(page.getByRole("menuitem")).toHaveText(["tenon 的名称和图标", "tenon-ui 的名称和图标", "移除 tenon", "移除 tenon-ui"]);
    await page.getByRole("menuitem", { name: "移除 tenon", exact: true }).click();
    const busy = page.getByRole("dialog", { name: "移除项目“tenon”？" });
    await expect(busy).toContainText("不会删除文件夹里的任何文件");
    await busy.getByRole("button", { name: "移除项目" }).click();
    await expect(busy.getByRole("alert")).toContainText("还在进行中，或在等你处理");
    await shot(page, "project-remove-busy");
    await busy.getByRole("button", { name: "取消" }).click();

    // 先处理完 MacBook 上等着的任务，再移除它的项目。
    await nav(page).getByText("受托：真机安装测试", { exact: true }).click();
    await page.getByRole("button", { name: /^拒绝/ }).click();
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeHidden();
    await removeFrom(page, "MacBook", "mobile");
    await page.getByRole("menuitem", { name: "移除项目" }).click();
    const dialog = page.getByRole("dialog", { name: "移除项目“mobile”？" });
    await dialog.getByRole("button", { name: "移除项目" }).click();
    await expect(dialog).toBeHidden();
    await expect(project(page, "MacBook", "mobile")).toHaveCount(0);
    await expect(nav(page).getByText("检查移动端构建", { exact: true })).toHaveCount(0);
    // 正打开着其中的任务，回到首页。
    await expect(page.getByRole("region", { name: "接着做" })).toBeVisible();
  });
});

test("真实 daemon · 找文件遵守 .gitignore；命令行移除项目后侧栏立即更新，重新添加恢复任务", async () => {
  await withDesktop("commands", async (start, home) => {
    const root = join(home, "sample");
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "build"));
    writeFileSync(join(root, ".gitignore"), "build/\n");
    writeFileSync(join(root, "src", "widget.ts"), "");
    writeFileSync(join(root, "build", "widget.js"), "");
    const added = tenon(home, "project", "add", root);
    const page = await start();
    await expect(project(page, "本机", "sample")).toBeVisible();
    await box(page).fill("@widget");
    await expect(lookup(page).getByRole("option")).toHaveText(["widget.tssrc/"]);
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("src/widget.ts ");
    // 查找失败按没有结果处理，不会一直停在查找中。
    renameSync(root, root + "-moved");
    await box(page).fill("@widge");
    await expect(page.getByText("没有匹配的任务或文件")).toBeVisible();
    renameSync(root + "-moved", root);

    const { runtimes } = tenon(home, "runtime", "list");
    tenon(home, "session", "create", "--project", added.id, "--runtime", runtimes[0].id, "--title", "留着的任务");
    await expect(nav(page).getByText("留着的任务", { exact: true })).toBeVisible();
    tenon(home, "project", "remove", added.id);
    await expect(project(page, "本机", "sample")).toHaveCount(0);
    await expect(nav(page).getByText("留着的任务", { exact: true })).toHaveCount(0);
    tenon(home, "project", "add", root);
    await expect(nav(page).getByText("留着的任务", { exact: true })).toBeVisible();

    // 总管的工作目录不能移除，它负责的其他项目可以，先说明会缩小负责范围。
    tenon(home, "plugin", "enable", "super-agent");
    const other = join(home, "other");
    mkdirSync(other);
    const managed = tenon(home, "project", "add", other);
    const agent = tenon(home, "session", "create", "--project", added.id, "--runtime", runtimes[0].id, "--title", "盯发布",
      "--plugin", "super-agent", "--managed-project", managed.id);
    await expect(nav(page).getByText("盯发布", { exact: true })).toBeVisible();
    await removeFrom(page, "本机", "sample");
    await page.getByRole("menuitem", { name: "移除项目" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "移除项目" }).click();
    await expect(page.getByRole("alert")).toContainText("这是总管“盯发布”的工作目录");
    await shot(page, "project-remove-agent");
    await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
    await removeFrom(page, "本机", "other");
    await page.getByRole("menuitem", { name: "移除项目" }).click();
    await expect(page.getByRole("dialog")).toContainText("总管 盯发布 将不再负责这个项目");
    await expect(page.getByRole("dialog")).toHaveCSS("opacity", "1");
    await shot(page, "project-remove-managed");
    await page.getByRole("dialog").getByRole("button", { name: "移除项目" }).click();
    await expect(project(page, "本机", "other")).toHaveCount(0);

    tenon(home, "session", "archive", agent.id);
    await removeFrom(page, "本机", "sample");
    await page.getByRole("menuitem", { name: "移除项目" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "移除项目" }).click();
    await expect(project(page, "本机", "sample")).toHaveCount(0);
    expect(tenon(home, "project", "list").projects.filter((item: { id: string }) => item.id === added.id)).toEqual([]);
  });
});
