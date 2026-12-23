import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { entries, freePort, launchDesktop, mockOnline, openAddComputer, remotes, shot, startDaemon, stop, tenon, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const computer = (page: Page, name: string) => nav(page).getByRole("group", { name, exact: true });
const project = (page: Page, host: string, name: string) => computer(page, host).getByRole("heading", { name: `项目 ${name}`, exact: true });
/** 这个 App 所在电脑的标识。 */
const localMark = (at: Locator) => at.getByRole("img", { name: "本机", exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: /的名称和图标$/ });

/** 从侧栏打开：电脑行的菜单，或项目的图标。 */
async function edit(page: Page, name: string, kind: "computer" | "project") {
  if (kind === "computer") {
    await page.getByRole("button", { name: `${name} 的更多操作` }).click();
    await page.getByRole("menuitem", { name: "改名和图标" }).click();
  } else await nav(page).getByRole("button", { name: `改 ${name} 的名称和图标` }).click();
  await expect(dialog(page)).toBeVisible();
}

async function save(page: Page, name?: string, icon?: string) {
  if (name !== undefined) await dialog(page).getByLabel("名称", { exact: true }).fill(name);
  if (icon) await dialog(page).getByRole("button", { name: icon, exact: true }).click();
  await dialog(page).getByRole("button", { name: "保存" }).click();
  await expect(dialog(page)).toBeHidden();
}

async function dark(page: Page, on: boolean) {
  await page.evaluate((appearance) => window.tenon!.setTheme({ appearance }), on ? "dark" as const : "light" as const);
  await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(on);
}

test("模拟 daemon · 改电脑和项目的名称、图标，各处同步，离线不能改，恢复默认", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const main = page.getByRole("main");
    await edit(page, "MacBook", "computer");
    await dialog(page).getByRole("button", { name: "台式机" }).click();
    await dialog(page).getByRole("button", { name: "蓝色" }).click();
    await shot(page, "display-computer-light");
    await save(page, "书房电脑");
    await expect(computer(page, "书房电脑")).toBeVisible();
    await expect(computer(page, "MacBook")).toHaveCount(0);

    await edit(page, "website", "project");
    await expect(dialog(page).getByText("~/Developer/website")).toBeVisible();
    await dialog(page).getByRole("textbox", { name: "也可以输入一个表情" }).fill("网站 🦊");
    await shot(page, "display-project-light");
    await save(page, "官网");
    await expect(project(page, "本机", "官网")).toBeVisible();
    await expect(nav(page).getByRole("button", { name: "改 官网 的名称和图标" })).toHaveText("🦊");
    await expect(nav(page).getByTitle("~/Developer/website")).toHaveText("官网");

    // 新任务的电脑和项目选择、远程连接、插件整页、设置。
    await main.getByRole("button", { name: "电脑：本机" }).click();
    await expect(page.getByRole("menuitemradio", { name: "书房电脑" }).locator("svg").last()).toHaveClass(/text-status-running/);
    await page.keyboard.press("Escape");
    await main.getByRole("button", { name: "tenon", exact: true }).click();
    await page.getByRole("option", { name: /^官网/ }).click();
    await expect(main.getByRole("button", { name: "官网", exact: true })).toContainText("🦊");
    await remotes(page).click();
    await expect(page.getByRole("menuitemcheckbox", { name: /^书房电脑/ })).toBeVisible();
    await shot(page, "display-hosts-light");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await dark(page, true);
    await shot(page, "display-sidebar-dark");
    await entries(page).getByRole("button", { name: "插件", exact: true }).click();
    await main.getByRole("button", { name: "电脑：本机" }).click();
    await expect(page.getByRole("menuitemradio", { name: "书房电脑" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // 设置里的入口打开同一个弹窗，本机也能改。
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "电脑与内网", exact: true }).click();
    await expect(page.getByRole("region", { name: "已连接的电脑" }).getByRole("listitem", { name: "书房电脑" })).toBeVisible();
    await page.getByRole("button", { name: "改 本机 的名称和图标" }).click();
    await dialog(page).getByRole("button", { name: "🏠" }).click();
    await shot(page, "display-settings-dark");
    await save(page, "主力机");
    await expect(page.getByRole("region", { name: "名称与内网" })).toContainText("🏠主力机");
    await expect(localMark(page.getByRole("region", { name: "名称与内网" }))).toBeVisible();
    await expect(localMark(page.getByRole("region", { name: "已连接的电脑" }))).toHaveCount(0);
    await shot(page, "display-settings-list-dark");
    await page.keyboard.press("Escape");
    // 标识只跟着这个 App 所在的电脑，改名换图标后仍在。
    await expect(computer(page, "主力机").getByRole("button", { name: "主力机", exact: true })).toHaveAccessibleDescription("本机");
    await expect(computer(page, "主力机").getByTitle("本机", { exact: true })).toBeVisible();
    await expect(computer(page, "书房电脑").getByTitle("本机", { exact: true })).toHaveCount(0);
    await remotes(page).click();
    await expect(localMark(page.getByRole("menuitemcheckbox", { name: /^主力机/ }))).toBeVisible();
    await expect(localMark(page.getByRole("menuitemcheckbox", { name: /^书房电脑/ }))).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await dark(page, false);
    await shot(page, "display-sidebar-light");

    // 离线时保留上次的内容，说明原因，电脑和项目都不能改。
    await mockOnline(page, "书房电脑", false);
    await edit(page, "书房电脑", "computer");
    await expect(dialog(page).getByRole("status")).toContainText("这台电脑离线，连上后才能改");
    await expect(dialog(page).getByLabel("名称", { exact: true })).toHaveValue("书房电脑");
    await expect(dialog(page).getByLabel("名称", { exact: true })).toBeDisabled();
    await expect(dialog(page).getByRole("button", { name: "保存" })).toBeDisabled();
    await shot(page, "display-offline-light");
    await dialog(page).getByRole("button", { name: "取消" }).click();
    await edit(page, "mobile", "project");
    await expect(dialog(page).getByRole("button", { name: "保存" })).toBeDisabled();
    await dialog(page).getByRole("button", { name: "取消" }).click();
    await mockOnline(page, "书房电脑", true);
    await expect(computer(page, "书房电脑")).toContainText("内网");

    await edit(page, "书房电脑", "computer");
    await save(page, undefined, "恢复默认");
    await expect(computer(page, "MacBook")).toBeVisible();
  });
});

test("真实 daemon · 两个桌面端连同一台电脑，一端改名换图标另一端更新，离线、重开、恢复默认和保存失败", async () => {
  test.setTimeout(150_000);
  // home 是被连接的电脑，client 是另一台电脑上的桌面端，各有自己的 daemon 和数据。
  await withDesktop("display", async (start, home) => {
    const client = join(home, "c");
    const site = join(home, "site");
    mkdirSync(client);
    mkdirSync(site);
    tenon(home, "project", "add", site);
    const port = await freePort();
    tenon(home, "lan", "enable", "--port", String(port));
    const daemon = await startDaemon(home);
    const open = () => launchDesktop(client, home);
    let app: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const host = await start();
      await expect(project(host, hostname(), "site")).toBeVisible();
      app = await open();
      let page = await app.firstWindow();
      const invite = new URL(tenon(home, "pair").link);
      invite.searchParams.set("addr", "127.0.0.1:" + port);
      await openAddComputer(page);
      const pairing = page.getByRole("dialog", { name: "添加电脑" });
      await pairing.getByLabel("配对链接").fill(invite.toString());
      await pairing.getByRole("button", { name: "配对并连接" }).click();
      await expect(pairing).toBeHidden();

      // 远端改，被连接的那台更新。
      await edit(page, hostname(), "computer");
      await save(page, "工作站", "服务器");
      await edit(page, "site", "project");
      await expect(dialog(page).getByText(site)).toBeVisible();
      await save(page, "官网", "🚀");
      for (const at of [page, host]) {
        await expect(project(at, "工作站", "官网")).toBeVisible();
        await expect(nav(at).getByRole("button", { name: "改 官网 的名称和图标" })).toHaveText("🚀");
      }
      expect(tenon(home, "project", "list").projects).toMatchObject([{ name: "官网", path: site, icon: { type: "emoji", emoji: "🚀" } }]);

      // 本机改，远端更新。弹窗开着时，没改过的项跟着更新。
      await edit(page, "工作站", "computer");
      await edit(host, "工作站", "computer");
      await save(host, "机房");
      await expect(dialog(page).getByLabel("名称", { exact: true })).toHaveValue("机房");
      await dialog(page).getByRole("button", { name: "取消" }).click();
      await expect(computer(page, "机房")).toBeVisible();
      await shot(page, "display-real-client");
      await shot(host, "display-real-host");

      // 保存失败：提示，并恢复原内容。
      const config = join(home, "config.json");
      const saved = readFileSync(config, "utf8");
      await edit(page, "机房", "computer");
      await dialog(page).getByLabel("名称", { exact: true }).fill("改不成");
      writeFileSync(config, "{");
      await dialog(page).getByRole("button", { name: "保存" }).click();
      await expect(dialog(page).getByRole("alert")).toContainText("没有保存，已恢复原来的内容");
      writeFileSync(config, saved);
      await expect(dialog(page).getByLabel("名称", { exact: true })).toHaveValue("机房");
      await shot(page, "display-failed");
      await dialog(page).getByRole("button", { name: "取消" }).click();
      await expect(computer(page, "机房")).toBeVisible();

      // 断开后不能改。期间在那台上改名，这端仍是上次的，重开也一样，连上后更新。
      tenon(home, "lan", "disable");
      await expect(computer(page, "机房").getByText("离线", { exact: true })).toBeVisible();
      await edit(page, "官网", "project");
      await expect(dialog(page).getByRole("status")).toContainText("这台电脑离线");
      await expect(dialog(page).getByRole("button", { name: "保存" })).toBeDisabled();
      await dialog(page).getByRole("button", { name: "取消" }).click();
      await edit(host, "机房", "computer");
      await save(host, "新机房");
      await expect(computer(page, "机房")).toBeVisible();
      await app.close();
      app = await open();
      page = await app.firstWindow();
      await expect(computer(page, "机房")).toBeVisible();
      tenon(home, "lan", "enable", "--port", String(port));
      await expect(project(page, "新机房", "官网")).toBeVisible({ timeout: 40_000 });

      // 恢复默认：主机名、文件夹名和默认图标。
      for (const [name, kind] of [["新机房", "computer"], ["官网", "project"]] as const) {
        await edit(page, name, kind);
        await dialog(page).getByRole("button", { name: "恢复默认" }).click();
        await save(page);
      }
      for (const at of [page, host]) {
        await expect(project(at, hostname(), "site")).toBeVisible();
        await expect(nav(at).getByRole("button", { name: "改 site 的名称和图标" })).toHaveText("");
      }
      expect(tenon(home, "project", "list").projects[0]).not.toHaveProperty("icon");
    } finally {
      await app?.close();
      await stop(daemon, "SIGTERM");
    }
  });
});
