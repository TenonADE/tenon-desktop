import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { _electron, expect, test } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult, PeerGrant, PeerIdentity, Project } from "@tenonade/protocol";
import { entry, seedLanguage, send, shot, tenon, withDesktop } from "./desktop";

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

async function peerDaemon(home: string, device: string, role: "lead" | "worker") {
  const child = fork(resolve("e2e/peer-daemon.mjs"), [role], { env: { ...process.env, TENON_HOME: home, E2E_DEVICE: device } });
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
    const port = await freePort();
    tenon(homeB, "lan", "enable", "--port", String(port));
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
      await page.getByRole("button", { name: "电脑与配对" }).click();
      const settings = page.getByRole("region", { name: "设置" });
      await expect(settings.getByLabel("本机公钥", { exact: true })).toHaveText(peerA);
      const pairInput = settings.getByLabel("目标电脑邀请");
      await pairInput.fill("tenon://pair?invalid");
      await settings.getByRole("button", { name: "配对", exact: true }).click();
      await expect(settings.getByRole("alert")).toHaveText("配对链接格式无效");
      await pairInput.fill(invite());
      await settings.getByRole("button", { name: "配对", exact: true }).click();
      await expect(settings.getByRole("status")).toContainText("已配对 b-host");
      const rowB = settings.getByRole("listitem", { name: "电脑 b-host" });
      await expect(rowB.getByLabel("b-host 的公钥", { exact: true })).toHaveText(peerB);
      const outbound = rowB.getByRole("checkbox", { name: "向此电脑交办" });
      await expect(nav.getByRole("group", { name: "b-host" }).getByText("work")).toBeVisible();
      await expect(nav.getByRole("group", { name: "本机" }).getByText("work")).toBeVisible();
      // 分别验证可关闭、可开启。两端开关的初始值由运行中的 daemon 决定。
      if (await outbound.isChecked()) await outbound.click();
      await expect(outbound).not.toBeChecked();
      await outbound.click();
      await expect(outbound).toBeChecked();
      await shot(page, "peers-a-paired");

      // B 的桌面端按来源关闭并重新开启，再调到协作并试一次按项目调低。
      seedLanguage(join(homeB, "profile"));
      const appB = await _electron.launch({
        args: ["--user-data-dir=" + join(homeB, "profile"), process.cwd(), "--background"],
        env: { ...process.env, TENON_HOME: homeB, TENON_DAEMON_ENTRY: entry, TENON_MOCK: "0" },
        timeout: 20_000,
      });
      try {
        const pageB = await appB.firstWindow();
        await expect(pageB.getByRole("navigation").getByText("work")).toBeVisible();
        await pageB.getByRole("button", { name: "设置" }).click();
        await pageB.getByRole("button", { name: "电脑与配对" }).click();
        const rowA = pageB.getByRole("listitem", { name: "电脑 a-host" });
        const allow = rowA.getByRole("checkbox", { name: "允许这台电脑向本机交办" });
        await expect(allow).toBeEnabled();
        if (await allow.isChecked()) await allow.click();
        await expect(allow).not.toBeChecked();
        await expect(rowB.getByRole("alert")).toContainText("目标电脑尚未授权本机");
        await allow.click();
        const confirm = pageB.getByRole("dialog", { name: "允许 a-host 向本机交办" });
        await expect(confirm).toContainText("将使用完全档");
        await expect(confirm).toContainText("不提供操作系统级隔离");
        await shot(pageB, "peers-b-risk");
        await confirm.getByRole("button", { name: "允许交办" }).click();
        await expect(allow).toBeChecked();
        await expect(rowA.getByRole("radio", { name: "完全" })).toBeChecked();
        await rowA.getByRole("radio", { name: "协作" }).click();
        await expect(rowA.getByRole("radio", { name: "协作" })).toBeChecked();
        const projectGrant = rowA.getByLabel("work 的授权");
        await projectGrant.selectOption("read-only");
        await expect.poll(() => (tenon(homeB, "peer", "grant", "--", peerA) as PeerGrant).projectOverrides)
          .toEqual([{ projectId: projectB.id, access: "read-only" }]);
        await projectGrant.selectOption("");
        await expect.poll(() => tenon(homeB, "peer", "grant", "--", peerA))
          .toMatchObject({ enabled: true, access: "collaborate", projectOverrides: [] });
        await shot(pageB, "peers-b-grant");
      } finally {
        await appB.close();
      }

      // A：B 授权后自动重连。
      await expect(rowB.getByText("在线")).toBeVisible({ timeout: 40_000 });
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
