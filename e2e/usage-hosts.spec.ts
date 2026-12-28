import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { delayCommand, entries, freePort, openAddComputer, shot, startDaemon, stop, tenon, toggleComputers, withDesktop } from "./desktop";

// 只放自编的 Agent 记录，让两个真实 daemon 各自扫描。第二台有一条与第一台相同的历史。
function prepare(home: string, name: string, count: number, now: number) {
  const dir = join(home, ".claude/projects/demo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(home, "config.json"), JSON.stringify({ projects: [], device: { name } }));
  const rows = Array.from({ length: count }, (_, i) => JSON.stringify({
    type: "assistant", requestId: i ? randomUUID() : "shared", sessionId: i ? name : "shared",
    timestamp: new Date(now - i * 90_000).toISOString(),
    message: { model: "claude-sonnet-4-6", usage: { input_tokens: 120 + i % 500, output_tokens: 30 + i % 100 } },
  }));
  writeFileSync(join(dir, "sample.jsonl"), rows.join("\n") + "\n");
}

test("用量 · 两个 daemon 合计、取消勾选、重新勾选和离线", async () => {
  await withDesktop("usage-hosts", async (start, home) => {
    const remote = join(home, "b");
    const now = Date.now();
    const local = "笔记本 · 开发与集成测试专用 · Development-and-Integration-Testing-MacBook-Pro-2026-Arm64-Continuous-Integration";
    prepare(home, local, 12, now);
    prepare(remote, "工作站", 55_349, now);
    const port = await freePort();
    tenon(remote, "lan", "enable", "--port", String(port));
    const a = await startDaemon(home, home, true);
    let b;
    try {
      b = await startDaemon(remote, remote, true);
      const page = await start();
      const invite = new URL(tenon(remote, "pair").link);
      invite.searchParams.set("addr", "127.0.0.1:" + port);
      await openAddComputer(page);
      const pairing = page.getByRole("dialog", { name: "添加电脑" });
      await pairing.getByLabel("配对链接").fill(invite.toString());
      await pairing.getByRole("button", { name: "配对并连接" }).click();
      await expect(pairing).toBeHidden();
      const entry = entries(page).getByRole("button", { name: "用量", exact: true });
      const panel = page.frameLocator('iframe[title="用量"]');
      const summary = panel.locator(".updated");
      const total = panel.locator(".metric.requests .metric-val");
      const open = performance.now();
      await entry.click();
      await expect(total).toBeVisible();
      console.log("usage first ms", Math.round(performance.now() - open));
      await expect(page.getByRole("button", { name: /^电脑：/ })).toHaveCount(0);
      await expect(summary).toContainText("已汇总 2/2 台");
      // 扩大范围时确认两台都还没有返回前保留旧汇总，缩小范围无需重新读盘。
      const oldTotal = await total.innerText();
      await delayCommand(page, "PluginPanelMessage", 2200);
      await panel.getByRole("button", { name: "全部", exact: true }).click();
      await expect(panel.locator("#progress")).toContainText("正在读取「全部」，下方仍显示「7 天」的用量");
      await expect(total).toHaveText(oldTotal);
      await expect(panel.locator(".chart")).toBeVisible();
      await toggleComputers(page, "工作站");
      await expect(summary).toContainText("已汇总 1/1 台");
      await expect(total).toHaveText("12");
      await expect(panel.locator("#progress")).toContainText("下方仍显示「7 天」的用量");
      await toggleComputers(page, "工作站");
      await expect(total).toHaveText("55,360");
      await expect(panel.locator("#progress")).not.toContainText("下方仍显示");
      await panel.getByRole("button", { name: "请求数", exact: true }).click();
      await panel.getByRole("button", { name: "电脑", exact: true }).click();
      // 再打开，计入页面加载、已有缓存的增量扫描、传输、去重、计价和呈现。
      await entry.click();
      await expect(total).toHaveCount(0);
      const before = performance.now();
      await entry.click();
      await expect(total).toContainText("55,360");
      console.log("usage all ms", Math.round(performance.now() - before));
      await expect(summary).toContainText("已汇总 2/2 台");
      await expect(panel.getByRole("row", { name: /工作站/ })).toContainText("55,348");
      const localRow = panel.getByRole("row", { name: /笔记本/ });
      await expect(localRow).toContainText("12");
      const computerIcon = localRow.locator(".computer img").first();
      await expect(computerIcon).toHaveAttribute("src", /^data:image\/png;base64,/);
      expect(await computerIcon.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(96);
      const mark = localRow.getByRole("img", { name: "本机" });
      await expect(mark).toHaveAttribute("title", "本机");
      await expect(panel.getByRole("table").getByRole("img", { name: "本机" })).toHaveCount(1);
      expect(await localRow.getByText(local).evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
      const icon = await mark.evaluate(el => ({
        size: parseFloat(getComputedStyle(el).getPropertyValue("--tn-size-icon")),
        width: el.getBoundingClientRect().width,
        height: el.getBoundingClientRect().height,
        loaded: (el as HTMLImageElement).naturalWidth > 0,
        fits: el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right,
      }));
      expect(icon.size).toBeGreaterThan(0);
      expect(icon).toMatchObject({ width: icon.size, height: icon.size, loaded: true, fits: true });
      const capture = async (state: string) => {
        for (const appearance of ["light", "dark"] as const) {
          await page.evaluate(value => window.tenon!.setTheme({ appearance: value }), appearance);
          await expect(panel.locator("html")).toHaveAttribute("data-appearance", appearance);
          await page.mouse.move(700, 40);
          await shot(page, "usage-" + state + "-" + appearance);
        }
      };
      await capture("both");
      // 近一年已经在查看端，收窄日期不重传历史。切换时仍保留当前分组、图表、电脑标记。
      await panel.getByRole("button", { name: "今天", exact: true }).click();
      await expect(panel.locator(".chart")).toBeVisible();
      await expect(mark).toBeVisible();
      await expect(panel.locator(".column")).toHaveCount(24);
      await expect(total).not.toContainText("55,360");
      await panel.getByRole("button", { name: "全部", exact: true }).click();
      await expect(total).toContainText("55,360");
      await toggleComputers(page, "工作站");
      await expect(summary).toContainText("已汇总 1/1 台");
      await expect(total).toHaveText("12");
      await toggleComputers(page, "工作站", "笔记本");
      await expect(total).toContainText("55,349");
      await toggleComputers(page, "笔记本");
      await expect(total).toContainText("55,360");
      await stop(b, "SIGTERM");
      await expect(summary).toContainText("已汇总 1/2 台");
      await expect(panel.getByRole("status")).toContainText("工作站离线");
      await expect(total).toHaveText("12");
      await capture("offline");
    } finally {
      if (b) await stop(b, "SIGTERM");
      await stop(a, "SIGTERM");
    }
  });
});
