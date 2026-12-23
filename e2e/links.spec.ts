// 点对话里的文件名，由真实的文件、Git 和用量插件打开。截图存在 /tmp/tn-w2-links/。
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { freePort, send, stop, tenon, withDesktop } from "./desktop";

const shots = "/tmp/tn-w2-links";
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, name + ".png"), animations: "disabled" });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "右侧边栏" });
const web = (page: Page) => sidebar(page).getByRole("tabpanel").filter({ visible: true }).frameLocator("iframe");
const feed = (page: Page) => page.locator(".tn-feed");
const selected = (page: Page) => sidebar(page).getByRole("tab", { selected: true });

async function startDaemon(home: string) {
  const daemon = fork(resolve("e2e/links-daemon.mjs"), [], { env: { ...process.env, TENON_HOME: home, HOME: home } });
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

test("点文件打开文件面板并定位，点改动打开 Git 面板，用量页切走再回来保留时间范围", async () => {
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

      // 改动卡的文件名打开 diff，其他位置仍然展开。
      const card = feed(page).getByRole("region", { name: "1 个文件有改动" });
      await card.getByRole("link").click();
      await expect(selected(page)).toHaveText(/^Git/);
      await expect(web(page).locator('[data-path="src/main.ts"] [aria-expanded="true"]')).toBeVisible();
      const row = card.getByRole("button", { name: "src/main.ts" });
      await expect(row).toHaveAttribute("aria-expanded", "false");
      await row.click();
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
      await edit.click();
      await expect(edit).toHaveAttribute("aria-expanded", "true");
      await shot(page, "steps");

      // 停用后没有面板能打开，恢复成普通文字。
      tenon(home, "plugin", "disable", "files");
      tenon(home, "plugin", "disable", "git");
      await expect(reply.getByRole("link")).toHaveText(["官网"]);
      await expect(card.getByRole("link")).toHaveCount(0);
      await expect(steps.getByRole("link")).toHaveCount(0);

      const usage = page.getByRole("button", { name: "用量", exact: true });
      const range = page.getByRole("region", { name: "用量" }).frameLocator("iframe").getByRole("button", { name: "30 天" });
      await usage.click();
      await expect(range).toHaveAttribute("aria-pressed", "false");
      await range.click();
      await expect(range).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await page.getByRole("navigation").getByText("改一下入口").click();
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
      await page.getByRole("button", { name: "添加电脑", exact: true }).click();
      await page.getByLabel("配对链接", { exact: true }).fill(url.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      const group = page.getByRole("navigation").getByRole("group", { name: hostname() });
      await expect(group).toContainText("remote");
      await group.getByText("remote", { exact: true }).hover();
      await group.getByRole("button", { name: "在这个项目里新建任务" }).click();
      await send(page, "改一下入口");
      await feed(page).locator(".prose-tn").getByRole("link", { name: "src/main.ts:2" }).click();
      await expect(web(page).locator(".preview .name")).toHaveText("main.ts");
      await expect(web(page).locator(".preview")).toContainText("Tenon");
      await feed(page).getByRole("region", { name: "1 个文件有改动" }).getByRole("link").click();
      await expect(web(page).locator('[data-path="src/main.ts"]')).toBeVisible();
      await sidebar(page).getByRole("button", { name: "打开面板" }).click();
      await page.getByRole("menuitem", { name: "终端" }).click();
      await expect(selected(page)).toHaveText(new RegExp(`^${hostname()} · .`));
      await shot(page, "remote");
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
