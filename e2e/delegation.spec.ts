import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult } from "@tenonade/protocol";
import { send, shot, tenon, withDesktop } from "./desktop";

test("真实 daemon · 委派卡片、受托会话来源与交接", async () => {
  test.setTimeout(90_000);
  await withDesktop("delegation", async (start, home) => {
    const project = join(home, "sample");
    mkdirSync(project);
    tenon(home, "project", "add", project);
    // 先起带模拟 Runtime 的 daemon，桌面端连上已有的 socket，不再自己启动。
    const daemon = fork(resolve("e2e/delegation-daemon.mjs"), [], { env: { ...process.env, TENON_HOME: home } });
    const turns: { sessionId: string; text: string }[] = [];
    daemon.on("message", (message) => { if (typeof message === "object") turns.push(message as (typeof turns)[number]); });
    const received = (id: string) => turns.filter(({ sessionId }) => sessionId === id).map(({ text }) => text);
    try {
      await once(daemon, "message", { signal: AbortSignal.timeout(10_000) });
      const { runtimes }: ListRuntimesResult = tenon(home, "runtime", "list");
      const worker = runtimes.find((runtime) => runtime.harness === "worker")!.id;

      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      const picker = page.getByRole("button", { name: "Lead", exact: true });
      await picker.click();
      const target = page.getByRole("menuitemradio", { name: /^worker\/e2e/ });
      await expect(target).toContainText("检测中");
      daemon.send("fail-discovery");
      await expect(target).toContainText("失败：worker offline");
      await page.keyboard.press("Escape");
      await send(page, "请同事核对测试命令");
      await expect(page.getByText("完成：请同事核对测试命令", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
      const { sessions }: ListSessionsResult = tenon(home, "session", "list");
      const parent = sessions.find((session) => session.title === "请同事核对测试命令")!;

      // CLI 发起委派，发起会话里的卡片随回执更新。
      const delegation = tenon(home, "delegate", "--from", parent.id, "--runtime", worker, "--task", "核对 README 中的测试命令。");
      expect(delegation).toMatchObject({ type: "Delegation", parentSessionId: parent.id, childSessionId: expect.any(String) });
      const card = page.getByRole("button", { name: "委派给 Worker" });
      await expect(card).toContainText("已完成");
      const row = page.locator("[data-reveal]", { has: card });
      await expect(row).toContainText("完成：核对 README 中的测试命令。");
      await expect(row).not.toContainText("权限：自动");
      const details = row.getByRole("button", { name: /^(展开|收起)$/ });
      await expect(details).toHaveAttribute("aria-expanded", "false");
      await details.click();
      await expect(row).toContainText("权限：自动");
      await expect(row.getByText("结果已交给本对话", { exact: true })).toBeVisible();
      await details.click();
      await shot(page, "delegation-card");

      // 受托会话是连上之后才建的，点卡片后补进侧栏并显示来源。
      await card.click();
      const source = page.locator(".tn-feed").getByRole("button", { name: "来自“请同事核对测试命令”的委派" });
      await expect(source).toHaveCount(1);
      await expect(source).toBeVisible();
      await expect(page.getByText("完成：核对 README 中的测试命令。", { exact: true })).toBeVisible();
      await expect(page.locator("header").getByText("Worker")).toBeVisible();
      await shot(page, "delegation-child");
      await source.click();
      await expect(card).toBeVisible();

      // 交接：等回执唤醒的那一轮结束，选 Worker 后发送，在新对话里带上首句。原对话留下去向。
      await expect.poll(() => received(parent.id).length).toBe(2);
      await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
      // 再派一个，交接时还没回来。
      tenon(home, "delegate", "--from", parent.id, "--runtime", worker, "--task", "核对构建脚本，等通知再交回。");
      await expect(card).toHaveCount(2);
      await expect(card.last()).toContainText("进行中");
      await page.getByRole("main").locator("button[data-harness]").click();
      await target.click();
      await page.keyboard.press("Escape");
      await send(page, "接着核对构建命令");
      await expect(page.getByText("完成：接着核对构建命令", { exact: true })).toBeVisible();
      await page.getByRole("region", { name: "接着“请同事核对测试命令”继续" }).getByRole("button", { name: "打开原对话" }).click();
      await expect(page.locator("header").getByText("Lead")).toBeVisible();
      const carried = page.getByRole("region", { name: "接着“请同事核对测试命令”继续" });
      await page.getByRole("button", { name: "已交给“接着核对构建命令”接着做" }).click();
      await expect(carried).toBeVisible();
      await expect(page.locator("header").getByText("Worker")).toBeVisible();
      await shot(page, "delegation-handoff");

      // 只有没回来的任务由新对话接手，从任务卡能跳过去。
      await carried.getByRole("button", { name: "打开原对话" }).click();
      const taken = page.getByRole("button", { name: "现在由“接着核对构建命令”接手" });
      await expect(taken).toHaveCount(1);
      await expect(card.last()).toContainText("进行中");
      await shot(page, "delegation-taken-over");
      await taken.click();
      await expect(carried).toBeVisible();

      // 做完后结果只送到新对话。原对话的卡片更新，但不再开一轮，之后收到的只有用户自己说的话。
      const next = (tenon(home, "session", "list") as ListSessionsResult).sessions.find((session) => session.title === "接着核对构建命令")!;
      expect(received(next.id)).toHaveLength(1);
      const before = received(parent.id);
      daemon.send("finish");
      await expect.poll(() => received(next.id).length).toBe(2);
      expect(received(next.id)[1]).toContain('<tenon-event kind="receipt">');
      expect(received(next.id)[1]).toContain("完成：核对构建脚本，等通知再交回。");
      await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
      await carried.getByRole("button", { name: "打开原对话" }).click();
      await expect(card.last()).toContainText("已完成");
      await expect(taken).toBeVisible();
      await send(page, "原对话接着聊");
      await expect(page.getByText("完成：原对话接着聊", { exact: true })).toBeVisible();
      expect(received(parent.id)).toEqual([...before, "原对话接着聊"]);
      expect(received(next.id)).toHaveLength(2);
      await page.getByRole("button", { name: "新对话", exact: true }).click();
      // 换过 Agent 后，新对话沿用换到的那个。
      await page.getByRole("main").locator("button[data-harness]").click();
      await expect(target).toHaveText("Workere2e可用");
      await expect(target).toHaveAttribute("aria-checked", "true");
    } finally {
      if (daemon.exitCode === null && daemon.signalCode === null) {
        const exited = once(daemon, "exit");
        daemon.kill("SIGTERM");
        await exited;
      }
    }
  });
});
