import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult, PeerIdentity, Project, Session } from "@tenonade/protocol";
import { agentSettings, chooseOption, createAgent, entry, freePort, openAddComputer, openNewAgent, pickManaged, send, shot, stop, tenon, withDesktop } from "./desktop";

/** 暂缓一条真实请求，等用户做完下一步再放行。 */
async function hold(page: Page, command: string) {
  await page.evaluate(type => {
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, line: string) {
      if (typeof line === "string" && line.includes('"' + type + '"')) {
        MessagePort.prototype.postMessage = post;
        window.addEventListener("release", () => this.postMessage(line), { once: true });
        document.documentElement.dataset.held = type;
      } else post.call(this, line, {});
    };
  }, command);
  return async () => {
    await expect(page.locator("html")).toHaveAttribute("data-held", command);
    await page.evaluate(() => window.dispatchEvent(new Event("release")));
  };
}

async function daemon(home: string, name: string) {
  const child = fork(resolve("e2e/delegation-daemon.mjs"), ["--collaboration"], { env: { ...process.env, TENON_HOME: home, E2E_DEVICE: name } });
  await once(child, "message", { signal: AbortSignal.timeout(10_000) });
  return child;
}

const sessions = (home: string) => (tenon(home, "session", "list") as ListSessionsResult).sessions;

test("真实 daemon · 引用另一台电脑的任务，Domo 负责并派到只在那台电脑上的项目", async () => {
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
      await openAddComputer(page);
      await page.getByLabel("配对链接", { exact: true }).fill(invite.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      const nav = page.getByRole("navigation");
      await expect(nav.getByRole("group", { name: "b-host" }).getByText("登录重构")).toBeVisible();
      await expect.poll(() => tenon(home, "peer", "list").peers).toMatchObject([{ state: "online" }]);

      // @ 菜单标明在哪台电脑、只能读取，Agent 按需读到原话。
      const main = page.getByRole("main");
      await main.getByRole("button", { name: "电脑：b-host" }).or(main.getByRole("button", { name: "电脑：a-host" })).click();
      await page.getByRole("menuitemradio", { name: "a-host" }).click();
      const box = page.getByRole("textbox", { name: "消息" });
      const releaseLookup = await hold(page, "ListRemoteProjects");
      // 查找词带空格时不会查文件，只有跨机候选在加载。
      await box.fill("看看 @登录 重构");
      await box.press("Enter");
      await expect(box).toHaveValue("看看 @登录 重构");
      await box.fill("看看 @登录");
      await releaseLookup();
      const group = page.getByRole("group", { name: "b-host 上的对话 · 只能读取" });
      await expect(group.getByRole("option", { name: /登录重构/ })).toContainText("mobile");
      await shot(page, "remote-projects-mention");
      await group.getByRole("option", { name: /登录重构/ }).click();
      await expect(page.getByRole("button", { name: "查看对话 登录重构" })).toContainText("b-host");
      await box.press("Enter");
      await expect(page.getByRole("main").getByText("完成：读到 完成：登录重构", { exact: true })).toBeVisible();
      await shot(page, "remote-projects-read");
      await page.getByRole("button", { name: "@登录重构 · b-host" }).click();
      await expect(page.locator("header")).toContainText("登录重构");
      await expect(page.getByRole("main").getByText("完成：登录重构", { exact: true })).toBeVisible();
      expect(sessions(homeB)).toHaveLength(1);

      // 总管在本机，另选 b-host 上的项目。
      await nav.getByRole("button", { name: /^看看/ }).first().click();
      let dialog = await openNewAgent(page, "启用 Domo");
      await dialog.getByRole("button", { name: "未选择" }).click();
      await page.getByRole("menuitemcheckbox", { name: "sample", exact: true }).click();
      await page.getByRole("group", { name: "b-host" }).getByRole("menuitemcheckbox", { name: "mobile" }).click();
      await shot(page, "remote-projects-picker");
      await page.keyboard.press("Escape");
      await expect(dialog.getByRole("button", { name: "sample 等 2 个项目" })).toBeVisible();
      await createAgent(page, dialog, "两边的发布");
      await send(page, "交给另一台电脑");
      await expect(page.getByRole("main").getByText("完成：已交给另一台电脑", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "交给 Lead · b-host" })).toBeVisible();
      await expect.poll(() => sessions(homeB).some((s) => s.delegatedFrom?.delegationId === "far" && s.projectId === project.id)).toBe(true);
      expect(existsSync(join(home, "plugin-data", "memory"))).toBe(true);
      expect(existsSync(join(homeB, "plugin-data", "memory"))).toBe(false);
      const boss = sessions(home).find((s) => s.plugins?.some((p) => p.remoteProjects))!;
      expect(boss.plugins!.find((p) => p.remoteProjects)!.remoteProjects).toEqual([{ peerId, projectId: project.id, name: "mobile", computer: "b-host" }]);

      // 总管也可以放在 b-host 上，没启用时在选项上标明，选中即启用。
      dialog = await openNewAgent(page);
      const choose = () => dialog.getByRole("button", { name: "电脑：a-host" }).click();
      await choose();
      const there = page.getByRole("menuitemradio", { name: /b-host/ });
      await expect(there).toContainText("启用 Domo");
      const releaseEnable = await hold(page, "SetPluginEnabled");
      await there.click();
      // 等待期间关掉弹窗，不会再打开。
      await dialog.getByRole("button", { name: "取消" }).click();
      await releaseEnable();
      await expect.poll(() => tenon(homeB, "plugin", "list").plugins.find((p: { manifest: { id: string } }) =>
        p.manifest.id === "super-agent")?.enabled).toBe(true);
      await expect(dialog).toHaveCount(0);
      dialog = await openNewAgent(page);
      await dialog.getByRole("textbox", { name: "名称" }).fill("b 上的发布");
      await choose();
      await expect(there).not.toContainText("启用 Domo");
      await there.click();
      // 换电脑后重选项目，名字留着。
      await expect(dialog.getByRole("textbox", { name: "名称" })).toHaveValue("b 上的发布");
      await pickManaged(page, dialog, "mobile");
      await createAgent(page, dialog, "b 上的发布");
      await send(page, "列出负责项目");
      await expect(page.getByRole("main").getByText("完成：mobile", { exact: true })).toBeVisible();
      expect(sessions(homeB).some((s) => s.plugins?.some((p) => p.pluginId === "super-agent"))).toBe(true);

      // A 没有直接连 C。B 上的总管打开项目选择器时，C 离线。
      const homeC = join(home, "c");
      const service = join(homeC, "service");
      mkdirSync(service, { recursive: true });
      tenon(homeC, "project", "add", service);
      const portC = await freePort();
      tenon(homeC, "lan", "enable", "--port", String(portC));
      const c = await daemon(homeC, "c-host");
      try {
        const link = new URL(tenon(homeC, "pair").link);
        link.searchParams.set("addr", "127.0.0.1:" + portC);
        execFileSync(process.execPath, [entry, "peer", "pair", "--stdin"], {
          env: { ...process.env, TENON_HOME: homeB }, input: link.toString(), timeout: 20_000,
        });
        dialog = await openNewAgent(page);
        await dialog.getByRole("button", { name: "未选择" }).click();
        const third = page.getByRole("group", { name: "c-host" });
        const selected = third.getByRole("menuitemcheckbox", { name: "service" });
        await selected.click();
        await stop(c, "SIGTERM");
        await expect(third).toContainText("离线");
        await expect(selected).toHaveAttribute("aria-checked", "true");
        await selected.click();
        await expect(selected).toHaveCount(0);
        await page.keyboard.press("Escape");
        await dialog.getByRole("button", { name: "取消" }).click();
      } finally {
        await stop(c, "SIGTERM");
      }

      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "Agent", exact: true }).click();
      const instructions = page.getByRole("region", { name: "基础说明与提问" });
      const base = instructions.getByRole("checkbox", { name: "附上基础说明" });
      const computer = page.getByRole("combobox", { name: "设置哪台电脑" });
      await chooseOption(page, computer, /^b-host/);
      await expect(base).toBeEnabled();
      // 离线后已选项目留着并说明原因，@ 菜单不再列出那台电脑。
      await stop(b, "SIGTERM");
      await expect.poll(() => tenon(home, "peer", "list").peers[0].state).not.toBe("online");
      await expect(computer).toHaveAttribute("data-value", peerId);
      await expect(base).toBeDisabled();
      await page.getByRole("button", { name: "后退", exact: true }).first().click();
      await nav.getByRole("button", { name: /^两边的发布/ }).first().click();
      const far = (await agentSettings(page)).getByRole("group", { name: "b-host" });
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

test("真实 daemon · 另一台电脑离线后重读项目时，设置页保留原来的列表，重开弹窗不显示旧列表", async () => {
  await withDesktop("remote-projects-reload", async (start, home) => {
    const homeB = join(home, "b");
    const mobile = join(homeB, "mobile");
    mkdirSync(mobile, { recursive: true });
    tenon(homeB, "project", "add", mobile);
    const port = await freePort();
    tenon(homeB, "lan", "enable", "--port", String(port));
    const a = await daemon(home, "a-host");
    const b = await daemon(homeB, "b-host");
    try {
      const link = new URL(tenon(homeB, "pair").link);
      link.searchParams.set("addr", "127.0.0.1:" + port);
      execFileSync(process.execPath, [entry, "peer", "pair", "--stdin"], {
        env: { ...process.env, TENON_HOME: home }, input: link.toString(), timeout: 20_000,
      });
      const page = await start();
      const dialog = await openNewAgent(page, "启用 Domo");
      const listed = page.getByRole("group", { name: "b-host" });
      await dialog.getByRole("button", { name: "未选择" }).click();
      await expect(listed).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      const releaseReopen = await hold(page, "ListRemoteProjects");
      await dialog.getByRole("button", { name: "未选择" }).click();
      await expect(page.locator("html")).toHaveAttribute("data-held", "ListRemoteProjects");
      await expect(listed).toHaveCount(0);
      await releaseReopen();
      await page.getByRole("menuitemcheckbox", { name: "mobile", exact: true }).click();
      await page.keyboard.press("Escape");
      await createAgent(page, dialog, "移动端");

      const far = (await agentSettings(page)).getByRole("group", { name: "b-host" });
      const project = far.getByRole("checkbox", { name: "mobile" });
      await expect(project).toBeChecked();
      await page.evaluate(() => { delete document.documentElement.dataset.held; });
      const releaseReload = await hold(page, "ListRemoteProjects");
      await stop(b, "SIGTERM");
      await expect(page.locator("html")).toHaveAttribute("data-held", "ListRemoteProjects");
      expect(await project.count()).toBe(1);
      await releaseReload();
      await expect(far).toContainText("离线");
      await expect(project).toBeChecked();
    } finally {
      await Promise.all([stop(a, "SIGTERM"), stop(b, "SIGTERM")]);
    }
  });
});
