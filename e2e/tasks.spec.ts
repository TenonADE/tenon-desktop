import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult } from "@tenonade/protocol";
import { pickSub, send, shot, showAll, showActivity, taskById, tenon, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const row = (page: Page, title: string) => nav(page).getByRole("button", { name: title }).first();
const group = (page: Page, name: string) => nav(page).locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) });
const menuButton = (page: Page, title: string) => nav(page).getByRole("button", { name: `“${title}”的更多操作`, exact: true });
const choose = async (page: Page, title: string, item: string) => {
  await row(page, title).hover();
  await menuButton(page, title).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
  // 菜单关完再做下一步：关闭动画里它还会把焦点收回自己的按钮。
  await expect(page.getByRole("menu")).toHaveCount(0);
};
/** 代替系统的选文件夹窗口。 */
const pickFolder = (electron: ElectronApplication, path: string) => electron.evaluate(({ dialog }, folder) => {
  dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
}, path);

const TASK = "总结这个项目（分叉）";

test("模拟 daemon · 任务菜单：改名、置顶、归档和撤销、已归档里恢复", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await showAll(page);
    await expect(row(page, TASK)).toBeVisible();

    // 右键打开同一个菜单，Esc 取消改名。
    await row(page, TASK).click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["改名", "置顶", "稍后提醒", "对话分组", "归档"]);
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await shot(page, "tasks-menu");
    await page.getByRole("menuitem", { name: "改名" }).click();
    const input = nav(page).getByRole("textbox", { name: "对话名称" });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(TASK);
    await input.fill("不保存");
    await input.press("Escape");
    await expect(input).toBeHidden();
    await expect(row(page, TASK)).toBeVisible();

    // 空白不保存；键盘打开菜单，回车保存。
    await choose(page, TASK, "改名");
    await input.fill("   ");
    await input.press("Enter");
    await expect(row(page, TASK)).toBeVisible();
    await menuButton(page, TASK).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "改名" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await page.keyboard.type("登录改版");
    await page.keyboard.press("Enter");
    await expect(row(page, "登录改版")).toBeVisible();

    // 失焦保存。
    await choose(page, "登录改版", "改名");
    await input.fill("登录页改版");
    await page.getByRole("main").click();
    await expect(row(page, "登录页改版")).toBeVisible();

    await row(page, "登录页改版").hover();
    await menuButton(page, "登录页改版").click();
    await page.getByRole("menuitem", { name: "置顶", exact: true }).click();
    await pickSub(page, page.getByRole("menuitemcheckbox", { name: "全局" }));
    await expect(row(page, "登录页改版")).toBeVisible();
    await expect(group(page, "项目 tenon").getByRole("button", { name: "登录页改版" })).toHaveCount(0);
    await shot(page, "tasks-pinned");

    // 归档正打开着的任务回首页，撤销后回到它。
    await row(page, "登录页改版").click();
    await expect(page.locator("header")).toContainText("登录页改版");
    await choose(page, "登录页改版", "归档");
    await expect(row(page, "登录页改版")).toHaveCount(0);
    await expect(page.locator("header")).not.toContainText("登录页改版");
    await shot(page, "tasks-archived-toast");
    await page.getByRole("button", { name: "撤销" }).click();
    await expect(row(page, "登录页改版")).toBeVisible();
    await expect(page.locator("header")).toContainText("登录页改版");

    // 进行中的任务归档被拒绝。
    await choose(page, "设计 token 明暗主题", "归档");
    await expect(page.getByText("还在进行中，先停下再归档")).toBeVisible();

    await choose(page, "登录页改版", "归档");
    await expect(row(page, "登录页改版")).toHaveCount(0);
    await nav(page).getByRole("button", { name: "已归档", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "已归档", exact: true });
    await dialog.getByRole("textbox").fill("没有这个");
    await expect(dialog.getByText("没有找到")).toBeVisible();
    await dialog.getByRole("textbox").fill("登录页改版");
    await expect(dialog.getByRole("listitem")).toContainText("tenon");
    await expect(dialog).toHaveCSS("opacity", "1");
    await shot(page, "tasks-archived-dialog");

    // 打开查看不会把它放回侧栏，恢复后才回来。
    await dialog.getByRole("button", { name: "登录页改版", exact: false }).first().click();
    await expect(page.locator("header")).toContainText("登录页改版");
    await expect(row(page, "登录页改版")).toHaveCount(0);
    await nav(page).getByRole("button", { name: "已归档", exact: true }).click();
    await dialog.getByRole("button", { name: "恢复“登录页改版”" }).click();
    await expect(dialog.getByRole("listitem").filter({ hasText: "登录页改版" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(row(page, "登录页改版")).toBeVisible();
    await expect(group(page, "项目 tenon").getByRole("button", { name: "登录页改版" })).toHaveCount(0);

    // 活动视图用同一个菜单，置顶也在前面。
    await showActivity(page);
    await expect(group(page, "置顶").getByRole("button", { name: /^登录页改版/ })).toBeVisible();
    await choose(page, "登录页改版", "改名");
    await nav(page).getByRole("textbox", { name: "对话名称" }).press("Escape");
  });
});

test("模拟 daemon · 三个添加项目入口，选中后成为新任务的项目", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    const page = await start();
    await showAll(page);
    await expect(row(page, TASK)).toBeVisible();
    const picker = (name: string) => page.getByRole("main").getByRole("button", { name, exact: true });

    await pickFolder(electron(), join(home, "from-sidebar"));
    await row(page, TASK).click();
    await page.getByRole("button", { name: "在 本机 上添加项目" }).click();
    await expect(picker("from-sidebar")).toBeVisible();
    await expect(group(page, "项目 from-sidebar")).toBeVisible();

    await pickFolder(electron(), join(home, "from-picker"));
    await picker("from-sidebar").click();
    await page.getByRole("dialog").getByRole("button", { name: "添加项目" }).click();
    await expect(picker("from-picker")).toBeVisible();

    await pickFolder(electron(), join(home, "from-palette"));
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await page.getByRole("option", { name: "添加项目" }).click();
    await expect(picker("from-palette")).toBeVisible();
  });
});

test("真实 daemon · 还没有项目时，侧栏直接给出添加按钮", async () => {
  await withDesktop("tasks-empty", async (start, home, electron) => {
    const folder = join(home, "first");
    mkdirSync(folder);
    const page = await start();
    const hint = nav(page).getByText("先选一个放着你要处理的文件的文件夹。");
    await expect(hint).toBeVisible();
    await shot(page, "tasks-no-project");
    await pickFolder(electron(), folder);
    await nav(page).getByRole("button", { name: "添加项目", exact: true }).click();
    await expect(hint).toBeHidden();
    await expect(group(page, "项目 first")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "first", exact: true })).toBeVisible();
  });
});

test("真实 daemon · 本机派出的子任务直接出现在侧栏，添加项目后马上可选", async () => {
  test.setTimeout(90_000);
  await withDesktop("tasks", async (start, home, electron) => {
    const project = join(home, "sample");
    const extra = join(home, "extra");
    mkdirSync(project);
    mkdirSync(extra);
    tenon(home, "project", "add", project);
    const daemon = fork(resolve("e2e/delegation-daemon.mjs"), [], { env: { ...process.env, TENON_HOME: home } });
    try {
      await once(daemon, "message", { signal: AbortSignal.timeout(10_000) });
      // 释放模拟 Agent 的首次探测，否则委派一直等着它。
      daemon.send("fail-discovery");
      const { runtimes }: ListRuntimesResult = tenon(home, "runtime", "list");
      const worker = runtimes.find((runtime) => runtime.harness === "worker")!.id;
      const page = await start();
      await expect(nav(page).getByText("sample")).toBeVisible();
      await send(page, "请同事核对测试命令");
      await expect(page.getByText("完成：请同事核对测试命令", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
      const { sessions }: ListSessionsResult = tenon(home, "session", "list");
      const parent = sessions[0]!;
      await expect(taskById(page, parent.id)).toBeVisible();
      tenon(home, "delegate", "--from", parent.id, "--runtime", worker, "--task", "核对 README 中的测试命令。");
      // 不点卡片、不重连。
      await expect(row(page, "核对 README")).toBeVisible();
      await shot(page, "tasks-real-delegated");

      await pickFolder(electron(), extra);
      await page.getByRole("button", { name: "在 本机 上添加项目" }).click();
      await expect(page.getByRole("main").getByRole("button", { name: "extra", exact: true })).toBeVisible();
      await expect(group(page, "项目 extra")).toBeVisible();

      await choose(page, "请同事核对测试命令", "改名");
      await nav(page).getByRole("textbox", { name: "对话名称" }).fill("核对命令");
      await page.keyboard.press("Enter");
      await expect(row(page, "核对命令")).toBeVisible();
      const reopened = await start();
      await taskById(reopened, parent.id).click();
      await expect(reopened.getByText("完成：请同事核对测试命令", { exact: true })).toBeVisible();
      await expect(async () => {
        await choose(reopened, "核对命令", "归档");
        await expect(taskById(reopened, parent.id)).toHaveCount(0, { timeout: 2000 });
      }).toPass({ timeout: 20_000 });
      // 下级跟着从列表里略去。
      await expect(row(reopened, "核对 README")).toHaveCount(0);
    } finally {
      if (daemon.exitCode === null && daemon.signalCode === null) {
        const exited = once(daemon, "exit");
        daemon.kill("SIGTERM");
        await exited;
      }
    }
  });
});
