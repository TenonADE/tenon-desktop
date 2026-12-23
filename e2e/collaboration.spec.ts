import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult } from "@tenonade/protocol";
import { entries, newAgent, send, shot, tenon, withDesktop } from "./desktop";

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

async function openMemory(page: Page) {
  await entries(page).getByRole("button", { name: "插件", exact: true }).click();
  await page.getByRole("button", { name: "查看 Memory 的详情" }).click();
  const plugins = page.getByRole("region", { name: "插件" });
  return { plugins, enabled: plugins.getByRole("checkbox", { name: "启用" }), everywhere: plugins.getByRole("checkbox", { name: "对所有任务生效" }) };
}

test("真实 daemon · 记忆对所有任务生效：不用单独打开，总管用自己的私有记忆", async () => {
  await collaboration(async (page, home) => {
    const { plugins, enabled, everywhere } = await openMemory(page);
    await expect(plugins.getByText("内置", { exact: true })).toBeVisible();
    await expect(plugins.getByRole("button", { name: "移除" })).toHaveCount(0);
    await expect(enabled).not.toBeChecked();
    await expect(everywhere).toBeDisabled();
    await enabled.click();
    await expect(plugins.getByText("运行中")).toBeVisible();
    await expect(everywhere).not.toBeChecked();
    await everywhere.click();
    await expect(everywhere).toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await send(page, "记录构建命令");
    await expect(page.getByText("完成：已记录")).toBeVisible();
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await send(page, "读取构建命令");
    await expect(page.getByText("完成：pnpm build")).toBeVisible();
    expect(sessions(home).every((s) => !s.plugins?.length)).toBe(true);
    expect(readdirSync(join(home, "sample"))).toEqual([]);
    await page.locator("header").getByRole("button", { name: "任务设置" }).click();
    const settings = page.getByRole("dialog", { name: "任务设置" });
    await expect(settings).toContainText("Memory 已对所有任务生效");
    await expect(settings.getByRole("checkbox", { name: "绑定 Memory" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await newAgent(page, "启用总管");
    await send(page, "读取构建命令");
    await expect(page.getByText("完成：没有记忆")).toBeVisible();
    await openMemory(page);
    await enabled.click();
    await expect(plugins.getByText("已停用")).toBeVisible();
    await expect(everywhere).not.toBeChecked();
  });
});

test("真实 daemon · 记忆只给单个任务打开：总管自动打开，增减负责项目时保留", async () => {
  await collaboration(async (page, home) => {
    await newAgent(page, "启用总管");
    await page.getByRole("button", { name: "sample", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "website" }).click();
    await shot(page, "collaboration-managed");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "插件 · 2" })).toBeVisible();
    await send(page, "列出负责项目");
    await expect(page.getByText("完成：sample、website")).toBeVisible();
    await page.locator("header").getByRole("button", { name: "任务设置" }).click();
    const settings = page.getByRole("dialog", { name: "任务设置" });
    const bound = settings.getByRole("checkbox", { name: "绑定 Memory" });
    await expect(bound).toBeChecked();
    await expect(settings.getByRole("checkbox", { name: "sample" })).toBeDisabled();
    const website = settings.getByRole("checkbox", { name: "website" });
    await expect(website).toBeChecked();
    await website.click();
    await expect(website).not.toBeChecked();
    await expect(bound).toBeChecked();
    await page.keyboard.press("Escape");
    const [agent] = sessions(home);
    expect(agent!.plugins!.map((p) => p.pluginId)).toEqual(["super-agent", "memory"]);
    expect(agent!.plugins![0]!.projectIds).toHaveLength(1);

    // 第二个总管有自己的记忆。
    await newAgent(page);
    await send(page, "读取构建命令");
    await expect(page.getByText("完成：没有记忆")).toBeVisible();

    // 总管启用了记忆，但没有改成对所有任务生效。
    const { enabled, everywhere } = await openMemory(page);
    await expect(enabled).toBeChecked();
    await expect(everywhere).not.toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    // 新任务里单独打开。
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await page.getByRole("main").getByRole("button", { name: "插件", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Memory" }).click();
    await page.keyboard.press("Escape");
    await send(page, "记录构建命令");
    await expect(page.getByText("完成：已记录")).toBeVisible();

    // 没打开的任务用不了，在任务设置里打开后可用。
    await page.getByRole("button", { name: "新任务", exact: true }).click();
    await send(page, "先看看项目");
    await expect(page.getByText("完成：先看看项目")).toBeVisible();
    await page.locator("header").getByRole("button", { name: "任务设置" }).click();
    await expect(bound).not.toBeChecked();
    await expect(settings).not.toContainText("plugin:memory");
    await bound.click();
    await expect(bound).toBeChecked();
    await expect(settings).toContainText("plugin:memory");
    await page.keyboard.press("Escape");
    await send(page, "读取构建命令");
    await expect(page.getByText("完成：pnpm build")).toBeVisible();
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

test("真实 daemon · 图标栏的“任务”：回到上次的位置，包括总管和草稿，没有任务时也有反应", async () => {
  await collaboration(async (page) => {
    const tasks = entries(page).getByRole("button", { name: "任务", exact: true });
    const fresh = entries(page).getByRole("button", { name: "新任务", exact: true });
    const plugins = entries(page).getByRole("button", { name: "插件", exact: true });
    const nav = page.getByRole("navigation");
    const agent = page.getByRole("heading", { name: "想让总管盯哪件事？" });
    const box = page.getByRole("textbox", { name: "消息" });

    // 一个任务都没有：从整页回到新任务，已经在新任务时收起或展开侧栏。
    await plugins.click();
    await expect(plugins).toHaveAttribute("aria-current", "true");
    await tasks.click();
    await expect(fresh).toHaveAttribute("aria-current", "true");
    await tasks.click();
    await expect(nav).toBeHidden();
    await tasks.click();
    await expect(nav).toBeVisible();

    // 没发出的总管草稿也是上次的位置。
    await newAgent(page, "启用总管");
    await box.fill("列出负责项目");
    await plugins.click();
    await tasks.click();
    await expect(agent).toBeVisible();
    await expect(box).toHaveText("列出负责项目");

    // 只有总管时，“任务”回到这个总管。
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(page.getByText("完成：sample")).toBeVisible();
    const group = nav.getByRole("region", { name: "总管", exact: true });
    await expect(group.getByRole("listitem")).toHaveCount(1);
    await fresh.click();
    await tasks.click();
    await expect(page.locator("header")).toContainText("列出负责项目");

    await fresh.click();
    await send(page, "先看看项目");
    await expect(page.getByText("完成：先看看项目")).toBeVisible();
    await expect(group.getByRole("button", { name: "先看看项目" })).toHaveCount(0);
    await group.getByRole("button", { name: "列出负责项目" }).first().click();
    await plugins.click();
    await plugins.click();
    await expect(page.locator("header")).toContainText("列出负责项目");
    await expect(tasks).toHaveAttribute("aria-current", "true");
  });
});
