import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { chooseOption, freePort, shot, startDaemon, stop, tenon, withDesktop } from "./desktop";

function rows(root: string, category = "daily") {
  const dir = join(root, "logs");
  return readdirSync(dir).filter(file => file.startsWith(category + "-")).flatMap(file =>
    readFileSync(join(dir, file), "utf8").split("\n").slice(0, -1).map(line => JSON.parse(line)));
}

test("日志 · 本机合并管理，远端独立开关，清空需要确认", async () => {
  await withDesktop("logs", async (start, home) => {
    const remote = join(home, "remote");
    const profile = join(home, "profile");
    const port = await freePort();
    tenon(remote, "lan", "enable", "--port", String(port));
    const daemon = await startDaemon(remote);
    try {
      const page = await start();
      const invite = new URL(tenon(remote, "pair").link);
      invite.searchParams.set("addr", "127.0.0.1:" + port);
      const result = await page.evaluate(link => window.tenon!.pairHost(link), invite.toString());
      if (!result.ok) throw new Error(result.error);
      await page.getByRole("button", { name: "设置", exact: true }).click();
      // 两个 daemon 的默认主机名一样，按设置分区选中远端并改名。
      await page.getByRole("button", { name: "电脑与连接" }).click();
      const peers = page.getByRole("region", { name: "已连接的电脑" });
      await peers.getByRole("listitem").first().getByRole("button").click();
      await page.getByRole("button", { name: /的名称和图标$/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("名称", { exact: true }).fill("书房电脑");
      await dialog.getByRole("button", { name: "🏠" }).click();
      await dialog.getByRole("button", { name: "保存" }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole("button", { name: "日志", exact: true }).click();
      const logs = page.getByRole("region", { name: "日志", exact: true });
      const computer = page.getByRole("combobox", { name: "设置哪台电脑" });
      const local = logs.getByRole("group").filter({ has: page.getByRole("img", { name: "本机", exact: true }) });
      const peer = logs.getByRole("group", { name: "书房电脑", exact: true });
      const toggle = local.getByRole("checkbox");
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(local).toContainText("剩余 120 分钟");
      await logs.scrollIntoViewIfNeeded();
      await shot(page, "logs-light");
      await chooseOption(page, computer, /^书房电脑/);
      await expect(peer).toContainText("🏠书房电脑");
      await expect(peer.getByRole("checkbox")).toBeEnabled();
      await expect(peer.getByRole("checkbox")).not.toBeChecked();
      await page.getByRole("button", { name: "外观", exact: true }).click();
      await page.getByRole("radio", { name: "深色" }).click();
      await page.getByRole("button", { name: "日志", exact: true }).click();
      await expect(peer.getByRole("checkbox")).toBeEnabled();
      await logs.scrollIntoViewIfNeeded();
      await shot(page, "logs-dark");
      await peer.getByRole("checkbox").click();
      await expect(peer).toContainText("剩余 120 分钟");
      await peer.getByRole("checkbox").click();
      await expect(peer.getByRole("checkbox")).not.toBeChecked();
      await chooseOption(page, computer, /本机/);
      await expect(local).toContainText("剩余 120 分钟");
      await expect(toggle).toBeChecked();

      await page.evaluate(id => window.tenon!.updates({ action: "save", id, target: "PRIVATE_USER@PRIVATE_SERVER" }), result.host.id);
      await expect.poll(() => rows(profile).find(row => row.msg === "Update")).toMatchObject({ action: "save", result: "saved" });
      const edit = rows(profile).find(row => row.action === "editing");
      expect(edit).toEqual({ time: expect.any(Number), msg: "Action", action: "editing", host: expect.stringMatching(/^host#[a-f0-9]+$/) });
      expect(JSON.stringify([...rows(profile), ...rows(profile, "test")])).not.toMatch(/PRIVATE|tenon:\/\/pair|书房电脑|🏠/);
      await chooseOption(page, computer, /^书房电脑/);
      await peer.getByRole("button", { name: "清空日志" }).click();
      await dialog.getByRole("button", { name: "清空日志" }).click();
      await expect.poll(() => rows(remote).some(row => row.commandType === "ClearLogs")).toBe(true);
      expect(rows(remote).some(row => row.commandType === "SetTestLogging")).toBe(false);

      const find = () => rows(profile).find(row => row.msg === "Request" && row.commandType === "SetTestLogging" && row.host === "local");
      await expect.poll(find).toBeTruthy();
      const request = find();
      const match = () => rows(home).find(row => row.msg === "Command" && row.requestId === request.requestId);
      await expect.poll(match).toMatchObject({ commandType: request.commandType });
      const protocol = rows(profile, "test").find(row => row.msg === "Protocol" && row.type === "Response");
      const response = rows(profile).find(row => row.msg === "Result" && row.requestId === request.requestId);
      expect(response).toMatchObject({ durationMs: expect.any(Number) });
      expect(protocol).toMatchObject({ length: expect.any(Number), durationMs: expect.any(Number) });
      expect(rows(home, "test").some(row => row.msg === "Protocol")).toBe(true);
      console.log("Desktop", JSON.stringify(request), JSON.stringify(response), JSON.stringify(protocol), "Daemon", JSON.stringify(match()));
      await chooseOption(page, computer, /本机/);
      const clear = local.getByRole("button", { name: "清空日志" });
      await clear.click();
      await dialog.getByRole("button", { name: "取消" }).click();
      expect(find()).toBeTruthy();
      await clear.click();
      await dialog.getByRole("button", { name: "清空日志" }).click();
      await expect.poll(find).toBeUndefined();
      expect(match()).toBeUndefined();
      await expect(toggle).toBeChecked();
      await toggle.click();
      await expect(local).not.toContainText("剩余");
      await chooseOption(page, computer, /^书房电脑/);
      await stop(daemon, "SIGTERM");
      await expect(peer).toContainText("离线");
      await expect(peer.getByRole("checkbox")).toHaveCount(0);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("日志 · 主进程和渲染层的未捕获异常只留长度和调用帧", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    const page = await start();
    const profile = join(home, "profile");
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.evaluate(() => {
      window.dispatchEvent(new ErrorEvent("error", { error: new Error("PRIVATE_RENDERER") }));
      window.dispatchEvent(new PromiseRejectionEvent("unhandledrejection", { promise: Promise.resolve(), reason: "PRIVATE_REASON" }));
    });
    await electron().evaluate(async ({ BrowserWindow }) => {
      // 调试器可能打断 Node 的 stat 回调或 Buffer 分配，回到事件循环再触发同步写日志。
      await new Promise<void>(resolve => setImmediate(resolve));
      (process as NodeJS.EventEmitter).emit("uncaughtExceptionMonitor", new Error("PRIVATE_MAIN"), "uncaughtException");
      BrowserWindow.getAllWindows()[0]!.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 9 });
    });
    await expect.poll(() => rows(profile).map(row => row.msg)).toEqual(expect.arrayContaining(["Main exception", "Renderer exception", "Renderer gone"]));
    const records = rows(profile);
    expect(records.filter(row => row.msg === "Renderer exception").map(row => row.messageLength)).toEqual([16, 14]);
    expect(JSON.stringify(records)).not.toContain("PRIVATE");
  });
});
