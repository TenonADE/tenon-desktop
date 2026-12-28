// 内测包截图：重要界面各出浅色和深色一张，给负责人看。
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseOption, entries, mockOnline, openFromSearch, seedLanguage, send, showActivity, stop, tenon, withDesktop } from "../desktop";
import { withPackaged } from "./packaged";

const out = process.env.GALLERY!;

async function both(page: Page, name: string) {
  // 按两倍清晰度截，普通显示器上也能看清细节。
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { ...page.viewportSize()!, deviceScaleFactor: 2, mobile: false });
  for (const appearance of ["light", "dark"] as const) {
    await page.evaluate((value) => window.tenon!.setTheme({ appearance: value }), appearance);
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(appearance === "dark");
    await page.waitForTimeout(300);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    execFileSync("cwebp", ["-quiet", "-q", "85", "-m", "2", "-o", join(out, name + "-" + appearance + ".webp"), "--", "-"], {
      input: Buffer.from(data, "base64"),
    });
  }
}
const mock = (name: string, run: (page: Page) => Promise<void>) => test(name, () => withDesktop("mock", async (start) => {
  const page = await start();
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.getByRole("textbox", { name: "消息" })).toBeFocused();
  await run(page);
}));
const chat = (id: string, title: string, act?: (page: Page) => Promise<void>) => mock(id, async (page) => {
  const row = page.getByRole("navigation").first().locator("[data-session-id]").filter({ hasText: title }).first();
  if (await row.isVisible()) await row.click(); else await openFromSearch(page, title);
  await expect(page.locator("header")).toContainText(title);
  await expect(page.locator(".tn-feed > *").first()).toBeVisible();
  await act?.(page);
  await page.waitForTimeout(600);
  await both(page, id);
});

mock("home", async (page) => {
  await both(page, "home");
  await showActivity(page);
  await both(page, "activity");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("测试");
  await expect(page.getByRole("dialog").getByRole("group", { name: "消息内容" }).getByRole("option").first()).toBeVisible();
  await both(page, "search");
});
chat("chat-done", "登录改成验证码方式");
chat("chat-remote", "在 MacBook 上修复登录页暗色样式");
chat("chat-long", "整理依赖版本（长任务）");
chat("chat-running", "调整侧栏间距", async (page) => {
  await send(page, "按计划做");
  await expect(page.locator("header").getByRole("button", { name: /计划.*2\/5/ })).toBeVisible();
});
chat("chat-approval", "查看测试配置");
chat("chat-edit-approval", "调整侧栏间距", async (page) => {
  await send(page, "改配置里的超时");
  await expect(page.getByRole("group", { name: "等你确认" })).toBeVisible();
});
chat("chat-question", "Domo：官网改版", async (page) => {
  await page.locator("header").getByRole("button", { name: "开话题" }).click();
  await send(page, "客户列表要能导出，先聊聊怎么做。");
  await expect(page.getByRole("button", { name: "全部按推荐" })).toBeVisible();
});
chat("chat-error", "继续核对（额度用完）");
chat("domo", "Domo：准备 1.0 发布");
chat("domo-topics", "Domo：官网改版");
chat("delegation", "请同事核对测试和构建命令");
chat("offline", "检查移动端构建", (page) => mockOnline(page, "MacBook", false));

mock("pages", async (page) => {
  await entries(page).getByRole("button", { name: "插件", exact: true }).click();
  await expect(page.getByRole("list", { name: "已安装的插件" })).toBeVisible();
  await both(page, "plugins");
  await page.keyboard.press("ControlOrMeta+,");
  const sections = page.getByRole("group", { name: "设置分类" }).getByRole("button");
  for (const [id, name] of [["general", "通用"], ["appearance", "外观"], ["assistant", "Agent"], ["partners", "搭档"], ["computers", "电脑与连接"], ["domo", "Domo 与协作"], ["updates", "更新"], ["logs", "日志"]] as const) {
    await sections.filter({ hasText: name }).first().click();
    await expect(page.getByRole("region", { name: "设置" }).getByRole("heading", { name, level: 3 })).toBeVisible();
    await both(page, "settings-" + id);
  }
});
mock("narrow", async (page) => {
  await openFromSearch(page, "登录改成验证码方式");
  await page.setViewportSize({ width: 760, height: 820 });
  await page.waitForTimeout(500);
  await both(page, "narrow");
});
test("english", () => withDesktop("mock", async (start) => {
  const page = await start();
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
  await page.keyboard.press("Escape");
  await page.getByRole("navigation").first().locator("[data-session-id]").first().click();
  await page.waitForTimeout(600);
  await both(page, "english");
}));

/** 真实后台加真实插件，Agent 的回复是测试写的。 */
async function real(home: string, run: () => Promise<void>) {
  const project = join(home, "sample");
  for (const directory of ["docs", "src"]) mkdirSync(join(project, directory), { recursive: true });
  writeFileSync(join(project, "docs/guide.md"), "# 使用文档\n\n" + Array.from({ length: 40 }, (_, at) => `第 ${at + 1} 步说明\n`).join("\n"));
  writeFileSync(join(project, "src/main.ts"), "console.log(1);\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], { cwd: project });
  git("init", "-q");
  git("add", "docs", "src");
  git("-c", "commit.gpgSign=false", "commit", "-qm", "初始");
  tenon(home, "project", "add", project);
  // 自编的用量，只为让用量页有内容。
  const logs = join(home, ".claude/projects/-demo");
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, "c1.jsonl"), Array.from({ length: 60 }, (_, at) => JSON.stringify({ type: "assistant", requestId: "r" + at, sessionId: "c1", cwd: "/demo/website",
    timestamp: new Date(Date.now() - at * 6 * 3_600_000).toISOString(), message: { model: "claude-opus-5-6", usage: { input_tokens: 900 * (1 + at * 7 % 5), cache_read_input_tokens: 60_000, output_tokens: 1500 * (1 + at * 7 % 5) } } })).join("\n") + "\n");
  const daemon = fork(resolve("e2e/links-daemon.mjs"), [], { env: { ...process.env, TENON_HOME: home, HOME: home } });
  try {
    await once(daemon, "message", { signal: AbortSignal.timeout(15_000) });
    await run();
  } finally {
    await stop(daemon, "SIGTERM");
  }
}

test("panels", () => withDesktop("gallery", async (start, home) => real(home, async () => {
  const page = await start();
  await page.setViewportSize({ width: 1440, height: 820 });
  await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
  await both(page, "first-run");
  await expect(page.getByRole("button", { name: "发送", exact: true })).toBeVisible();
  await send(page, "改一下入口");
  const reply = page.locator(".tn-feed .prose-tn");
  await expect(reply).toContainText("官网");
  const web = page.getByRole("complementary", { name: "右侧边栏" }).getByRole("tabpanel").filter({ visible: true }).frameLocator("iframe");
  await reply.getByRole("link", { name: "使用文档" }).click();
  await expect(web.locator(".preview .name")).toHaveText("guide.md");
  await both(page, "panel-files");
  await page.locator(".tn-feed").getByRole("region", { name: "1 个文件有改动" }).getByRole("link").click();
  await expect(web.locator('[data-path="src/main.ts"] [aria-expanded="true"]')).toBeVisible();
  await both(page, "panel-git");
  const side = page.getByRole("complementary", { name: "右侧边栏" });
  await side.getByRole("button", { name: "打开面板" }).click();
  await page.getByRole("menuitem", { name: "终端" }).click();
  // 终端画在画布上，全选再复制才能读到文字。不经过系统剪贴板。
  const terminal = web.locator(".xterm-helper-textarea");
  const shows = (text: RegExp) => expect.poll(async () => {
    await terminal.press("Meta+a");
    return terminal.evaluate((node) => {
      const clipboardData = new DataTransfer();
      node.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
      return clipboardData.getData("text/plain");
    });
  }).toMatch(text);
  await shows(/[%❯$#]\s*$/);
  await terminal.focus();
  await page.keyboard.type("ls -la; git log --oneline; print -P '%F{red}红%f %F{green}绿%f %F{yellow}黄%f %F{blue}蓝%f'\n");
  await shows(/\n红 绿 黄 蓝\n[^]*[%❯$#]\s*$/);
  // 点一下取消全选，免得盖住画面。
  await web.locator(".xterm-screen").click({ position: { x: 150, y: 4 } });
  await page.waitForTimeout(150);
  await both(page, "panel-terminal");
  await page.getByRole("button", { name: "用量", exact: true }).click();
  await expect(page.getByRole("region", { name: "用量" }).frameLocator("iframe").getByRole("row", { name: /Claude/ })).toBeVisible();
  await both(page, "usage");
})));

test("packaged", () => withDesktop("gallery", async (_start, home) => {
  await real(home, async () => {
    const { projects } = tenon(home, "project", "list"), { runtimes } = tenon(home, "runtime", "list");
    const { id } = tenon(home, "session", "create", "--project", projects[0].id, "--runtime", runtimes.find((r: { harness: string }) => r.harness === "demo").id);
    tenon(home, "send", id, "改一下入口");
    await expect.poll(() => tenon(home, "session", "list").sessions[0].title).toBeTruthy();
    await new Promise((done) => setTimeout(done, 1000));
  });
  seedLanguage(join(home, "profile"));
  await withPackaged(process.env.PACKAGED!, home, async (page, version) => {
    writeFileSync(join(out, "version"), version);
    await page.setViewportSize({ width: 1280, height: 820 });
    const row = page.getByRole("navigation").first().locator("[data-session-id]").first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("main").getByText("检测中")).toHaveCount(0, { timeout: 30_000 });
    await both(page, "packaged-home");
    await row.click();
    await expect(page.locator(".tn-feed .prose-tn")).toContainText("官网");
    await both(page, "packaged-chat");
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("group", { name: "设置分类" }).getByRole("button", { name: "更新", exact: true }).click();
    await page.waitForTimeout(500);
    await both(page, "packaged-updates");
  });
}));
