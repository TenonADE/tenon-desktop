// 点对话里的文件名，由真实的文件、Git 和用量插件打开。截图存在 /tmp/tn-w2-links/。
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { computerName, freePort, newAgent, openAddComputer, send, stop, tenon, withDesktop } from "./desktop";

const shots = "/tmp/tn-w2-links";
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, name + ".png"), animations: "disabled" });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "右侧边栏" });
const web = (page: Page) => sidebar(page).getByRole("tabpanel").filter({ visible: true }).frameLocator("iframe");
const feed = (page: Page) => page.locator(".tn-feed");
const selected = (page: Page) => sidebar(page).getByRole("tab", { selected: true });

async function startDaemon(home: string, pictures = false, guide?: string) {
  const daemon = fork(resolve("e2e/links-daemon.mjs"), [], { env: { ...process.env, TENON_HOME: home, HOME: home, TENON_TEST_IMAGES: pictures ? "1" : "", TENON_TEST_GUIDE: guide } });
  await once(daemon, "message", { signal: AbortSignal.timeout(15_000) });
  return daemon;
}

function prepare(home: string, name: string) {
  const project = join(home, name);
  for (const directory of ["docs", "src"]) mkdirSync(join(project, directory), { recursive: true });
  writeFileSync(join(project, "docs/guide.md"), Array.from({ length: 80 }, (_, at) => `第 ${at + 1} 行说明\n`).join("\n"));
  writeFileSync(join(project, "src/main.ts"), "console.log(1);\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], { cwd: project });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "初始");
  tenon(home, "project", "add", project);
}

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); });

for (const paired of [false, true]) {
  test(`${paired ? "配对电脑" : "本机"}回复与读图详情先传缩略图，点开取原图`, async () => {
    await withDesktop(paired ? "images-remote" : "images-local", async (start, home) => {
      const source = paired ? join(home, "host") : home;
      const project = join(source, "gallery");
      prepare(source, "gallery");
      const port = await freePort();
      if (paired) tenon(source, "lan", "enable", "--port", String(port));
      const daemon = await startDaemon(source, true);
      const requests: { command: { path?: string; itemId?: string; version?: string }; size: number }[] = [];
      daemon.on("message", data => { if (typeof data === "object" && "command" in data) requests.push(data as typeof requests[number]); });
      try {
        const page = await start();
        if (paired) {
          const url = new URL(tenon(source, "pair").link);
          url.searchParams.set("addr", `127.0.0.1:${port}`);
          await openAddComputer(page);
          await page.getByLabel("配对链接", { exact: true }).fill(url.toString());
          await page.getByRole("button", { name: "配对并连接" }).click();
          const group = page.getByRole("navigation").getByRole("group", { name: computerName });
          await group.getByText("gallery", { exact: true }).hover();
          await group.getByRole("button", { name: "在这个项目里新建对话" }).click();
        }
        await expect(page.getByRole("navigation").getByText("gallery", { exact: true }).first()).toBeVisible();
        const picture = await page.screenshot({ scale: "css" });
        writeFileSync(join(project, "sample view.png"), picture);
        writeFileSync(join(source, "outside.png"), picture);
        copyFileSync("src/renderer/assets/domo/wood/ram/body.webp", join(project, "avatar.webp"));
        await send(page, "看看桌面预览和头像");
        const view = feed(page);
        const thumb = view.getByRole("button", { name: "查看图片 桌面预览" });
        await expect.poll(() => thumb.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(340);
        await expect(view.getByRole("button", { name: "查看图片 头像" }).locator("img")).toBeVisible();
        await expect(view.getByRole("button", { name: "加载 example.org 的图片" })).toBeVisible();
        expect(requests.some(r => r.command.itemId || r.command.version)).toBe(false);
        const open = async (button: typeof thumb) => {
          await button.click();
          const full = page.getByRole("dialog").locator("img");
          await expect(full).toBeVisible();
          await expect.poll(() => full.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(340);
          await page.keyboard.press("Escape");
          await expect(full).toHaveCount(0);
        };
        await open(thumb);
        expect(requests.some(r => r.command.path === "sample view.png" && r.command.version && r.size === picture.length)).toBe(true);
        await view.getByRole("button", { name: /^读取了/ }).first().click();
        const step = view.locator("[data-step$=':view']");
        await expect(step).toBeVisible();
        expect(requests.some(r => r.command.itemId)).toBe(false);
        await step.getByRole("button", { name: /outside.png/ }).first().click();
        const detail = step.getByRole("button", { name: "查看图片 outside.png" });
        await expect(detail.locator("img")).toBeVisible();
        expect(requests.some(r => r.command.itemId && r.command.version)).toBe(false);
        await shot(page, paired ? "remote-reply-images" : "local-reply-images");
        await open(detail);
        expect(requests.some(r => r.command.itemId && !r.command.path && r.command.version && r.size === picture.length)).toBe(true);
      } finally { await stop(daemon, "SIGTERM"); }
    });
  });
}

test("Domo 自己的文件夹点文件名展开本轮补丁，普通项目仍可打开子仓库", async () => {
  await withDesktop("links-folder", async (start, home) => {
    const folder = join(home, "notes");
    mkdirSync(join(folder, "src"), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: join(folder, "src") });
    tenon(home, "project", "add", folder);
    const daemon = await startDaemon(home);
    try {
      const page = await start();
      await expect(page.getByRole("navigation").getByText("notes")).toBeVisible();
      await send(page, "改一下入口");
      const card = feed(page).getByRole("region", { name: "1 个文件有改动" });
      await card.getByRole("link", { name: "在 Git 中查看 src/main.ts" }).click();
      await expect(web(page).locator('[data-path="main.ts"]')).toBeVisible();
      await newAgent(page, "桌面界面", ["notes"]);
      await send(page, "改一下入口");
      await card.getByText("src/main.ts", { exact: true }).click();
      await expect(card).toContainText('const name = "Tenon";');
      await expect(card.getByRole("link")).toHaveCount(0);
      await expect(sidebar(page).getByRole("tab", { name: "Git" })).toHaveCount(0);
      await shot(page, "folder-diff");
      await feed(page).getByRole("button", { name: /^编辑了 main\.ts/ }).click();
      await expect(feed(page).locator(".tn-step").getByRole("link", { name: "src/main.ts" })).toHaveCount(0);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("悬停或聚焦步骤可在文件面板打开，保留行号且不展开步骤", async () => {
  await withDesktop("step-files", async (start, home) => {
    prepare(home, "sample");
    const tree = join(home, "sample-tasks/fix/desktop");
    execFileSync("git", ["worktree", "add", "-q", "--detach", tree], { cwd: join(home, "sample") });
    const directory = join(tree, "long-folder/".repeat(14));
    mkdirSync(directory, { recursive: true });
    const guide = join(directory, "guide.md");
    copyFileSync(join(tree, "docs/guide.md"), guide);
    const daemon = await startDaemon(home, false, guide);
    try {
      const page = await start();
      const view = feed(page);
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      await send(page, "改一下入口");
      await expect(view.locator(".prose-tn")).toContainText("官网");
      await view.getByRole("button", { name: /^编辑了 main\.ts/ }).click();
      const edit = view.locator("[data-step$='-edit']");
      const toggle = edit.getByRole("button", { name: "编辑了 src/main.ts" });
      const button = edit.getByRole("button", { name: "在文件面板打开" });
      const name = edit.getByRole("link", { name: "src/main.ts" });
      await page.mouse.move(0, 0);
      await expect(button).toHaveCSS("opacity", "0");
      // 等折叠面板展开，比较行内位置，忽略消息流本身的滚动。
      await expect(edit.locator("xpath=../..")).toHaveCSS("opacity", "1");
      const position = () => name.evaluate((node: HTMLElement) => [node.offsetLeft, node.offsetTop, node.offsetWidth]);
      const before = await position();
      await name.hover();
      await expect(button).toHaveCSS("opacity", "1");
      expect(await position()).toEqual(before);
      await button.click();
      await expect(selected(page)).toHaveText("文件");
      await expect(web(page).locator(".preview .name")).toHaveText("main.ts");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await name.click();
      await expect(selected(page)).toHaveText(/^Git/);
      const row = view.locator("[data-step$='-read']");
      const path = row.locator("span").getByTitle(guide, { exact: true });
      await expect(path).toHaveText("desktop/" + "long-folder/".repeat(14) + "guide.md");
      const [clipped, visible] = await path.evaluate(node => [
        node.firstElementChild!.scrollWidth > node.firstElementChild!.clientWidth,
        node.lastElementChild!.scrollWidth === node.lastElementChild!.clientWidth,
      ]);
      expect(clipped && visible).toBe(true);
      const read = row.getByRole("button", { name: "在文件面板打开" });
      await page.mouse.move(0, 0);
      await page.keyboard.press("Tab");
      await read.focus();
      await expect(read).toHaveCSS("opacity", "1");
      await read.press("Enter");
      await expect(web(page).locator(".preview .name")).toHaveText("guide.md");
      await expect(web(page).locator(".mark")).toHaveCSS("top", "788px");
      tenon(home, "plugin", "disable", "files");
      await expect(button).toHaveCount(0);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("点文件打开文件面板并定位，Git 图标打开 Git 面板，用量页切走再回来保留时间范围", async () => {
  await withDesktop("links", async (start, home) => {
    prepare(home, "sample");
    const daemon = await startDaemon(home);
    try {
      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      await send(page, "改一下入口");
      const reply = feed(page).locator(".prose-tn");
      await expect(reply).toContainText("官网");
      // 命令、库名和类型不是文件，网址照旧交给浏览器。
      await expect(reply.getByRole("link")).toHaveText(["使用文档", "src/main.ts:2", "main.ts", "官网"]);
      await expect(reply.getByRole("link", { name: "官网" })).toHaveAttribute("href", "https://example.com/a.ts");
      await shot(page, "reply");

      await reply.getByRole("link", { name: "src/main.ts:2" }).click();
      await expect(selected(page)).toHaveText("文件");
      await expect(web(page).locator(".preview .name")).toHaveText("main.ts");
      await expect(web(page).locator(".mark")).toHaveCSS("top", /^(2|3)\d/);
      await shot(page, "file");
      await reply.getByRole("link", { name: "使用文档" }).click();
      await expect(web(page).locator(".preview .name")).toHaveText("guide.md");

      // 文件名与补丁是一整行，旁边的 Git 图标才切换面板。
      const card = feed(page).getByRole("region", { name: "1 个文件有改动" });
      await card.getByRole("link", { name: "在 Git 中查看 src/main.ts" }).click();
      await expect(selected(page)).toHaveText(/^Git/);
      await expect(web(page).locator('[data-path="src/main.ts"] [aria-expanded="true"]')).toBeVisible();
      const row = card.getByRole("button", { name: "src/main.ts" });
      await expect(row).toHaveAttribute("aria-expanded", "false");
      await card.getByText("src/main.ts", { exact: true }).click();
      await expect(row).toHaveAttribute("aria-expanded", "true");
      await expect(card).toContainText('const name = "Tenon";');
      await shot(page, "diff");

      // 步骤里的文件名：读取的打开文件，编辑的打开 diff。
      await feed(page).getByRole("button", { name: /^编辑了 main\.ts/ }).click();
      const steps = feed(page).locator(".tn-step");
      await steps.getByRole("link", { name: "docs/guide.md" }).click();
      await expect(selected(page)).toHaveText("文件");
      await expect(web(page).locator(".preview .name")).toHaveText("guide.md");
      await steps.getByRole("link", { name: "src/main.ts" }).click();
      await expect(selected(page)).toHaveText(/^Git/);
      const edit = steps.getByRole("button", { name: "编辑了 src/main.ts" });
      await expect(edit).toHaveAttribute("aria-expanded", "false");
      // 行中间可能正好是“在文件面板打开”图标，点行首展开。
      await edit.click({ position: { x: 12, y: 12 } });
      await expect(edit).toHaveAttribute("aria-expanded", "true");
      await shot(page, "steps");

      // 停用后没有面板能打开，恢复成普通文字。
      tenon(home, "plugin", "disable", "files");
      tenon(home, "plugin", "disable", "git");
      await expect(reply.getByRole("link")).toHaveText(["官网"]);
      await expect(card.getByRole("link")).toHaveCount(0);
      await expect(steps.getByRole("link")).toHaveCount(0);

      const usage = page.getByRole("button", { name: "用量", exact: true });
      const range = page.getByRole("region", { name: "用量" }).frameLocator("iframe").getByRole("button", { name: "30 天", exact: true });
      await usage.click();
      await expect(range).toHaveAttribute("aria-pressed", "false");
      await range.click();
      await expect(range).toHaveAttribute("aria-pressed", "true");
      await usage.click();
      await expect(feed(page)).toBeVisible();
      await usage.click();
      await expect(range).toHaveAttribute("aria-pressed", "true");
      await shot(page, "usage");
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("任务在另一台电脑上时，在那台电脑上打开文件和终端", async () => {
  await withDesktop("links-remote", async (start, home) => {
    const remote = join(home, "host");
    prepare(remote, "remote");
    const port = await freePort();
    tenon(remote, "lan", "enable", "--port", String(port));
    const daemon = await startDaemon(remote);
    try {
      const page = await start();
      const url = new URL(tenon(remote, "pair").link);
      url.searchParams.set("addr", `127.0.0.1:${port}`);
      await openAddComputer(page);
      await page.getByLabel("配对链接", { exact: true }).fill(url.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      const group = page.getByRole("navigation").getByRole("group", { name: computerName });
      await expect(group).toContainText("remote");
      await group.getByText("remote", { exact: true }).hover();
      await group.getByRole("button", { name: "在这个项目里新建对话" }).click();
      await send(page, "改一下入口");
      await feed(page).locator(".prose-tn").getByRole("link", { name: "src/main.ts:2" }).click();
      await expect(web(page).locator(".preview .name")).toHaveText("main.ts");
      await expect(web(page).locator(".preview")).toContainText("Tenon");
      await feed(page).getByRole("region", { name: "1 个文件有改动" }).getByRole("link").click();
      await expect(web(page).locator('[data-path="src/main.ts"]')).toBeVisible();
      await sidebar(page).getByRole("button", { name: "打开面板" }).click();
      await page.getByRole("menuitem", { name: "终端" }).click();
      await expect(selected(page)).toHaveText(new RegExp(`^${computerName} · .`));
      await shot(page, "remote");
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
