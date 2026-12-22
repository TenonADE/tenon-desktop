import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult } from "@tenonade/protocol";
import { send, shot, tenon, withDesktop } from "./desktop";

async function collaboration(run: (page: Page, home: string) => Promise<void>) {
  await withDesktop("collaboration", async (start, home) => {
    for (const project of ["sample", "website"]) {
      const path = join(home, project);
      mkdirSync(path);
      tenon(home, "project", "add", path);
    }
    const daemon = fork(resolve("e2e/delegation-daemon.mjs"), ["--collaboration"], { env: { ...process.env, TENON_HOME: home } });
    try {
      await once(daemon, "message", { signal: AbortSignal.timeout(10_000) });
      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      await run(page, home);
    } finally {
      if (daemon.exitCode === null && daemon.signalCode === null) {
        const exit = once(daemon, "exit");
        daemon.kill("SIGTERM");
        await exit;
      }
    }
  });
}

function sessions(home: string) {
  return (tenon(home, "session", "list") as ListSessionsResult).sessions;
}

test("真实 daemon · 关闭委派和记忆后，按标题和 ID 引用原话、回复并跳回来源", async () => {
  await collaboration(async (page, home) => {
    tenon(home, "delegation", "tools", "off");
    const box = page.getByRole("textbox", { name: "消息" });
    await send(page, "登录重构");
    await expect(page.getByText("完成：登录重构", { exact: true })).toBeVisible();
    const old = sessions(home)[0]!;
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await box.fill("参考@登录");
    const option = page.getByRole("option", { name: /登录重构/ });
    await expect(option).toBeVisible();
    await box.press("Enter");
    await expect(box).toHaveValue("参考@登录重构 ");
    await page.getByRole("button", { name: "移除引用 登录重构" }).click();
    await expect(box).not.toHaveValue(/登录重构/);
    await box.fill("帮我回复 @" + old.id);
    await expect(option).toBeVisible();
    await shot(page, "collaboration-mention");
    await option.click();
    await box.press("Enter");
    await expect(page.getByText("完成：读到 完成：登录重构", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "@登录重构", exact: true }).click();
    await expect(page.getByText("按第二个方案继续", { exact: true })).toBeVisible();
    await expect(page.getByText("完成：已按回复继续", { exact: true })).toBeVisible();
    const from = page.getByRole("button", { name: "来自任务 帮我回复 @登录重构 的回复" });
    await expect(from).toBeInViewport();
    await shot(page, "collaboration-reply");
    await from.click();
    await expect(page.locator("header")).toContainText("帮我回复 @登录重构");
    expect(sessions(home)).toHaveLength(2);
  });
});

test("真实 daemon · 内置记忆开关、项目共享和多个 Super Agent 的项目选择", async () => {
  await collaboration(async (page, home) => {
    const pluginsButton = page.getByRole("group", { name: "主要入口" }).getByRole("button", { name: "插件", exact: true });
    await pluginsButton.click();
    const memory = page.getByRole("listitem", { name: "插件 Memory" });
    await expect(memory).toContainText("内置");
    const toggle = memory.getByRole("checkbox", { name: "启用" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(memory).toContainText("运行中");
    await memory.getByRole("button", { name: "查看 Memory 的详情" }).click();
    await expect(page.getByRole("region", { name: "插件" }).getByRole("button", { name: "移除" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await send(page, "记录构建命令");
    await expect(page.getByText("完成：已记录")).toBeVisible();
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await send(page, "读取构建命令");
    await expect(page.getByText("完成：pnpm build")).toBeVisible();
    expect(readdirSync(join(home, "sample"))).toEqual([]);

    await page.getByRole("button", { name: "启用总管" }).click();
    await page.getByRole("button", { name: "sample", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "website" }).click();
    await shot(page, "collaboration-managed");
    await page.keyboard.press("Escape");
    await send(page, "列出负责项目");
    await expect(page.getByText("完成：sample、website")).toBeVisible();
    await page.locator("header").getByRole("button", { name: "任务设置" }).click();
    const settings = page.getByRole("dialog", { name: "任务设置" });
    await expect(settings.getByRole("checkbox", { name: "绑定 Memory" })).toHaveCount(0);
    await expect(settings.getByRole("checkbox", { name: "sample" })).toBeDisabled();
    const website = settings.getByRole("checkbox", { name: "website" });
    await expect(website).toBeChecked();
    await website.click();
    await expect(website).not.toBeChecked();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "新建总管" }).click();
    await send(page, "读取构建命令");
    await expect(page.getByText("完成：没有记忆")).toBeVisible();
    const agents = sessions(home).filter((s) => s.plugins?.some((p) => p.pluginId === "super-agent"));
    expect(agents).toHaveLength(2);
    expect(agents.every((s) => s.plugins![0]?.projectIds?.length === 1)).toBe(true);
    await pluginsButton.click();
    await toggle.click();
    await expect(memory).toContainText("已停用");
  });
});

test("真实 daemon · auto 派 Pi 的三种选择和本会话许可", async () => {
  await collaboration(async (page, home) => {
    const runtime = (tenon(home, "runtime", "list") as ListRuntimesResult).runtimes.find((r) => r.harness === "pi")!;
    await page.getByRole("button", { name: "让助手自己判断", exact: true }).click();
    await page.getByRole("menuitemradio", { name: /^让助手自己判断/ }).click();
    await send(page, "核对项目");
    await expect(page.getByText("完成：核对项目")).toBeVisible();
    const parent = sessions(home)[0]!;
    expect(parent.config.permissionMode).toBe("auto");
    const delegate = (task: string) => tenon(home, "delegate", "--from", parent.id, "--task", task, "--runtime", runtime.id, "--notify", "none");
    const action = (name: string) => page.getByRole("button", { name, exact: true });
    expect(delegate("拒绝任务").state).toBe("queued");
    await expect(action("允许本任务")).toBeInViewport();
    await expect(page.getByText("当前任务为「自动」。创建 Pi 任务需要「完全访问」。")).toBeVisible();
    await shot(page, "collaboration-permission");
    await action("拒绝").click();
    await expect(action("拒绝")).toHaveCount(0);
    expect(sessions(home)).toHaveLength(1);
    expect(delegate("首次委派").state).toBe("queued");
    await action("授权一次").click();
    await expect(action("交给 Pi").filter({ hasText: "首次委派" })).toContainText("已完成");
    expect(delegate("本会话许可").state).toBe("queued");
    await action("允许本任务").click();
    await expect(action("交给 Pi").filter({ hasText: "本会话许可" })).toContainText("已完成");
    expect(delegate("不再询问").childSessionId).toBeTruthy();
    await expect(action("允许本任务")).toHaveCount(0);
    expect(sessions(home).find((s) => s.id === parent.id)?.config.permissionMode).toBe("auto");
  });
});
