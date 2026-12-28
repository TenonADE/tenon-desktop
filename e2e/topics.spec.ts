import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ListSessionsResult } from "@tenonade/protocol";
import { entries, send, shot, showAll, stop, tenon, withDesktop } from "./desktop";

const AGENT = "Domo：官网改版";
const nav = (page: Page) => page.getByRole("navigation").first();
const header = (page: Page) => page.locator("header");
const row = (page: Page, title: string) => nav(page).locator("[data-session-id]").filter({ hasText: title }).first();
const topics = (page: Page) => nav(page).getByRole("button", { name: `“${AGENT}”的话题` });
const input = (page: Page) => page.getByRole("textbox", { name: "消息" });
const item = (page: Page, title: string) => page.getByRole("main").getByRole("listitem").filter({ hasText: title });
const openTopicButton = (page: Page) => header(page).getByRole("button", { name: "开话题" });

/** 总管这一行和它展开的话题。 */
const group = (page: Page) => nav(page).locator("li").filter({ has: page.getByRole("button", { name: `“${AGENT}”的话题` }) }).last();

/** 同一画面的浅色和深色各一张。 */
async function shots(page: Page, name: string) {
  for (const appearance of ["dark", "light"] as const) {
    await page.evaluate((value) => window.tenon!.setTheme({ appearance: value }), appearance);
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(appearance === "dark");
    await page.waitForTimeout(250);
    await shot(page, `topics-${name}-${appearance}`);
  }
}

async function open(start: () => Promise<Page>) {
  const page = await start();
  await page.setViewportSize({ width: 1280, height: 820 });
  await row(page, AGENT).click();
  await expect(header(page).getByRole("heading", { name: AGENT })).toBeVisible();
  return page;
}

async function openTopic(page: Page, title: string) {
  if (await topics(page).getAttribute("aria-expanded") === "false") await topics(page).click();
  await expect(group(page).locator("ul [data-session-id]").first()).toBeVisible();
  const more = group(page).getByRole("button", { name: /^再显示 \d+ 个$/ });
  if (!await row(page, title).isVisible()) await more.click();
  await row(page, title).click();
  await expect(header(page).getByRole("heading", { name: title })).toBeVisible();
}

test("模拟 daemon · 开话题：先是新话题页，沿用主对话的 Agent，发出第一句才创建，标题栏能回主对话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    // 按钮在总管设置左边。
    const [left, right] = await Promise.all([openTopicButton(page), header(page).getByRole("button", { name: "Domo 设置" })].map((at) => at.boundingBox()));
    expect(left!.x).toBeLessThan(right!.x);
    await expect(row(page, AGENT)).toContainText("5 个话题");
    await openTopicButton(page).click();
    await expect(page.getByRole("heading", { name: "想把哪件事聊清楚？" })).toBeVisible();
    await expect(input(page)).toBeFocused();
    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: /^Opus/ })).toBeVisible();
    await expect(openTopicButton(page)).toHaveCount(0);
    await expect(entries(page).getByRole("button", { name: "对话", exact: true })).toHaveAttribute("aria-current", /.+/);
    await expect(entries(page).getByRole("button", { name: "新对话", exact: true })).not.toHaveAttribute("aria-current");
    await shots(page, "new");
    // 窗口矮时候选列表也不盖住标题栏。
    await page.setViewportSize({ width: 1280, height: 560 });
    await input(page).pressSequentially("@");
    const list = page.getByRole("dialog", { name: "@ 搭档、对话或文件" });
    await expect(list.getByRole("option").first()).toBeVisible();
    const bar = (await header(page).boundingBox())!;
    await expect.poll(async () => (await list.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    await page.keyboard.press("Escape");
    await input(page).fill("");
    await page.setViewportSize({ width: 1280, height: 820 });
    // 没发就离开，不会留下空话题。
    await header(page).getByRole("button", { name: AGENT }).click();
    await expect(row(page, AGENT)).toContainText("5 个话题");

    await openTopicButton(page).click();
    await main.getByRole("button", { name: /^Opus/ }).click();
    await page.getByRole("menuitemradio", { name: /^codex/i }).first().click();
    await page.keyboard.press("Escape");
    await send(page, "域名要不要换？");
    await expect(page.getByText("从主对话开出")).toBeVisible();
    await expect(page.getByText(/先对齐目标/)).toBeVisible();
    await expect(row(page, AGENT)).toContainText("6 个话题");
    await expect(header(page).getByText("Codex")).toBeVisible();
    await expect(openTopicButton(page)).toHaveCount(0);
    // 话题里没有分出，也不能整理上下文。
    await expect(page.getByRole("button", { name: "复制回复" }).last()).toBeAttached();
    await expect(page.getByRole("button", { name: /从这里/ })).toHaveCount(0);
    await header(page).getByRole("button", { name: AGENT }).click();
    await expect(header(page).getByRole("heading", { name: AGENT })).toBeVisible();
  });
});

test("模拟 daemon · 从消息开话题：主对话忙时也可以，普通任务仍是分出新任务", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await send(page, "再看一眼");
    await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
    const from = page.getByRole("button", { name: "从这里开话题" });
    await expect(page.getByRole("button", { name: "从这里分出新对话" })).toHaveCount(0);
    await from.last().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("从主对话开出")).toBeInViewport();
    await expect(header(page).getByRole("heading", { name: "新话题" })).toBeVisible();
    await expect(row(page, AGENT)).toContainText("6 个话题");
    // 收起话题，剩下的“再显示 n 个”才是任务列表的。
    await topics(page).click();
    // 正打开的话题仍留一行。
    await expect(group(page).getByRole("button", { name: /^再显示/ })).toHaveCount(0);
    await expect(row(page, "新话题")).toBeVisible();
    await showAll(page);
    await nav(page).getByText("总结这个项目", { exact: true }).click();
    await page.getByText("Tenon 管理跨设备会话。").hover();
    await expect(page.getByRole("button", { name: "从这里分出新对话" }).first()).toBeAttached();
    await expect(page.getByRole("button", { name: "从这里开话题" })).toHaveCount(0);
  });
});

test("模拟 daemon · 侧栏：默认收起，先列 3 个，收起时看得到状态，归档的不计数", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await expect(topics(page)).toHaveAttribute("aria-expanded", "false");
    await expect(row(page, "图标风格")).toBeHidden();
    await shots(page, "sidebar-closed");
    await topics(page).focus();
    await page.keyboard.press("Enter");
    const list = group(page).locator("ul [data-session-id]");
    await expect(list).toHaveCount(3);
    await expect(nav(page).getByText("栏目命名")).toHaveCount(0);
    await shots(page, "sidebar-open");
    await group(page).getByRole("button", { name: "再显示 2 个" }).click();
    await expect(list).toHaveCount(5);
    // 长标题在窄侧栏里截断，不撑开。
    const long = row(page, "官网首页要不要保留");
    expect((await long.boundingBox())!.x + (await long.boundingBox())!.width).toBeLessThanOrEqual((await nav(page).boundingBox())!.x + (await nav(page).boundingBox())!.width);
    await shots(page, "sidebar-all");

    // 话题在进行、等你处理或有新内容时，收起后总管行也看得到。
    await row(page, "图标风格").click();
    await send(page, "再说说首屏");
    await row(page, AGENT).click();
    await topics(page).click();
    await page.mouse.move(800, 600);
    await expect(row(page, AGENT).getByRole("img", { name: /^话题：/ })).toBeVisible();
    await expect(row(page, AGENT).getByRole("img", { name: "话题：有未读回复" })).toBeVisible();
    await shot(page, "topics-sidebar-unread");

    // 归档后不计数，搜索里标明属于哪个总管。
    await openTopic(page, "埋点口径");
    await row(page, "埋点口径").hover();
    await nav(page).getByRole("button", { name: "“埋点口径”的更多操作" }).click();
    await page.getByRole("menuitem", { name: "归档" }).click();
    await expect(row(page, AGENT)).toContainText("4 个话题");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("dialog", { name: "搜索对话、消息、项目和操作" }).getByRole("combobox")).toBeFocused();
    await page.keyboard.type("图标风格");
    await expect(page.getByRole("option", { name: /图标风格/ })).toContainText(`${AGENT} · 话题`);
    await page.keyboard.press("Escape");
  });
});

test("模拟 daemon · Domo 提议：选 Agent，单项失败不影响其他项，重试后都能打开", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const first = item(page, "定价页怎么写");
    await expect(first).toContainText("要定：写不写团队版");
    await expect(nav(page).getByText("定价页怎么写")).toHaveCount(0);
    await shots(page, "proposal");

    await first.getByRole("button", { name: "“定价页怎么写”的 Agent：Claude · Opus" }).click();
    const blocked = page.getByRole("menuitemradio", { name: /^pi/i });
    await expect(blocked).toHaveAttribute("aria-disabled", "true");
    await expect(blocked).toContainText("权限高于主对话，不能选");
    await shots(page, "assistant");
    await page.getByRole("menuitemradio", { name: /^codex/i }).first().click();
    await page.keyboard.press("Escape");
    await expect(first.getByRole("button", { name: /的 Agent：Codex/ })).toBeVisible();

    await page.getByRole("button", { name: "全部开始" }).click();
    await expect(item(page, "旧内容去留").getByRole("alert")).toHaveText("没能开始：Claude 没有启动成功");
    await expect(first).toContainText("已开始");
    await expect(item(page, "上线当天怎么切换")).toContainText("已开始");
    await expect(page.getByRole("button", { name: "全部开始" })).toHaveCount(0);
    await expect(header(page).getByRole("heading", { name: AGENT })).toBeVisible();
    await shots(page, "proposal-failed");
    await page.getByRole("button", { name: "开始“旧内容去留”" }).click();
    await expect(item(page, "旧内容去留")).toContainText("已开始");
    await expect(row(page, AGENT)).toContainText("8 个话题");
    await first.getByRole("button").click();
    await expect(header(page).getByRole("heading", { name: "定价页怎么写" })).toBeVisible();
    await expect(header(page).getByText("Codex")).toBeVisible();
    // 开始提议不算待处理的事。
    await expect(nav(page).getByText("定价页怎么写")).toHaveCount(1);
  });
});

test("模拟 daemon · 交回：两边互相跳到对应的一次，旧的标为已有更新", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    await openTopic(page, "发版流程");
    const handed = page.getByRole("region", { name: "已交给主对话" });
    const toMain = page.getByRole("button", { name: "去主对话" });
    await expect(handed).toHaveCount(2);
    await expect(handed.first()).toContainText("第 1 次交回");
    await expect(handed.first()).toContainText("已有更新");
    await expect(handed.last()).toContainText("第 2 次交回");
    await expect(handed.last()).not.toContainText("已有更新");
    // 第一轮只有文字，第二轮另有可展开的交回内容。
    const plain = page.locator(".tn-card").filter({ hasText: "建议分开发，官网可以随时撤回" });
    const full = page.locator(".tn-card").filter({ hasText: "第 1 次交回" });
    await expect(plain).toBeVisible();
    const a = (await plain.boundingBox())!, b = (await full.boundingBox())!;
    expect(a.x).toBeCloseTo(b.x, 0);
    expect(a.width).toBeLessThan(b.width);
    // 展开时标题留在原位，结论直接可见。放不下的遗留问题可以往下滚动查看。
    const card = handed.last();
    const top = (await card.boundingBox())!.y;
    await card.getByRole("button", { name: "查看内容" }).click();
    const conclusion = card.getByText(/官网和安装包分开发，官网先上线，观察一天。\s*安装包先放 5% 用户，没有新增崩溃再全量。/);
    const issue = card.getByText("回滚由谁拍板");
    await expect(conclusion).toBeInViewport({ ratio: 1 });
    await expect(issue).toBeVisible();
    await expect(issue).not.toBeInViewport({ ratio: 1 });
    expect(Math.abs((await card.boundingBox())!.y - top)).toBeLessThanOrEqual(1);
    await page.locator(".tn-feed").hover();
    await page.mouse.wheel(0, 180);
    await expect(issue).toBeInViewport({ ratio: 1 });
    expect((await card.boundingBox())!.y).toBeLessThan(top);
    await shots(page, "handed");

    await page.setViewportSize({ width: 1280, height: 520 });
    await toMain.first().click();
    await expect(header(page).getByRole("heading", { name: AGENT })).toBeVisible();
    const results = page.getByRole("region", { name: "来自话题“发版流程”" });
    await expect(results.filter({ hasText: "第 1 次" })).toBeInViewport();
    // 结论默认收起，要看再展开。
    const old = results.filter({ hasText: "第 1 次" });
    await expect(old).toContainText("已有更新");
    await expect(old).not.toContainText("官网先上线");
    await old.getByRole("button", { name: "查看内容" }).click();
    await expect(old).toContainText("官网先上线");
    const latest = results.filter({ hasText: "第 2 次" });
    await latest.scrollIntoViewIfNeeded();
    await expect(latest).toContainText("主对话已收到");
    await page.setViewportSize({ width: 1280, height: 1100 });
    await shots(page, "back");
    await latest.getByRole("button", { name: "打开话题" }).click();
    await expect(header(page).getByRole("heading", { name: "发版流程" })).toBeVisible();
    await expect(handed.last()).toBeInViewport();

    // 再交回一次，前一次变成旧的。
    await send(page, "再交回一次");
    await expect(handed).toHaveCount(3);
    await expect(handed.nth(1)).toContainText("已有更新");
    await toMain.nth(2).click();
    await expect(results.filter({ hasText: "第 3 次" })).toBeInViewport();
  });
});

test("模拟 daemon · 快满提醒：可以接着开新话题并归档当前，关掉后不再出现", async () => {
  await withDesktop("mock", async (start) => {
    const page = await open(start);
    const title = "官网首页要不要保留现在的长页面结构";
    const hint = page.getByRole("note").filter({ hasText: "这个话题的上下文快满了" });
    await openTopic(page, "图标风格");
    await expect(hint).toHaveCount(0);
    await openTopic(page, title);
    await expect(hint).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: /整理/ })).toHaveCount(0);
    await shots(page, "full");
    await page.setViewportSize({ width: 760, height: 820 });
    await shot(page, "topics-full-narrow");
    await page.setViewportSize({ width: 1280, height: 820 });
    await hint.getByRole("button", { name: "关闭" }).click();
    await expect(hint).toHaveCount(0);
    await openTopic(page, "图标风格");
    await openTopic(page, title);
    await expect(hint).toHaveCount(0);

    await page.evaluate(() => localStorage.removeItem("tenon:shell"));
    await page.reload();
    await row(page, AGENT).click();
    await openTopic(page, title);
    await hint.getByRole("button", { name: "开新话题并归档当前" }).click();
    await expect(page.getByText("从主对话开出")).toBeVisible();
    await expect(header(page).getByRole("heading", { name: title })).toHaveCount(0);
    await expect(row(page, AGENT)).toContainText("5 个话题");
    await expect(nav(page).getByText(title)).toHaveCount(0);
  });
});

test("模拟 daemon · Domo 的面板：按项目工作的面板可以换负责的项目", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await open(start);
    await electron().evaluate(({ dialog }) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: ["/Users/demo/plugins/probe"] })) as typeof dialog.showOpenDialog;
    });
    await entries(page).getByRole("button", { name: "插件", exact: true }).click();
    await page.getByRole("button", { name: "从目录安装…" }).click();
    await page.getByRole("dialog", { name: "安装 Probe？" }).getByRole("button", { name: "安装" }).click();
    await page.getByRole("listitem", { name: "插件 Probe" }).getByRole("checkbox", { name: "启用" }).click();
    await page.keyboard.press("Escape");
    const side = page.getByRole("complementary", { name: "右侧边栏" });
    // 任务面板默认打开，其他面板作为页签加进来。
    await side.getByRole("button", { name: "打开面板" }).click();
    await page.getByRole("menuitem", { name: "项目文件夹" }).click();
    const project = side.getByRole("button", { name: "项目：tenon" });
    await project.click();
    await page.getByRole("menuitemradio", { name: "website" }).click();
    await expect(side.getByRole("button", { name: "项目：website" })).toBeVisible();
    await expect(side.getByRole("tab")).toHaveCount(2);
    await side.getByRole("button", { name: "项目：website" }).click();
    await expect(page.getByRole("menuitemradio", { name: "Domo 的文件夹" })).toBeVisible();
    await shot(page, "topics-panel-project");
  });
});

test("真实 daemon · 话题：建好后发出第一句，归档并重启后仍能从结论打开", async () => {
  await withDesktop("topics", async (start, home) => {
    const project = join(home, "sample");
    mkdirSync(project);
    const { id: projectId } = tenon(home, "project", "add", project);
    const daemon = fork(resolve("e2e/delegation-daemon.mjs"), ["--collaboration"], { env: { ...process.env, TENON_HOME: home } });
    try {
      await once(daemon, "message", { signal: AbortSignal.timeout(10_000) });
      tenon(home, "plugin", "enable", "super-agent");
      const lead = tenon(home, "runtime", "list").runtimes.find((runtime: { harness: string }) => runtime.harness === "lead").id;
      tenon(home, "session", "create", "--runtime", lead, "--title", "Domo 甲", "--plugin", "super-agent", "--managed-project", projectId);
      const page = await start();
      await row(page, "Domo 甲").click();
      await openTopicButton(page).click();
      await send(page, "先聊聊域名");
      await expect(page.getByRole("main").getByText("完成：先聊聊域名", { exact: true })).toBeVisible();
      await expect(header(page).getByRole("heading", { name: "先聊聊域名" })).toBeVisible();
      await send(page, "交回结论");
      await expect(page.getByRole("main").getByText("完成：已交回", { exact: true })).toBeVisible();
      // 交回之后又聊了几句，那张卡片不在最下面。
      for (const text of ["第一句", "第二句", "第三句", "第四句"]) {
        await send(page, text);
        await expect(page.getByRole("main").getByText("完成：" + text, { exact: true })).toBeVisible();
      }
      const { sessions }: ListSessionsResult = tenon(home, "session", "list");
      tenon(home, "session", "archive", sessions.find((session) => session.topicOf)!.id);

      const reopened = await start();
      await reopened.setViewportSize({ width: 1280, height: 520 });
      await row(reopened, "Domo 甲").click();
      await reopened.getByRole("region", { name: /^来自话题/ }).getByRole("button", { name: "打开话题" }).click();
      await expect(header(reopened).getByRole("heading", { name: "先聊聊域名" })).toBeVisible();
      await expect(reopened.getByRole("region", { name: "已交给主对话" })).toBeInViewport();
      await expect(reopened.getByText("完成：第四句", { exact: true })).not.toBeInViewport();
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
