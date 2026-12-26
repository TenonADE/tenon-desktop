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
    try {
      await once(daemon, "message", { signal: AbortSignal.timeout(10_000) });
      const { runtimes }: ListRuntimesResult = tenon(home, "runtime", "list");
      const worker = runtimes.find((runtime) => runtime.harness === "worker")!.id;

      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      const picker = page.getByRole("button", { name: "Lead", exact: true });
      await picker.click();
      const target = page.getByRole("menuitemradio", { name: /^worker\/e2e/ });
      await expect(target).toContainText("探测中");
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
      const card = page.getByRole("button", { name: "交给 Worker" });
      await expect(card).toContainText("已完成");
      await expect(card).toContainText("权限：让助手自己判断");
      await expect(card).toContainText("结果已交给本对话");
      await expect(card).toContainText("结果：完成：核对 README 中的测试命令。");
      await shot(page, "delegation-card");

      // 受托会话是连上之后才建的，点卡片后补进侧栏并显示来源。
      await card.click();
      const source = page.locator(".tn-feed").getByRole("button", { name: "来自「请同事核对测试命令」的交办" });
      await expect(source).toHaveCount(1);
      await expect(source).toBeVisible();
      await expect(page.getByText("完成：核对 README 中的测试命令。", { exact: true })).toBeVisible();
      await expect(page.locator("header").getByText("Worker")).toBeVisible();
      await shot(page, "delegation-child");
      await source.click();
      await expect(card).toBeVisible();

      // 交接：等回执唤醒的那一轮结束，选 Worker 后发送，在新对话里带上首句。原对话留下去向。
      await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
      await page.getByRole("main").locator("button[data-harness]").click();
      await target.click();
      await page.keyboard.press("Escape");
      await send(page, "接着核对构建命令");
      await expect(page.getByText("完成：接着核对构建命令", { exact: true })).toBeVisible();
      await page.getByRole("region", { name: "接着「请同事核对测试命令」继续" }).getByRole("button", { name: "打开原对话" }).click();
      await expect(page.locator("header").getByText("Lead")).toBeVisible();
      await page.getByRole("button", { name: "已交给「接着核对构建命令」接着做" }).click();
      await expect(page.getByRole("region", { name: "接着「请同事核对测试命令」继续" })).toBeVisible();
      await expect(page.locator("header").getByText("Worker")).toBeVisible();
      await shot(page, "delegation-handoff");
      await page.getByRole("button", { name: "新对话", exact: true }).click();
      await picker.click();
      await expect(target).toHaveText("Workere2e可用");
    } finally {
      if (daemon.exitCode === null && daemon.signalCode === null) {
        const exited = once(daemon, "exit");
        daemon.kill("SIGTERM");
        await exited;
      }
    }
  });
});
