import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseRuntime, disconnected, observe, send, shot, taskById, tenon, withDesktop } from "./desktop";

async function completed(page: Page, turns: number) {
  await page.waitForFunction((count) =>
    window.received.filter((event) => event.type === "TurnEnded").length >= count, turns, { timeout: 90_000 });
  const events = await page.evaluate(() => window.received);
  const ends = events.filter((event) => event.type === "TurnEnded");
  expect(ends.map((event) => event.status), ends.at(-1)?.reason).toEqual(Array(turns).fill("completed"));
  await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
  return events;
}

type Received = Awaited<ReturnType<typeof completed>>;
type ItemEvent = Extract<Received[number], { type: "ItemAdded" | "ItemUpdated" }>;
const itemEvents = (events: Received) =>
  events.filter((e): e is ItemEvent => e.type === "ItemAdded" || e.type === "ItemUpdated");

async function approve(page: Page, harness: string, project: string, target: string) {
  const prompt = harness === "claude"
    ? "只用一次 Write 在 " + target + " 写入 ok，不换行。完成只回复 done。"
    : "请用 require_escalated 请求人工审批，只执行 touch tenon-e2e-ok。完成只回复 done。";
  await send(page, prompt);
  await page.waitForFunction(() =>
    window.received.some((e) => e.type === "ItemAdded" && e.item.type === "approval") ||
    window.received.filter((e) => e.type === "TurnEnded").length >= 2, null, { timeout: 90_000 });
  const events = await page.evaluate(() => window.received);
  const requests = itemEvents(events).filter((e) => e.type === "ItemAdded").map((e) => e.item)
    .filter((item) => item.type === "approval");
  const request = requests[0];
  if (!request) throw new Error(harness + " 未请求工具审批");
  expect(requests).toHaveLength(1);
  await expect(page.getByText("等待你审批")).toBeVisible();
  await shot(page, harness + "-approval");

  // 只允许本次临时目录的预期操作。即使模型返回其他命令也不能点允许。
  const tool = itemEvents(events).map((e) => e.item).filter((item) => item.id === request.parentItemId).at(-1);
  if (tool?.type !== "tool") throw new Error(harness + " 审批没有挂在工具下");
  if (harness === "claude") {
    expect(tool.rawInput).toEqual({ file_path: target, content: "ok" });
  } else {
    expect(tool.command).toMatch(/^(?:touch tenon-e2e-ok|(?:\/opt\/homebrew)?\/bin\/(?:zsh|bash|sh) -l?c 'touch tenon-e2e-ok')$/);
    expect(tool.cwd).toBe(project);
  }
  expect(existsSync(target)).toBe(false);
  await page.getByRole("button", { name: /^本次允许/ }).click();
  const decision = page.getByText("已允许（本次）", { exact: true });
  await expect(decision).toBeVisible();
  expect(await decision.evaluate((el) => el.clientHeight <= el.parentElement!.clientHeight)).toBe(true);
  const done = await completed(page, 2);
  expect(itemEvents(done).map((e) => e.item)).toContainEqual(expect.objectContaining({
    id: request.id, status: "answered", decision: "allowOnce",
  }));
  expect(itemEvents(done).map((e) => e.item)).toContainEqual(expect.objectContaining({
    id: tool.id, status: "completed",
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
      await send(page, "只回复 " + number);
      await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
      await shot(page, harness + "-sending");
      const first = await completed(page, 1);
      const run = first.find((e) => e.type === "RunStarted")!.run;
      // 同一轮可以有多条回复，只拼接最终回复自己的增量。
      const reply = itemEvents(first).map((e) => e.item)
        .filter((item) => item.type === "agentMessage" && item.status === "completed").at(-1);
      if (reply?.type !== "agentMessage") throw new Error(harness + " 没有完成的回复");
      expect(reply.text.trim()).toBe(number);
      const deltas = first.filter((e) => e.type === "ItemDelta").filter((e) => e.itemId === reply.id);
      expect(deltas.map((e) => e.delta).join("").trim()).toBe(number);
      // 生成的标题也可能恰好是这串数字。只在消息区检查回复，侧栏始终按会话 ID 查找。
      const replies = (view: Page) => view.locator(".tn-feed").getByText(number, { exact: true });
      await expect(replies(page)).toBeVisible();
      await expect(taskById(page, run.sessionId)).toBeVisible();
      await shot(page, harness + "-reply");

      const before = await approve(page, harness, project, target);
      // 中断一个已完成轮次的 Run。重启恢复时 daemon 会在断线窗口追加一个 RunEnded。
      process.kill(pid, "SIGKILL");
      await disconnected(page, harness);
      await expect.poll(() => page.evaluate((from) => window.received.slice(from).some((e) => e.type === "RunEnded"), before.length)).toBe(true);
      // 中断时没有进行中的轮次，不冒出错误卡。
      await expect(page.getByText("Daemon interrupted", { exact: true })).toHaveCount(0);
      const after = await page.evaluate(() => window.received);
      const restarted = status();
      expect(restarted.running).toBe(true);
      expect(restarted.pid).not.toBe(pid);
      // 截图到断线之间可能还有独立命名的 SessionUpdated。
      const replayed = after.slice(before.length).filter(e => e.type !== "SessionUpdated" || e.session.titleSource !== "generated");
      expect(replayed).toMatchObject([{ type: "RunEnded", runId: run.id, status: "completed" }]);
      expect(after.map((e) => e.seq)).toEqual(after.map((_, index) => index + 1));
      await expect(page.getByText("已允许（本次）")).toHaveCount(1);
      await shot(page, harness + "-reconnected");

      const reopened = await start();
      expect(status()).toEqual(restarted);
      const task = taskById(reopened, run.sessionId);
      await expect(task).toBeVisible();
      await observe(reopened);
      await task.click();
      await expect(replies(reopened)).toBeVisible();
      await expect(reopened.getByText("已允许（本次）")).toBeVisible();
      await shot(reopened, harness + "-history");
      await send(reopened, "只回复第一条消息里的数字");
      const resumed = await completed(reopened, 3);
      const runs = resumed.filter((e) => e.type === "RunStarted").map((e) => e.run);
      expect(runs.map((r) => r.nativeSessionId)).toEqual([run.nativeSessionId, run.nativeSessionId]);
      expect(runs[1]?.id).not.toBe(run.id);
      await expect(replies(reopened)).toHaveCount(2);
      await shot(reopened, harness + "-resumed");
      console.log(harness, "ItemDelta ×", deltas.length, "· allowOnce · cursor", before.length, "→", after.length, "· resume OK");
    });
  });
}
