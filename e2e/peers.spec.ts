import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult, PeerGrant, PeerIdentity, PluginList, Project } from "@tenonade/protocol";
import { delayCommand, entry, launchDesktop, send, shot, tenon, withDesktop } from "./desktop";

const SECRET = "s3cr3t-7x9Q";

const git = (cwd: string, ...args: string[]) => execFileSync("git", [
  "-c", "user.name=E2E", "-c", "user.email=e2e@example.org", "-c", "commit.gpgSign=false", ...args,
], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

async function freePort() {
  const server = createServer().listen(0);
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (!address || typeof address === "string") throw new Error("Missing port");
  return address.port;
}

async function peerDaemon(home: string, device: string, role: "lead" | "worker", ...args: string[]) {
  const child = fork(resolve("e2e/peer-daemon.mjs"), [role, ...args], { env: { ...process.env, TENON_HOME: home, E2E_DEVICE: device } });
  try {
    await once(child, "message", { signal: AbortSignal.timeout(10_000) });
    return child;
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

async function stop(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, "exit");
  child.kill(signal);
  await done;
}

/** 目录下所有文件里是否出现 text。跳过 skip 中的子目录。 */
function contains(dir: string, text: string, skip: string[]): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((file) => {
    const path = join(dir, file.name);
    if (skip.includes(path)) return false;
    if (file.isDirectory()) return contains(path, text, skip);
    return file.isFile() && readFileSync(path).includes(text);
  });
}

test("跨机委派 · 接受邀请时本机 daemon 不可用，重启桌面端后补完关联", async () => {
  await withDesktop("pending-peer", async (start, home) => {
    const homeB = join(home, "b");
    mkdirSync(homeB);
    const port = await freePort();
    tenon(homeB, "lan", "enable", "--port", String(port));
    const b = await peerDaemon(homeB, "b-host", "worker");
    // 只接受连接，不回应握手。测试中断时不留下无法处理 IPC 断线的暂停进程。
    const pending = createServer(socket => socket.resume());
    let a: ChildProcess | undefined;
    try {
      mkdirSync(join(home, "run"));
      pending.listen(join(home, "run", "daemon.sock"));
      await once(pending, "listening");
      const { peerId: peerB }: PeerIdentity = tenon(homeB, "peer", "identity");
      const invite = new URL(tenon(homeB, "pair").link);
      invite.searchParams.set("addr", "127.0.0.1:" + port);
      const page = await start();
      await page.getByRole("button", { name: "添加电脑", exact: true }).click();
      await page.getByLabel("配对链接", { exact: true }).fill(invite.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(page.getByRole("navigation").getByRole("group", { name: "b-host" })).toBeVisible();
      expect(tenon(homeB, "peer", "list").peers).toEqual([]);
      // 旧窗口仍在等握手。新窗口连上真实的 A 后才有身份可以补做关联。
      pending.close();
      a = await peerDaemon(home, "a-host", "lead");
      const { peerId: peerA }: PeerIdentity = tenon(home, "peer", "identity");
      const reopened = await start();
      await expect(reopened.getByRole("navigation").getByRole("group", { name: "b-host" })).toBeVisible();
      await expect.poll(() => tenon(home, "peer", "list").peers)
        .toMatchObject([{ peerId: peerB, outboundEnabled: true, state: "online" }]);
      expect(tenon(homeB, "peer", "grant", "--", peerA)).toMatchObject({ enabled: true, access: "full" });
    } finally {
      if (pending.listening) pending.close();
      if (a) await stop(a, "SIGTERM");
      await stop(b, "SIGTERM");
    }
  });
});

test("跨机镜像 · 选另一台电脑的助手时原地启用两边的 Remote hand，随后能跑镜像任务，也能启用那台的总管", async () => {
  await withDesktop("mirror", async (start, home) => {
    const homeB = join(home, "b");
    const repo = join(home, "work");
    mkdirSync(homeB);
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    tenon(home, "project", "add", repo);
    const port = await freePort();
    tenon(homeB, "lan", "enable", "--port", String(port));
    const daemons = await Promise.all([peerDaemon(home, "a-host", "lead", "--builtins"), peerDaemon(homeB, "b-host", "worker", "--builtins")]);
    try {
      const invite = new URL(tenon(homeB, "pair").link);
      invite.searchParams.set("addr", "127.0.0.1:" + port);
      const page = await start();
      await page.getByRole("button", { name: "添加电脑", exact: true }).click();
      await page.getByLabel("配对链接", { exact: true }).fill(invite.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(page.getByRole("navigation").getByRole("group", { name: "b-host" })).toBeVisible();
      const { peerId: peerA }: PeerIdentity = tenon(home, "peer", "identity");
      await expect.poll(() => tenon(home, "peer", "list").peers).toMatchObject([{ outboundEnabled: true, state: "online" }]);
      expect(tenon(homeB, "peer", "grant", "--", peerA)).toMatchObject({ enabled: true, access: "full" });

      await page.getByRole("button", { name: "Lead", exact: true }).click();
      const target = page.getByRole("menuitemradio", { name: /^b-host · worker/ });
      await target.click();
      const enable = page.getByRole("group", { name: "要先启用 Remote hand" });
      await expect(enable).toContainText("还没启用：本机、b-host");
      const plugin = (at: string, id: string) => (tenon(at, "plugin", "list") as PluginList).plugins.find((item) => item.manifest.id === id);
      expect(plugin(homeB, "remote-hand")).toMatchObject({ enabled: false });
      await enable.getByRole("button", { name: "在两台电脑上启用" }).click();
      await expect(target).toHaveAttribute("aria-checked", "true");
      for (const at of [home, homeB]) await expect.poll(() => plugin(at, "remote-hand")).toMatchObject({ enabled: true, peer: true, status: "running" });
      await page.keyboard.press("Escape");
      await send(page, "看一下项目");
      // 镜像任务的说明随消息发送，会被模拟驱动复述，这里只看写回完成。
      await expect(page.getByText(/^Remote hand · 轮次结束前 · 已完成/)).toBeVisible();
      await expect(page.locator("header").getByText("在 b-host 上运行 · 镜像")).toBeVisible();

      await page.getByRole("button", { name: "新任务", exact: true }).click();
      await page.getByRole("button", { name: "电脑：本机" }).click();
      await page.getByRole("menuitemradio", { name: "b-host" }).click();
      await page.getByRole("button", { name: "启用总管" }).click();
      await expect(page.getByRole("heading", { name: "想让总管盯哪件事？" })).toBeVisible();
      expect(plugin(homeB, "super-agent")).toMatchObject({ enabled: true, status: "running" });
      expect(plugin(home, "super-agent")).toMatchObject({ enabled: false });

      // 任务面板读那台电脑上的总管。别处开关内置插件时，打开着的面板马上跟着变，也能从这里重新启用。
      const { id: projectId } = tenon(homeB, "project", "add", repo);
      const runtimeId = (tenon(homeB, "runtime", "list") as ListRuntimesResult).runtimes[0]!.id;
      tenon(homeB, "session", "create", "--project", projectId, "--runtime", runtimeId, "--title", "总管", "--plugin", "super-agent");
      await page.getByRole("navigation").getByRole("group", { name: "b-host" }).getByRole("button", { name: "总管", exact: true }).last().click();
      await page.locator("header").getByRole("button", { name: "任务面板" }).click();
      const side = page.getByRole("complementary", { name: "右侧边栏" });
      await expect(side.getByText("没有需要你决定的事")).toBeVisible();
      tenon(homeB, "plugin", "disable", "super-agent");
      await expect(side.getByText("“Super agent”已停用")).toBeVisible();
      tenon(homeB, "plugin", "enable", "super-agent");
      await expect(side.getByText("没有需要你决定的事")).toBeVisible();
      tenon(homeB, "plugin", "disable", "super-agent");
      await side.getByRole("button", { name: "去插件页" }).click();
      await page.getByRole("listitem", { name: /Super agent/ }).getByRole("checkbox").click();
      await expect.poll(() => plugin(homeB, "super-agent")).toMatchObject({ enabled: true, status: "running" });
    } finally {
      await Promise.all(daemons.map((daemon) => stop(daemon, "SIGTERM")));
    }
  });
});

test("跨机委派 · 配对授权、卡片跳转、目标机审批与密文、两轮回执、单侧断线与重启", async () => {
  test.setTimeout(240_000);
  await withDesktop("peers", async (start, home) => {
    // A 是桌面端所在的发起机，B 是同一台机器上另一个 TENON_HOME 和端口的目标机。
    const homeB = join(home, "b");
    const repo = join(home, "work");
    mkdirSync(repo);
    mkdirSync(homeB);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    const head = git(repo, "rev-parse", "HEAD");
    const clone = join(homeB, "work");
    git(home, "clone", "-q", "--no-local", repo, clone);
    tenon(home, "project", "add", repo);
    const projectB: Project = tenon(homeB, "project", "add", clone);
    const other = join(homeB, "other");
    mkdirSync(other);
    const otherB: Project = tenon(homeB, "project", "add", other);
    const port = await freePort();
    tenon(homeB, "lan", "enable", "--port", String(port));
    const portA = await freePort();
    tenon(home, "lan", "enable", "--port", String(portA));
    let b = await peerDaemon(homeB, "b-host", "worker");
    const a = await peerDaemon(home, "a-host", "lead");
    // 邀请只用回环地址，同一时间只有一份有效邀请。
    const invite = () => {
      const url = new URL(tenon(homeB, "pair").link);
      url.searchParams.set("addr", "127.0.0.1:" + port);
      return url.toString();
    };
    try {
      const { peerId: peerA }: PeerIdentity = tenon(home, "peer", "identity");
      const { peerId: peerB }: PeerIdentity = tenon(homeB, "peer", "identity");

      // A 只粘贴一次 B 的邀请，同时建立用户连接和 daemon 出站目标。
      const page = await start();
      const nav = page.getByRole("navigation");
      await expect(nav.getByText("work")).toBeVisible();
      await page.getByRole("button", { name: "设置" }).click();
      await page.getByRole("button", { name: "电脑与内网" }).click();
      const settings = page.getByRole("region", { name: "设置" });
      await settings.getByRole("button", { name: "添加电脑" }).click();
      const dialog = page.getByRole("dialog", { name: "添加电脑" });
      await dialog.getByLabel("配对链接").fill(invite());
      await dialog.getByRole("button", { name: "配对并连接" }).click();
      await expect(dialog).toBeHidden();
      const rowB = settings.getByRole("region", { name: "已连接的电脑" }).getByRole("listitem", { name: "b-host" });
      const outbound = rowB.getByRole("checkbox", { name: "向此电脑交办" });
      await expect(nav.getByRole("group", { name: "b-host" }).getByText("work")).toBeVisible();
      await expect(nav.getByRole("group", { name: "本机" }).getByText("work")).toBeVisible();
      await expect(outbound).toBeChecked();
      await outbound.click();
      await expect(outbound).not.toBeChecked();

      // 普通重连不改变手动关闭的状态。
      await page.reload();
      await expect(nav.getByRole("group", { name: "b-host" }).getByText("内网")).toBeVisible();
      await page.getByRole("button", { name: "设置" }).click();
      await page.getByRole("button", { name: "电脑与内网" }).click();
      await expect(outbound).toBeVisible();
      await expect(outbound).not.toBeChecked();
      await outbound.click();
      await expect(outbound).toBeChecked();

      // B 也能访问 A 时，移除 B 只关掉出站、保留登记；重新接受邀请后恢复交办。
      const reverse = new URL(tenon(home, "pair").link);
      reverse.searchParams.set("addr", "127.0.0.1:" + portA);
      execFileSync(process.execPath, [entry, "peer", "pair", "--stdin"], {
        env: { ...process.env, TENON_HOME: homeB }, input: reverse.toString(), encoding: "utf8", timeout: 20_000,
      });
      await expect(settings.getByRole("region", { name: "交办权限" }).getByRole("listitem", { name: "b-host" })).toBeVisible();
      await rowB.getByRole("button", { name: "移除 b-host" }).click();
      await page.getByRole("dialog", { name: "移除 b-host" }).getByRole("button", { name: "移除电脑" }).click();
      await expect(nav.getByRole("group", { name: "b-host" })).toHaveCount(0);
      expect(tenon(home, "peer", "list").peers).toMatchObject([{ peerId: peerB, outboundEnabled: false }]);
      await settings.getByRole("button", { name: "添加电脑" }).click();
      await dialog.getByLabel("配对链接").fill(invite());
      await dialog.getByRole("button", { name: "配对并连接" }).click();
      await expect(dialog).toBeHidden();
      await expect(outbound).toBeChecked();
      await shot(page, "peers-a-paired");

      // B 的桌面端按来源关闭并重新开启，再调到协作并试一次按项目调低。
      const appB = await launchDesktop(homeB, home);
      try {
        const pageB = await appB.firstWindow();
        await expect(pageB.getByRole("navigation").getByText("work")).toBeVisible();
        await pageB.getByRole("button", { name: "设置" }).click();
        await pageB.getByRole("button", { name: "电脑与内网" }).click();
        const rowA = pageB.getByRole("region", { name: "交办权限" }).getByRole("listitem", { name: "a-host" });
        const allow = rowA.getByRole("checkbox", { name: "允许 a-host 向本机交办" });
        await expect(allow).toBeEnabled();
        if (await allow.isChecked()) await allow.click();
        await expect(allow).not.toBeChecked();
        await expect(rowB.getByRole("alert")).toContainText("目标电脑尚未授权本机");
        await allow.click();
        await expect(allow).toBeChecked();
        await expect(rowA.getByRole("radio", { name: "完全" })).toBeChecked();
        await expect(rowA).toContainText("不提供操作系统级隔离");
        await shot(pageB, "peers-b-risk");
        await rowA.getByRole("radio", { name: "协作" }).click();
        await expect(rowA.getByRole("radio", { name: "协作" })).toBeChecked();
        const projectGrant = rowA.getByLabel("work 的授权");
        await projectGrant.selectOption("read-only");
        await expect.poll(() => (tenon(homeB, "peer", "grant", "--", peerA) as PeerGrant).projectOverrides)
          .toEqual([{ projectId: projectB.id, access: "read-only" }]);
        // 前一次还没保存完，切换设置分类再改另一个项目，两次限档都要生效。
        const otherGrant = rowA.getByLabel("other 的授权");
        await projectGrant.selectOption("");
        await expect(projectGrant).toHaveValue("");
        await delayCommand(pageB, "SetPeerGrant", 1000);
        await projectGrant.selectOption("read-only");
        await pageB.getByRole("button", { name: "外观", exact: true }).click();
        await expect(rowA).toHaveCount(0);
        await pageB.getByRole("button", { name: "电脑与内网" }).click();
        await otherGrant.selectOption("read-only");
        await expect(otherGrant).toHaveValue("read-only");
        await expect(projectGrant).toHaveValue("read-only");
        expect((tenon(homeB, "peer", "grant", "--", peerA) as PeerGrant).projectOverrides)
          .toEqual([{ projectId: projectB.id, access: "read-only" }, { projectId: otherB.id, access: "read-only" }]);
        await projectGrant.selectOption("");
        await otherGrant.selectOption("");
        await expect.poll(() => tenon(homeB, "peer", "grant", "--", peerA))
          .toMatchObject({ enabled: true, access: "collaborate", projectOverrides: [] });
        await shot(pageB, "peers-b-grant");
      } finally {
        await appB.close();
      }

      // A：B 授权后自动重连。
      await expect(rowB.getByRole("alert")).toHaveCount(0, { timeout: 40_000 });
      await shot(page, "peers-a-online");
      await page.keyboard.press("Escape");
      await expect(settings).toBeHidden();

      await send(page, "请 B 机核对测试命令");
      await expect(page.getByText("完成：请 B 机核对测试命令", { exact: true })).toBeVisible();
      const { sessions }: ListSessionsResult = tenon(home, "session", "list");
      const parent = sessions.find((session) => session.title === "请 B 机核对测试命令")!;
      const { runtimes }: ListRuntimesResult = tenon(homeB, "runtime", "list");
      tenon(home, "delegate", "--from", parent.id, "--id", "check", "--peer", peerB, "--runtime", runtimes[0]!.id,
        "--project", projectB.id, "--task", "需要审批：核对 B 机测试命令");

      // 父卡片显示目标机、实际权限、授权档、基线短号和待办数量，不显示审批原文。
      const card = page.getByRole("button", { name: "交给 Worker · b-host" });
      for (const text of ["等待输入", "权限：自动", "授权：协作", head.slice(0, 7), "待审批 1", "到 b-host 上处理"]) {
        await expect(card).toContainText(text);
      }
      await expect(page.getByText("允许读取 B 机的 README.md 吗？")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^本次允许/ })).toHaveCount(0);
      await shot(page, "peers-card-pending");

      // A 和 B 同时在线，点卡片直接在 B 的连接上打开，无需第二份邀请。
      await card.click();
      await expect(page.getByRole("dialog", { name: "连接 b-host" })).toHaveCount(0);
      await expect(nav.getByText("请 B 机核对测试命令")).toBeVisible();
      await expect(page.getByText("允许读取 B 机的 README.md 吗？")).toBeVisible();
      const back = page.getByRole("button", { name: "来自 本机 的交办，点击回到发起的任务" });
      await expect(back).toBeVisible();
      await shot(page, "peers-child-approval");
      await page.getByRole("button", { name: /^本次允许/ }).click();
      await page.getByLabel("回答").fill(SECRET);
      await page.getByRole("button", { name: "提交" }).click();
      await expect(page.getByText("完成：需要审批：核对 B 机测试命令（已收到口令）", { exact: true })).toBeVisible();

      // 来源条回到 A 的发起会话，回执 #1 已到。
      await back.click();
      await expect(page.locator("header")).toContainText("请 B 机核对测试命令");
      await expect(card).toContainText("回执 #1：完成：需要审批：核对 B 机测试命令（已收到口令）");
      await expect(card).not.toContainText("待审批");

      // 已配对 B：点卡片直接续聊，第二轮回执回到 A。
      await card.click();
      await expect(page.locator("header")).toContainText("需要审批：核对 B 机测试命令");
      await expect(back).toBeVisible();
      await send(page, "再核对一次构建命令");
      await expect(page.getByText("完成：再核对一次构建命令", { exact: true })).toBeVisible();
      await back.click();
      await expect(card).toContainText("回执 #2：完成：再核对一次构建命令");
      await shot(page, "peers-card-receipt");
      // 密文只经过 B，A 的 daemon 数据里没有。
      expect(contains(home, SECRET, [homeB, join(home, "profile")])).toBe(false);

      // 单侧断线：在 B 上等审批时 B 退出。界面保留内容并置灰，禁止审批和续聊。
      await card.click();
      await expect(page.locator("header")).toContainText("需要审批：核对 B 机测试命令");
      await send(page, "需要审批：第三轮");
      const approve = page.getByRole("button", { name: /^本次允许/ });
      await expect(approve).toBeVisible();
      await stop(b, "SIGKILL");
      await expect(page.getByRole("status").filter({ hasText: "正在重连" })).toContainText("b-host");
      await expect(approve).toBeDisabled();
      const box = page.getByRole("textbox", { name: "消息" });
      await expect(box).toHaveAttribute("placeholder", /^连接已断开/);
      await box.fill("先写着");
      await expect(page.getByRole("button", { name: "排队", exact: true })).toBeDisabled();
      await box.fill("");
      await expect(page.locator("header")).toContainText("需要审批：核对 B 机测试命令");
      await shot(page, "peers-child-offline");

      // 回到 A：结果不明、目标机离线都有说明；取消请求等目标机确认。
      await back.click();
      await expect(page.locator("header")).toContainText("请 B 机核对测试命令");
      await expect(card).toContainText("状态未知");
      await expect(card).toContainText("结果不明");
      await expect(card).toContainText("目标电脑离线");
      await shot(page, "peers-card-unknown");
      await page.getByRole("button", { name: "取消交办" }).click();
      await expect(card).toContainText("取消待确认");
      await shot(page, "peers-card-cancel-pending");

      // B 重启后 A 自动重连并到 B 核对，卡片离开 unknown。
      b = await peerDaemon(homeB, "b-host", "worker");
      await expect(card).not.toContainText("状态未知", { timeout: 60_000 });
      await expect(card).not.toContainText("取消待确认");
      await shot(page, "peers-card-reconciled");

      // 桌面端重启后卡片从 daemon 恢复。
      const reopened = await start();
      await reopened.getByRole("navigation").getByText("请 B 机核对测试命令").click();
      await expect(reopened.getByRole("button", { name: "交给 Worker · b-host" })).toContainText("回执 #");
      expect(contains(home, SECRET, [homeB, join(home, "profile")])).toBe(false);
    } finally {
      await stop(b, "SIGTERM");
      await stop(a, "SIGTERM");
    }
  });
});
