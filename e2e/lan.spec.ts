import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import Bonjour from "bonjour-service";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { observe, send, shot, tenon, withDesktop } from "./desktop";

const PRIVATE_IPV4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

async function freePort() {
  const server = createServer().listen(0);
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (!address || typeof address === "string") throw new Error("Missing port");
  return address.port;
}

async function remoteDaemon(home: string, port: number) {
  tenon(home, "lan", "enable", "--port", String(port));
  const child = fork(resolve("e2e/lan-daemon.mjs"), [], {
    env: { ...process.env, TENON_HOME: home },
  });
  try {
    await once(child, "message", { signal: AbortSignal.timeout(10_000) });
    return child;
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
}

// 不依赖界面判断本机能否收发 mDNS：在测试进程里查一次 _tenon._tcp，看能否看到指定端口的远端 daemon。
async function mdnsSees(port: number) {
  const bonjour = new Bonjour();
  try {
    const browser = bonjour.find({ type: "tenon", protocol: "tcp" });
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      if (browser.services.some((service) => service.port === port)) return true;
      await new Promise((done) => setTimeout(done, 200));
    }
    return false;
  } finally {
    bonjour.destroy();
  }
}

async function stop(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, "exit");
  child.kill(signal);
  await done;
}

test("局域网 · 配对、远端会话与审批、断线补推、重启和单独移除电脑", async () => {
  test.setTimeout(90_000);
  const ip = Object.values(networkInterfaces()).flatMap((items) => items ?? [])
    .find((item) => !item.internal && item.family === "IPv4" && PRIVATE_IPV4.test(item.address))?.address;
  test.skip(!ip, "需要测试机的私网 IPv4 局域网地址");
  await withDesktop("lan", async (start, home) => {
    const remote = join(home, "host");
    const project = join(remote, "tenon-remote");
    const local = join(home, "tenon-local");
    mkdirSync(project, { recursive: true });
    mkdirSync(local);
    tenon(remote, "project", "add", project);
    tenon(home, "project", "add", local);
    const port = await freePort();
    let daemon = await remoteDaemon(remote, port);
    try {
      const page = await start();
      await observe(page, "tenon-local");
      const nav = page.getByRole("navigation");
      const computers = page.getByRole("button", { name: "管理电脑" });
      const mdns = await mdnsSees(port);
      console.log("LAN", ip, "mDNS", mdns ? "available" : "unavailable, using pairing address");
      // 即使远端正在广播，菜单不列出未配对的电脑。
      await computers.click();
      await expect(page.getByRole("menuitem", { name: "生成配对链接" })).toHaveCount(0);
      await expect(page.getByRole("menuitem")).toHaveText(["本机", "添加电脑"]);
      await page.getByRole("menuitem", { name: "添加电脑" }).click();
      const input = page.getByLabel("配对链接", { exact: true });
      await input.fill("invalid");
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(page.getByRole("alert")).toHaveText("配对链接格式无效");
      await expect(page.locator("nav").getByText("tenon-local")).toBeVisible();

      // 只保留真实网卡地址，避免回环地址或其他虚拟网卡让测试误通过。
      const url = new URL(tenon(remote, "pair").link);
      const address = ip + ":" + port;
      expect(url.searchParams.getAll("addr")).toContain(address);
      url.searchParams.set("addr", address);
      await input.fill("");
      await input.focus();
      await page.keyboard.insertText(url.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(nav.getByText("tenon-remote")).toBeVisible();
      await expect(nav.getByText("tenon-local")).toBeVisible();
      await expect(nav.getByRole("group", { name: hostname() })).toContainText("tenon-remote");
      await computers.click();
      await expect(page.getByRole("menuitem", { name: hostname() })).toBeVisible();
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
      await expect(page.getByRole("menuitem", { name: "生成配对链接" })).toHaveCount(0);
      await shot(page, "lan-hosts");
      await page.getByRole("menuitem", { name: hostname() }).click();
      const profile = join(home, "profile");
      for (const file of ["client.key", "paired-hosts.json"]) {
        expect(statSync(join(profile, file)).mode & 0o777).toBe(0o600);
      }
      const saved = readFileSync(join(profile, "paired-hosts.json"), "utf8");
      expect(saved.includes("secret")).toBe(false);
      expect(JSON.parse(saved).hosts[0].addresses).toEqual([address]);
      const clients = tenon(remote, "clients", "list").clients;
      expect(clients).toHaveLength(1);
      expect(JSON.parse(saved)).not.toHaveProperty("selected");

      const title = "读一下项目说明，告诉我如何启动";
      await expect(page.getByRole("button", { name: "tenon-remote", exact: true })).toBeVisible();
      await send(page, title);
      await expect(page.getByText("等待你审批")).toBeVisible();
      await expect(page.getByText("允许读取远端项目的 README.md 吗？")).toBeVisible();
      await shot(page, "lan-approval");
      await page.getByRole("button", { name: /^本次允许/ }).click();
      await expect(page.getByText("已允许（本次）")).toBeVisible();
      await expect(page.getByText(/即可启动开发服务器/)).toBeVisible();
      await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
      await shot(page, "lan-reply");
      const before = await page.evaluate(() => window.received);
      expect(before.at(-1)).toMatchObject({ type: "TurnEnded", status: "completed" });
      expect(before).toContainEqual(expect.objectContaining({
        type: "ItemUpdated", item: expect.objectContaining({ type: "approval", status: "answered", decision: "allowOnce" }),
      }));
      expect(tenon(remote, "session", "list").sessions).toMatchObject([{ title }]);

      await stop(daemon, "SIGKILL");
      const banner = page.getByRole("status").filter({ hasText: "正在重连" });
      await expect(banner).toContainText(hostname());
      await expect(nav.getByText("tenon-local")).toBeVisible();
      await expect(nav.getByText(title)).toBeVisible();
      expect(tenon(home, "session", "list").sessions).toHaveLength(0);
      await shot(page, "lan-disconnected");
      // 组播可用时换端口，旧地址必然失败，必须用 mDNS 找到新地址并用原密钥重连。
      const restartPort = mdns ? await freePort() : port;
      daemon = await remoteDaemon(remote, restartPort);
      await expect(banner).toBeHidden();
      await expect(page.getByText("Daemon interrupted", { exact: true })).toBeVisible();
      const after = await page.evaluate(() => window.received);
      expect(after).toHaveLength(before.length + 1);
      expect(after.at(-1)).toMatchObject({ type: "RunEnded", status: "failed" });
      expect(after.map((event) => event.seq)).toEqual(after.map((_, index) => index + 1));
      await expect(page.getByText("已允许（本次）")).toHaveCount(1);
      await shot(page, "lan-reconnected");

      const reopened = await start();
      await expect(reopened.getByRole("navigation").getByText(title)).toBeVisible();
      await reopened.getByRole("navigation").getByText(title).click();
      await expect(reopened.getByText(/即可启动开发服务器/)).toHaveCount(1);
      await expect(reopened.getByText("已允许（本次）")).toHaveCount(1);
      expect(tenon(home, "daemon", "status").running).toBe(true);
      expect(tenon(remote, "clients", "list").clients).toEqual(clients);
      await shot(reopened, "lan-reopened");

      tenon(remote, "clients", "revoke", clients[0].clientId);
      await expect(reopened.getByText(/正在重连/)).toBeVisible();
      await expect(reopened.getByRole("navigation").getByText(title)).toBeVisible();
      await reopened.evaluate(async () => {
        const [host] = await window.tenon!.listHosts();
        await window.tenon!.removeHost(host!.id);
      });
      expect(await reopened.evaluate(() => window.tenon!.listHosts())).toEqual([]);
      await expect(reopened.getByRole("navigation").getByText("tenon-local")).toBeVisible();
      await expect(reopened.getByRole("navigation").getByText(title)).toHaveCount(0);
      console.log("LAN ports", port, "→", restartPort, "· allow · cursor", before.length, "→", after.length,
        "· reopen · revoke · remove OK");
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("本机 · 只在运行中的局域网监听开启时生成配对链接", async () => {
  await withDesktop("lan-offer", async (start, home) => {
    const port = await freePort();
    tenon(home, "lan", "enable", "--port", String(port));
    const page = await start();
    await page.getByRole("button", { name: "管理电脑" }).click();
    await page.getByRole("menuitem", { name: "生成配对链接" }).click();
    const output = page.getByLabel("生成的配对链接");
    await expect(output).toBeVisible();
    expect(await output.evaluate((field: HTMLTextAreaElement) => field.value.startsWith("tenon://pair?"))).toBe(true);
    await expect(page.getByRole("button", { name: "复制链接" })).toBeEnabled();
    const countdown = page.getByText(/\d:\d\d 后过期/);
    await expect(countdown).toBeVisible();
    await expect(countdown).not.toHaveText(await countdown.innerText());
    await shot(page, "lan-offer");
  });
});
