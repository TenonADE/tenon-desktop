import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { delayCommand, mockOnline, openAddComputer, peerDaemon, send, showActivity, startDaemon, stop, tenon, withDesktop } from "./desktop";

const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const palette = (page: Page) => page.getByRole("dialog", { name: "搜索对话、消息、项目和操作" });
const input = (page: Page) => palette(page).getByRole("combobox");
const messages = (page: Page) => palette(page).getByRole("group", { name: "消息内容" });
const hits = (page: Page) => messages(page).getByRole("option");
const active = (page: Page) => palette(page).locator("[role=option][data-highlighted]");
const feed = (page: Page) => page.locator(".tn-feed");
async function search(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toBeFocused();
  await page.keyboard.type(text);
}

test("模拟 daemon · 搜消息内容：只用键盘跳到很早的消息，折叠的代码展开到命中的那一行", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await showActivity(page);
    const unread = page.getByRole("navigation").locator("[data-session-id]").filter({ hasText: "整理依赖版本（长任务）" }).getByRole("img", { name: "有未读回复" });
    await expect(unread).toHaveCount(1);
    await search(page, "p2 有 3");
    await expect(hits(page)).toHaveCount(1);
    await expect(hits(page)).toContainText("整理依赖版本（长任务）");
    await expect(hits(page)).toContainText("本机");
    await expect(hits(page)).toContainText("/ tenon");
    await expect(hits(page)).toContainText("Agent：");
    await expect(hits(page).locator("mark")).toHaveText("p2 有 3");
    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    // 这个对话有几百条，打开时停在末尾，要的是第 2 轮。
    await expect(feed(page).getByText("p2 有 3 个依赖落后")).toBeInViewport();
    expect(await page.evaluate(() => [...CSS.highlights.get("found") ?? []].join())).toBe("p2 有 3");
    await expect.poll(() => page.evaluate(() => CSS.highlights.has("found"))).toBe(false);
    // 没看到末尾，新回复仍是未读。
    await expect(unread).toHaveCount(1);

    await search(page, "RETRY5");
    await expect(hits(page)).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(feed(page).getByText("retry5")).toBeInViewport();
    // 展开后留在原位，不回到末尾。
    await page.waitForTimeout(600);
    await expect(feed(page).getByText("retry5")).toBeInViewport();

    // 搜到受托任务首句（来源卡）也能定位并高亮，且来源只出现一次。
    await search(page, "pnpm bench");
    const sourceHit = hits(page).filter({ hasText: "受托：跑基准" }).first();
    await expect(sourceHit).toBeVisible();
    await sourceHit.click();
    await expect(palette(page)).toHaveCount(0);
    await expect(feed(page).getByText("跑一遍 pnpm bench，汇总各用例的耗时。")).toBeInViewport();
    await expect(feed(page).getByRole("button", { name: "来自“并行跑基准”的委派" })).toHaveCount(1);
    expect(await page.evaluate(() => [...CSS.highlights.get("found") ?? []].join())).toBe("pnpm bench");
    await feed(page).getByText("跑一遍 pnpm bench，汇总各用例的耗时。").click();
    const source = feed(page).getByRole("button", { name: "来自“并行跑基准”的委派" });
    await source.locator("svg").first().click();
    await expect(page.locator("header")).toContainText("并行跑基准");
  });
});

test("模拟 daemon · 长气泡只预览十行，搜索末尾自动展开，收起后留在原消息", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    // 长代码回复让这条消息能完全滚出虚拟列表的视口。
    const text = "长代码 firstline\n" + "中间一行\n".repeat(120) + "lastline";
    await send(page, text);
    await expect(feed(page).getByText("每一档都有上限，不会越等越久。")).toBeVisible();
    const bubble = feed(page).locator(".bg-mine");
    await search(page, "firstline");
    await hits(page).first().click();
    const expand = bubble.getByRole("button", { name: "展开全部" });
    await expect(expand).toBeInViewport();
    expect(await bubble.locator(".tn-clamp").evaluate(node =>
      Math.round(node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight)))).toBe(10);
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", { value: async (value: string) => { document.body.dataset.copied = value; } });
    });
    await feed(page).locator(".tn-mine-meta").getByRole("button", { name: "复制" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-copied", text);

    await search(page, "lastline");
    await hits(page).first().click();
    const collapse = bubble.getByRole("button", { name: "收起", exact: true });
    await expect(collapse).toBeInViewport();
    await expect(feed(page)).not.toHaveAttribute("data-jump", /.*/);
    expect(await page.evaluate(() => [...CSS.highlights.get("found") ?? []].join())).toBe("lastline");
    await collapse.click();
    await expect(expand).toBeInViewport();
    await expect(feed(page)).not.toHaveAttribute("data-jump", /.*/);
    await expect(bubble).toBeInViewport({ ratio: 1 });
  });
});

test("模拟 daemon · 搜消息内容：已归档的话题、Domo 主对话和另一台电脑上的对话都能跳过去", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    for (const [text, from, note] of [
      ["建议用中文", "栏目命名", "已归档"],
      ["改版分三块", "Domo：官网改版", "本机"],
      ["移动端构建", "检查移动端构建", "MacBook"],
    ] as const) {
      await search(page, text);
      const hit = hits(page).filter({ hasText: from }).first();
      await expect(hit).toContainText(note);
      await hit.click();
      await expect(palette(page)).toHaveCount(0);
      await expect(page.locator("header")).toContainText(from);
      await expect(feed(page).getByText(text).first()).toBeInViewport();
    }
  });
});

test("模拟 daemon · 搜消息内容：在单个对话里继续找，能加载更早的，也能回到全部结果", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await search(page, "个依赖落后");
    const inside = palette(page).getByRole("option", { name: /^在这个对话里继续找/ });
    await expect(hits(page)).toHaveCount(4);
    await page.keyboard.press("ArrowUp");
    await expect(inside).toHaveAttribute("data-highlighted");
    await page.keyboard.press("Enter");
    await expect(palette(page).getByText("只搜“整理依赖版本（长任务）”")).toBeVisible();
    await expect(input(page)).toBeFocused();
    const earlier = palette(page).getByRole("option", { name: "继续加载更早的" });
    await expect(hits(page)).toHaveCount(21);
    await page.keyboard.press("ArrowUp");
    await expect(earlier).toHaveAttribute("data-highlighted");
    await page.keyboard.press("Enter");
    await expect(hits(page)).toHaveCount(41);
    // 接着往下选，不跳回开头。
    await expect(active(page)).toContainText("p60 有 1");
    for (const count of [61, 80]) {
      await earlier.click();
      await expect(hits(page)).toHaveCount(count);
    }
    await expect(earlier).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(inside).toBeVisible();
    await expect(input(page)).toHaveValue("个依赖落后");
    await expect(input(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
  });
});

test("模拟 daemon · 搜消息内容：一台没连上时先列其他电脑的，连上后补在后面，选中的不变", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await mockOnline(page, "MacBook", false);
    await search(page, "冒烟");
    const missing = palette(page).getByRole("status").filter({ hasText: "没有搜到 MacBook" });
    await expect(missing).toBeVisible();
    await expect(palette(page).getByText(/^没有找到。这里搜/)).toBeVisible();
    await expect(palette(page).getByText(/不搜命令输出、代码改动和思考过程/)).toBeVisible();

    await input(page).fill("构建");
    await expect(hits(page).first()).toBeVisible();
    await expect(messages(page)).not.toContainText("MacBook /");
    while (!await active(page).locator("mark").count()) await page.keyboard.press("ArrowDown");
    const chosen = await active(page).innerText();
    const before = await hits(page).count();
    await page.getByRole("button", { name: "MacBook 的更多操作", includeHidden: true }).dispatchEvent("click");
    await page.getByRole("menuitem", { name: "恢复在线", includeHidden: true }).dispatchEvent("click");
    await expect(missing).toHaveCount(0);
    await expect.poll(() => hits(page).count()).toBeGreaterThan(before);
    await expect(hits(page).last()).toContainText("MacBook");
    expect(await active(page).innerText()).toBe(chosen);
  });
});

test("模拟 daemon · 搜消息内容：搜索词太长时写明，不发请求，改短后照常搜", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await search(page, "");
    await input(page).fill("长".repeat(257));
    await expect(palette(page)).toContainText("搜索词最多 256 个字");
    await input(page).fill("p2 有 3");
    await expect(hits(page)).toHaveCount(1);
    await expect(palette(page)).not.toContainText("搜索词最多");
  });
});

test("模拟 daemon · 搜消息内容：版本太旧的和搜索出错的电脑分别写明，不说成没有结果", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await openAddComputer(page);
    await page.getByLabel("配对链接", { exact: true }).fill("tenon://pair?v=1&id=studio&pk=2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y&secret=AAECAwQFBgcICQoLDA0ODw&addr=127.0.0.1%3A43127");
    await page.getByRole("button", { name: "配对并连接" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const note = (text: string) => palette(page).getByRole("status").filter({ hasText: text });
    await search(page, "冒烟");
    await expect(hits(page)).toHaveCount(1);
    await expect(note("没有搜到 studio 上的消息内容：那里的 Tenon 版本太旧")).toBeVisible();
    await expect(note("搜索出错")).toHaveCount(0);

    // 让接下来的搜索都出错。
    await page.evaluate(() => {
      const parse = JSON.parse;
      JSON.parse = (text: string, ...rest) => {
        const message = parse(text, ...rest);
        return message?.result?.type === "MessageMatches"
          ? { type: "Error", requestId: message.requestId, error: { type: "CommandError", code: "Internal", message: "database is locked" } } : message;
      };
    });
    await input(page).fill("冒烟测试");
    await expect(note("没有搜到 本机、MacBook 上的消息内容：搜索出错")).toBeVisible();
    await expect(palette(page).getByText("没有找到。只搜了对话标题和项目名称，没有搜消息内容")).toBeVisible();
  });
});

test("真实 daemon · 搜消息内容：还没读过的归档长对话，全部载入后停在很早的那条", async () => {
  await withDesktop("search-archived", async (start, home) => {
    const project = join(home, "sample");
    mkdirSync(project);
    const { id: projectId } = tenon(home, "project", "add", project);
    const daemon = await peerDaemon(home, "a-host", "worker");
    try {
      const { id } = tenon(home, "session", "create", "--project", projectId, "--runtime", tenon(home, "runtime", "list").runtimes[0].id, "--title", "很久以前");
      const say = (text: string) => expect(() => tenon(home, "send", id, text)).toPass();
      await say("开头的暗号");
      for (let i = 0; i < 30; i++) await say(`第 ${i} 段\n${"说明。\n".repeat(8)}`);
      await expect(() => tenon(home, "session", "archive", id)).toPass();
      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      await expect(box(page)).toBeFocused();
      await search(page, "的暗号");
      const hit = hits(page).filter({ hasText: "你：" });
      await expect(hit).toContainText("已归档");
      await hit.click();
      const said = feed(page).getByText("开头的暗号", { exact: true });
      await expect(said).toBeInViewport();
      await page.waitForTimeout(1000);
      await expect(said).toBeInViewport();
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("真实 daemon · 搜消息内容：快速改词时旧词的请求作废，结果不会出现", async () => {
  await withDesktop("search", async (start, home) => {
    const project = join(home, "sample");
    mkdirSync(project);
    tenon(home, "project", "add", project);
    const daemon = await startDaemon(home);
    try {
      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      await send(page, "先看青苹果，再看红橘子");
      await expect(feed(page).getByText("先看青苹果，再看红橘子")).toBeVisible();
      await delayCommand(page, "SearchMessages", 1000);
      await page.evaluate(() => {
        const seen = new Set<string>();
        Object.assign(window, { seen });
        new MutationObserver(() => document.querySelectorAll("mark").forEach((mark) => seen.add(mark.textContent))).observe(document.body, { subtree: true, childList: true, characterData: true });
      });
      await search(page, "青苹果");
      // 旧请求已经发出，还没回来。
      await page.waitForTimeout(600);
      await input(page).fill("红橘子");
      await expect(palette(page).getByRole("status", { name: "加载中" })).toBeVisible();
      await expect(hits(page).locator("mark")).toHaveText("红橘子");
      await page.waitForTimeout(600);
      expect(await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])).toEqual(["红橘子"]);
      await expect(hits(page)).toContainText("你：");
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});
