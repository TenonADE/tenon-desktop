import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult, PeerIdentity, Project, Session } from "@tenonade/protocol";
import { freePort, send, shot, stop, tenon, withDesktop } from "./desktop";

async function daemon(home: string, name: string) {
  const child = fork(resolve("e2e/delegation-daemon.mjs"), ["--collaboration"], { env: { ...process.env, TENON_HOME: home, E2E_DEVICE: name } });
  await once(child, "message", { signal: AbortSignal.timeout(10_000) });
  return child;
}

const sessions = (home: string) => (tenon(home, "session", "list") as ListSessionsResult).sessions;

test("真实 daemon · 引用另一台电脑的任务，总管负责并派到只在那台电脑上的项目", async () => {
  test.setTimeout(120_000);
  await withDesktop("remote-projects", async (start, home) => {
    const homeB = join(home, "b");
    const sample = join(home, "sample");
    const mobile = join(homeB, "mobile");
    for (const path of [sample, mobile]) mkdirSync(path, { recursive: true });
    const git = (...args: string[]) => execFileSync("git", [
      "-c", "user.name=E2E", "-c", "user.email=e2e@example.org", "-c", "commit.gpgSign=false", ...args,
    ], { cwd: mobile, stdio: "pipe" });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "init");
    tenon(home, "project", "add", sample);
    const project: Project = tenon(homeB, "project", "add", mobile);
    const port = await freePort();
    tenon(homeB, "lan", "enable", "--port", String(port));
    const a = await daemon(home, "a-host");
    const b = await daemon(homeB, "b-host");
    try {
      const { runtimes }: ListRuntimesResult = tenon(homeB, "runtime", "list");
      const old: Session = tenon(homeB, "session", "create", "--project", project.id, "--runtime", runtimes.find((r) => r.harness === "lead")!.id);
      tenon(homeB, "send", old.id, "登录重构");
      const { peerId }: PeerIdentity = tenon(homeB, "peer", "identity");

      const page = await start();
      const invite = new URL(tenon(homeB, "pair").link);
      invite.searchParams.set("addr", "127.0.0.1:" + port);
      await page.getByRole("button", { name: "添加电脑", exact: true }).click();
      await page.getByLabel("配对链接", { exact: true }).fill(invite.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      const nav = page.getByRole("navigation");
      await expect(nav.getByRole("group", { name: "b-host" }).getByText("登录重构")).toBeVisible();
      await expect.poll(() => tenon(home, "peer", "list").peers).toMatchObject([{ state: "online" }]);

      // @ 菜单标明在哪台电脑、只能读取，助手按需读到原话。
      const main = page.getByRole("main");
      await main.getByRole("button", { name: "电脑：b-host" }).or(main.getByRole("button", { name: "电脑：本机" })).click();
      await page.getByRole("menuitemradio", { name: "本机" }).click();
      const box = page.getByRole("textbox", { name: "消息" });
      await box.fill("看看 @登录");
      const group = page.getByRole("group", { name: "b-host 上的任务 · 只能读取" });
      await expect(group.getByRole("option", { name: /登录重构/ })).toContainText("mobile");
      await shot(page, "remote-projects-mention");
      await group.getByRole("option", { name: /登录重构/ }).click();
      await expect(page.getByRole("button", { name: "查看任务 登录重构" })).toContainText("b-host");
      await box.press("Enter");
      await expect(page.getByText("完成：读到 完成：登录重构", { exact: true })).toBeVisible();
      await shot(page, "remote-projects-read");
      await page.getByRole("button", { name: "@登录重构 · b-host" }).click();
      await expect(page.locator("header")).toContainText("登录重构");
      await expect(page.getByText("完成：登录重构", { exact: true })).toBeVisible();
      expect(sessions(homeB)).toHaveLength(1);

      // 总管的工作目录在本机，另选 b-host 上的项目。
      await nav.getByRole("button", { name: /^看看/ }).first().click();
      await page.getByRole("button", { name: "启用总管" }).click();
      await expect(page.getByRole("heading", { name: "想让总管盯哪件事？" })).toBeVisible();
      await main.getByRole("button", { name: "sample", exact: true }).click();
      await page.getByRole("group", { name: "b-host" }).getByRole("menuitemcheckbox", { name: "mobile" }).click();
      await shot(page, "remote-projects-picker");
      await page.keyboard.press("Escape");
      await expect(main.getByRole("button", { name: "sample 等 2 个项目" })).toBeVisible();
      await send(page, "交给另一台电脑");
      await expect(page.getByText("完成：已交给另一台电脑", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "交给 Lead · b-host" })).toBeVisible();
      await expect.poll(() => sessions(homeB).some((s) => s.delegatedFrom?.delegationId === "far" && s.projectId === project.id)).toBe(true);
      expect(existsSync(join(home, "plugin-data", "memory"))).toBe(true);
      expect(existsSync(join(homeB, "plugin-data", "memory"))).toBe(false);
      const boss = sessions(home).find((s) => s.plugins?.some((p) => p.remoteProjects))!;
      expect(boss.plugins!.find((p) => p.remoteProjects)!.remoteProjects).toEqual([{ peerId, projectId: project.id, name: "mobile", computer: "b-host" }]);

      // 总管也可以放在 b-host 上，没启用时在选项上标明，选中即启用。
      await page.getByRole("button", { name: "新建总管" }).click();
      await main.getByRole("button", { name: "电脑：本机" }).click();
      const there = page.getByRole("menuitemradio", { name: /b-host/ });
      await expect(there).toContainText("启用总管");
      await there.click();
      await expect(main.getByRole("button", { name: "mobile", exact: true })).toBeVisible();
      await send(page, "列出负责项目");
      await expect(page.getByText("完成：mobile", { exact: true })).toBeVisible();
      expect(sessions(homeB).some((s) => s.plugins?.some((p) => p.pluginId === "super-agent"))).toBe(true);

      // 离线后已选项目留着并说明原因，@ 菜单不再列出那台电脑。
      await stop(b, "SIGTERM");
      await expect.poll(() => tenon(home, "peer", "list").peers[0].state).not.toBe("online");
      await nav.getByRole("button", { name: /^交给另一台电脑/ }).first().click();
      await page.locator("header").getByRole("button", { name: "任务设置" }).click();
      const far = page.getByRole("dialog", { name: "任务设置" }).getByRole("group", { name: "b-host" });
      await expect(far).toContainText("离线");
      await expect(far.getByRole("checkbox", { name: "mobile" })).toBeChecked();
      await far.scrollIntoViewIfNeeded();
      await shot(page, "remote-projects-offline");
      await far.getByRole("checkbox", { name: "mobile" }).click();
      await expect.poll(() => sessions(home).find((s) => s.id === boss.id)!.plugins!.some((p) => p.remoteProjects)).toBe(false);
      await page.keyboard.press("Escape");
      await box.fill("看看 @登录");
      await expect(page.getByRole("listbox")).toBeVisible();
      await expect(group).toHaveCount(0);
    } finally {
      await Promise.all([stop(a, "SIGTERM"), stop(b, "SIGTERM")]);
    }
  });
});
