import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { Message, SessionEvent } from "@tenonade/protocol";
import { TRANSPORT_PORT_MESSAGE } from "../src/shared/bridge";
import { chooseRuntime, disconnected, send, shot, tenon, withDesktop } from "./desktop";

declare global {
  interface Window {
    received: SessionEvent[];
  }
}

// 等首屏实际连上后刷新一次，旁听渲染层收到的原始事件。这里不改帧、不代发协议请求。
async function observe(page: Page) {
  await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
  await page.addInitScript((tag) => {
    window.received = [];
    window.addEventListener("message", ({ data: marker, ports }) => {
      if (marker?.type !== tag) return;
      ports[0]?.addEventListener("message", ({ data }) => {
        if (typeof data !== "string") return;
        const frame: Message = JSON.parse(data);
        if (frame.type === "StreamData") window.received.push(frame.event);
      });
    });
  }, TRANSPORT_PORT_MESSAGE);
  await page.reload();
  await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
}

async function completed(page: Page, turns: number) {
  await page.waitForFunction((count) =>
    window.received.filter((event) => event.type === "TurnEnded").length >= count, turns, { timeout: 90_000 });
  const events = await page.evaluate(() => window.received);
  const ends = events.filter((event) => event.type === "TurnEnded");
  expect(ends.map((event) => event.status), ends.at(-1)?.reason).toEqual(Array(turns).fill("completed"));
  await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
  return events;
}

async function approve(page: Page, harness: string, project: string, target: string) {
  const prompt = harness === "claude"
    ? "只用一次 Write 在 " + target + " 写入 ok，不换行。完成只回复 done。"
    : "请用 require_escalated 请求人工审批，只执行 touch tenon-e2e-ok。完成只回复 done。";
  await send(page, prompt);
  await page.waitForFunction(() =>
    window.received.some((e) => e.type === "ApprovalRequested") ||
    window.received.filter((e) => e.type === "TurnEnded").length >= 2, null, { timeout: 90_000 });
  const events = await page.evaluate(() => window.received);
  const request = events.find((event) => event.type === "ApprovalRequested");
  if (!request) throw new Error(harness + " 未请求工具审批");
  expect(events.filter((e) => e.type === "ApprovalRequested")).toHaveLength(1);
  await expect(page.getByText("等待你审批")).toBeVisible();
  await shot(page, harness + "-approval");

  // 只允许本次临时目录的预期操作。即使模型返回其他命令也不能点允许。
  const lines = request.prompt.split("\n");
  if (harness === "claude") {
    expect(lines.at(-2)).toBe("Write");
    expect(JSON.parse(lines.at(-1)!)).toEqual({ file_path: target, content: "ok" });
  } else {
    expect(lines[0]).toMatch(/^(command|humanCommand)$/);
    expect(lines[1]).toMatch(/^(?:touch tenon-e2e-ok|(?:\/opt\/homebrew)?\/bin\/(?:zsh|bash|sh) -l?c 'touch tenon-e2e-ok')$/);
    expect(lines[2]).toBe("cwd: " + project);
  }
  expect(existsSync(target)).toBe(false);
  await page.getByRole("button", { name: /^允许/ }).click();
  const decision = page.getByText("已允许", { exact: true });
  await expect(decision).toBeVisible();
  expect(await decision.evaluate((el) => el.clientHeight <= el.parentElement!.clientHeight)).toBe(true);
  const done = await completed(page, 2);
  expect(done).toContainEqual(expect.objectContaining({
    type: "ApprovalDecided", approvalId: request.approvalId, decision: "allow",
  }));
  expect(done).toContainEqual(expect.objectContaining({
    type: "ToolFinished", toolCallId: request.toolCallId, success: true,
  }));
  expect(readFileSync(target, "utf8")).toBe(harness === "claude" ? "ok" : "");
  await shot(page, harness + "-allowed");
  return done;
}

for (const harness of ["claude", "codex"]) {
  test(harness + " · 真实 daemon、流式消息、审批、断线补推与原生续接", async () => {
    test.skip(process.env.TENON_E2E_REAL !== "1", "真实请求需要 TENON_E2E_REAL=1");
    test.setTimeout(300_000);
    await withDesktop(harness, async (start, home) => {
      const project = join(home, "sample");
      const target = harness === "claude" ? join(home, "proof.txt") : join(project, "tenon-e2e-ok");
      mkdirSync(project);
      tenon(home, "project", "add", project);
      const status = () => tenon(home, "daemon", "status");
      expect(status().running).toBe(false);
      const page = await start();
      await observe(page);
      const { pid } = status();
      expect(pid).toBeGreaterThan(1);
      await chooseRuntime(page, harness, "default");

      const number = String(randomInt(100000, 1000000));
      const title = "只回复 " + number;
      await send(page, title);
      await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
      await shot(page, harness + "-sending");
      const first = await completed(page, 1);
      const run = first.find((e) => e.type === "RunStarted")!.run;
      // 同一轮可以有多条原生消息，只拼接最终回复自己的增量。
      const reply = first.filter((e) => e.type === "MessageFinal").at(-1);
      expect(reply?.role).toBe("assistant");
      expect(reply?.text.trim()).toBe(number);
      const deltas = first.filter((e) => e.type === "TextDelta").filter((e) => e.messageId === reply?.messageId);
      expect(deltas.map((e) => e.delta).join("").trim()).toBe(number);
      await expect(page.getByText(number, { exact: true })).toBeVisible();
      await expect(page.getByRole("navigation").getByText(title)).toBeVisible();
      await shot(page, harness + "-reply");

      const before = await approve(page, harness, project, target);
      // 中断一个已完成轮次的 Run。重启恢复时 daemon 会在断线窗口追加一个 RunEnded。
      process.kill(pid, "SIGKILL");
      await disconnected(page, harness);
      await expect(page.getByText("Daemon interrupted", { exact: true })).toBeVisible();
      const after = await page.evaluate(() => window.received);
      const restarted = status();
      expect(restarted.running).toBe(true);
      expect(restarted.pid).not.toBe(pid);
      expect(after).toHaveLength(before.length + 1);
      expect(after.at(-1)).toMatchObject({ type: "RunEnded", runId: run.id, status: "failed" });
      expect(after.map((e) => e.seq)).toEqual(after.map((_, index) => index + 1));
      await expect(page.getByText("已允许")).toHaveCount(1);
      await shot(page, harness + "-reconnected");

      const reopened = await start();
      expect(status()).toEqual(restarted);
      await expect(reopened.getByRole("navigation").getByText(title)).toBeVisible();
      await observe(reopened);
      await reopened.getByRole("navigation").getByText(title).click();
      await expect(reopened.getByText(number, { exact: true })).toBeVisible();
      await expect(reopened.getByText("已允许")).toBeVisible();
      await shot(reopened, harness + "-history");
      await send(reopened, "只回复第一条消息里的数字");
      const resumed = await completed(reopened, 3);
      const runs = resumed.filter((e) => e.type === "RunStarted").map((e) => e.run);
      expect(runs.map((r) => r.nativeSessionId)).toEqual([run.nativeSessionId, run.nativeSessionId]);
      expect(runs[1]?.id).not.toBe(run.id);
      await expect(reopened.getByText(number, { exact: true })).toHaveCount(2);
      await shot(reopened, harness + "-resumed");
      console.log(harness, "TextDelta ×", deltas.length, "· allow · cursor", before.length, "→", after.length, "· resume OK");
    });
  });
}
