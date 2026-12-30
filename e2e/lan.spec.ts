import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import Bonjour from "bonjour-service";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { computerName, delayCommand, freePort, launchDesktop, observe, openAddComputer, send, shot, startDaemon, stop, tenon, withDesktop } from "./desktop";

const PRIVATE_IPV4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

function remoteDaemon(home: string, port: number) {
  tenon(home, "lan", "enable", "--port", String(port));
  return startDaemon(home);
}

async function openNetwork(page: Page) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "电脑与连接" }).click();
  return page.getByRole("checkbox", { name: "允许其他设备通过局域网连接这台" });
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
      const mdns = await mdnsSees(port);
      console.log("LAN", ip, "mDNS", mdns ? "available" : "unavailable, using pairing address");
      // 即使远端正在广播，侧栏不列出未配对的电脑。
      await expect(nav.getByRole("heading", { level: 2 })).toHaveText(["Domo", "本机"]);
      await openAddComputer(page);
      const input = page.getByLabel("配对链接", { exact: true });
      await input.fill("invalid");
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(page.getByRole("alert")).toHaveText("配对链接格式无效");
      await expect(page.locator("nav").getByText("tenon-local")).toBeVisible();

      // 只保留真实网卡地址，避免回环地址或其他虚拟网卡让测试误通过。
      const url = new URL(tenon(remote, "pair", "--configured").link);
      const address = ip + ":" + port;
      expect(url.searchParams.getAll("addr")).toContain(address);
      url.searchParams.set("addr", address);
      await input.fill("");
      await input.focus();
      await page.keyboard.insertText(url.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(nav.getByText("tenon-remote")).toBeVisible();
      await expect(nav.getByRole("group", { name: "本机", exact: true }).getByText("tenon-local")).toBeVisible();
      await expect(nav.getByRole("group", { name: computerName, exact: true })).toContainText("tenon-remote");
      await page.getByRole("button", { name: `${computerName} 的更多操作` }).click();
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
      await shot(page, "lan-hosts");
      await page.getByRole("menuitem", { name: "在这台电脑上新建对话" }).click();
      const profile = join(home, "profile");
      for (const file of ["client.key", "paired-hosts.json"]) {
        expect(statSync(join(profile, file)).mode & 0o777).toBe(0o600);
      }
      const saved = readFileSync(join(profile, "paired-hosts.json"), "utf8");
      expect(saved.includes("secret")).toBe(false);
      expect(JSON.parse(saved).hosts[0].addresses).toContain(address);
      const clients = tenon(remote, "clients", "list").clients;
      expect(clients).toHaveLength(1);
      expect(JSON.parse(saved)).not.toHaveProperty("selected");
      const { peerId, deviceId } = tenon(remote, "peer", "identity");
      expect(JSON.parse(saved).hosts[0].deviceId).toBe(deviceId);
      expect(deviceId).not.toBe(computerName);
      const online = () => expect.poll(() => tenon(home, "peer", "list").peers)
        .toMatchObject([{ peerId, state: "online", outboundEnabled: true }]);
      const registeredPort = (expected: number) =>
        expect.poll(() => JSON.parse(readFileSync(join(home, "peer-targets.json"), "utf8"))[0].addresses[0])
          .toMatch(new RegExp(":" + expected + "$"));
      await online();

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
      const cursor = await page.evaluate(() => window.snapshotCursor);
      expect(before.findLast(event => event.type === "TurnEnded")).toMatchObject({ status: "completed" });
      expect(before).toContainEqual(expect.objectContaining({
        type: "ItemUpdated", item: expect.objectContaining({ type: "approval", status: "answered", decision: "allowOnce" }),
      }));
      expect(tenon(remote, "session", "list").sessions).toMatchObject([{ title }]);

      await stop(daemon, "SIGKILL");
      const banner = page.getByRole("status").filter({ hasText: "正在重连" });
      await expect(banner).toContainText(computerName);
      await expect(nav.getByRole("group", { name: "本机", exact: true }).getByText("tenon-local")).toBeVisible();
      await expect(nav.getByRole("group", { name: computerName, exact: true }).getByText(title)).toBeVisible();
      expect(tenon(home, "session", "list").sessions).toHaveLength(0);
      await shot(page, "lan-disconnected");
      // 组播可用时换端口，旧地址必然失败，必须用 mDNS 找到新地址并用原密钥重连。
      const restartPort = mdns ? await freePort() : port;
      daemon = await remoteDaemon(remote, restartPort);
      await expect(banner).toBeHidden();
      // 直连恢复后，本机 daemon 的出站登记也必须改到已验明身份的新端口。
      await registeredPort(restartPort);
      await online();
      const after = await page.evaluate(() => window.received);
      expect(after.slice(before.length).filter(event => event.type !== "SessionUpdated")).toMatchObject([{ type: "RunEnded", status: "completed" }]);
      // 重启时对话空闲，不冒出错误卡。
      await expect(page.getByText("Daemon interrupted", { exact: true })).toHaveCount(0);
      expect(after.map((event) => event.seq)).toEqual(after.map((_, index) => cursor + index + 1));
      await expect(page.getByText("已允许（本次）")).toHaveCount(1);
      await shot(page, "lan-reconnected");

      if (mdns) {
        // 只更新地址，即使本机已关出站、对方已忘记来源，也不会重新授权或补绑。
        const source = tenon(home, "peer", "identity").peerId;
        tenon(home, "peer", "disable", "--", peerId);
        tenon(remote, "peer", "forget", "--", source);
        const nextPort = await freePort();
        tenon(remote, "lan", "enable", "--port", String(nextPort));
        await registeredPort(nextPort);
        expect(tenon(home, "peer", "list").peers).toMatchObject([{ peerId, outboundEnabled: false, state: "disabled" }]);
        expect(tenon(remote, "peer", "list").peers).toEqual([]);
      }

      // 整个应用重启时远端不可达。上次选择和正文只能来自本机磁盘，不能依赖连接速度。
      await stop(daemon, "SIGTERM");
      const reopened = await start();
      await expect(reopened.getByRole("navigation").getByText(title)).toBeVisible();
      await expect(reopened.locator("[data-offline=true]").getByText(/即可启动开发服务器/)).toBeVisible();
      daemon = await startDaemon(remote);
      await expect(reopened.getByRole("textbox", { name: "消息" })).toBeEnabled();
      await expect(reopened.getByText(/即可启动开发服务器/)).toHaveCount(1);
      await expect(reopened.getByText("已允许（本次）")).toHaveCount(1);
      expect(tenon(home, "daemon", "status").running).toBe(true);
      // 忘记来源后，名称从 daemon 的电脑名退回桌面端配对时的主机名，其余不变。
      expect(tenon(remote, "clients", "list").clients).toEqual([{ ...clients[0], name: expect.any(String) }]);
      await shot(reopened, "lan-reopened");

      tenon(remote, "clients", "revoke", clients[0].clientId);
      // 撤销后重试也不会成功，停止重连并说明原因。
      await expect(reopened.getByText(/拒绝了连接.*请重新配对/)).toBeVisible();
      await expect(reopened.getByRole("navigation").getByText(title)).toHaveCount(0);
      await expect(reopened.getByText(/即可启动开发服务器/)).toHaveCount(0);
      // 在那台电脑的卡片上用新的邀请重新配对。
      await reopened.getByRole("button", { name: "设置", exact: true }).click();
      await reopened.getByRole("button", { name: "电脑与连接" }).click();
      await reopened.getByRole("region", { name: "已连接的电脑" }).getByRole("listitem").first().getByRole("button").click();
      const again = reopened.getByRole("button", { name: "重新配对" });
      await again.scrollIntoViewIfNeeded();
      await shot(reopened, "lan-revoked");
      await again.click();
      const repair = reopened.getByRole("dialog", { name: /^重新配对/ });
      const field = repair.getByLabel("配对链接");
      await field.fill(tenon(remote, "pair", "--configured").link);
      await expect(field).toHaveAttribute("type", "password");
      await repair.getByRole("button", { name: "显示内容" }).click();
      await expect(field).toHaveAttribute("type", "text");
      await shot(reopened, "lan-pair-again");
      await repair.getByRole("button", { name: "配对并连接" }).click();
      await expect(repair).toBeHidden();
      await expect(again).toHaveCount(0);
      await expect(reopened.getByRole("region", { name: "本机连接它（我 → 它）" }).getByText("在线", { exact: true })).toBeVisible();
      await reopened.keyboard.press("Escape");
      await reopened.keyboard.press("Escape");
      await reopened.evaluate(async () => {
        const [host] = await window.tenon!.listHosts();
        await window.tenon!.removeHost(host!.id);
      });
      expect(await reopened.evaluate(() => window.tenon!.listHosts())).toEqual([]);
      await expect(reopened.getByRole("navigation").getByRole("group", { name: "本机", exact: true }).getByText("tenon-local")).toBeVisible();
      await expect(reopened.getByRole("navigation").getByText(title)).toHaveCount(0);
      console.log("LAN ports", port, "→", restartPort, "· allow · cursor", before.length, "→", after.length,
        "· reopen · revoke · remove OK");
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("局域网 · 用量按电脑保存，远端离线重启时仍计入，恢复后只补差异", async () => {
  await withDesktop("lan-usage", async (start, home) => {
    const remote = join(home, "remote");
    const add = (root: string, id: string) => {
      const dir = join(root, ".claude/projects/-cache");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, id + ".jsonl"), JSON.stringify({
        type: "assistant", requestId: id, sessionId: id, timestamp: new Date().toISOString(),
        message: { model: "demo", usage: { input_tokens: 123 } },
      }) + "\n");
    };
    add(home, "local");
    add(remote, "remote");
    const project = join(remote, "remote-project");
    mkdirSync(project);
    tenon(remote, "project", "add", project);
    const port = await freePort();
    tenon(remote, "lan", "enable", "--port", String(port));
    const local = await startDaemon(home, home, true);
    let daemon;
    try {
      daemon = await startDaemon(remote, remote, true);
      const page = await start();
      await openAddComputer(page);
      const invite = new URL(tenon(remote, "pair", "--configured").link);
      invite.searchParams.set("addr", "127.0.0.1:" + port);
      await page.getByLabel("配对链接", { exact: true }).fill(invite.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(page.getByRole("navigation").getByText("remote-project")).toBeVisible();
      const usage = async (view: Page) => {
        await view.getByRole("group", { name: "主要入口" }).getByRole("button", { name: "用量", exact: true }).click();
        const frame = view.locator("main iframe, section iframe").filter({ visible: true }).first().contentFrame();
        await expect(frame.locator(".updated")).toContainText("已汇总 2/2 台");
        await expect(frame.locator(".metric.requests .metric-val")).toHaveText("2");
        return frame;
      };
      await usage(page);
      await stop(daemon, "SIGTERM");
      const reopened = await start();
      const frame = await usage(reopened);
      await expect(frame.getByText(/离线，数据更新于/)).toBeVisible();
      await frame.locator("#top").evaluate(top => {
        new MutationObserver(() => {
          if (!top.querySelector(".updated")?.textContent?.includes("2/2")) top.dataset.dropped = "true";
        }).observe(top, { subtree: true, childList: true, characterData: true });
      });
      // 不同日的合并由单测覆盖。这里同一日新增一笔，替换该日时不能重复算原来的用量。
      add(remote, "extra");
      daemon = await startDaemon(remote, remote, true);
      await expect(frame.locator(".metric.requests .metric-val")).toHaveText("3");
      await expect(frame.getByText(/离线，数据更新于/)).toHaveCount(0);
      await expect(frame.locator("#top")).not.toHaveAttribute("data-dropped", "true");
      await reopened.evaluate(async () => {
        const [host] = await window.tenon!.listHosts();
        await window.tenon!.removeHost(host!.id);
      });
      await expect(frame.locator(".metric.requests .metric-val")).toHaveText("1");
    } finally {
      if (daemon) await stop(daemon, "SIGTERM");
      await stop(local, "SIGTERM");
    }
  });
});

test("局域网 · 在设置里开关内网，另一台粘贴邀请后浏览目录、添加工作树、新建任务，断开后自动恢复", async () => {
  test.setTimeout(120_000);
  // home 是被连接的电脑，client 是另一台电脑上的桌面端，各有自己的 daemon 和数据。
  await withDesktop("lan-switch", async (start, home) => {
    const client = join(home, "c");
    const user = join(home, "user");
    const site = join(user, "code", "site");
    mkdirSync(client);
    mkdirSync(site, { recursive: true });
    const git = (...args: string[]) => execFileSync("git", [
      "-c", "user.name=E2E", "-c", "user.email=e2e@example.org", "-c", "commit.gpgSign=false", ...args,
    ], { cwd: site, stdio: "pipe" });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "init");
    git("worktree", "add", "-q", "-b", "feat/ui", "../site-ui");
    const port = await freePort();
    writeFileSync(join(home, "config.json"), JSON.stringify({ lan: { port } }));
    const daemon = await startDaemon(home, user);
    try {
      const host = await start();
      const allow = await openNetwork(host);
      await expect(allow).toBeEnabled();
      await expect(allow).not.toBeChecked();
      await expect(host.getByRole("button", { name: "邀请连接本机", exact: true })).toBeEnabled();
      await allow.click();
      await expect(allow).toBeChecked();
      await host.getByRole("button", { name: "邀请连接本机", exact: true }).click();
      await host.getByRole("button", { name: "仅限局域网", exact: true }).click();
      const offer = host.getByLabel("配对二维码");
      await expect(offer).toBeVisible();
      // 让复制降级到手动选择，测试用的邀请不写入系统剪贴板。
      await host.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
      await host.getByRole("button", { name: "复制链接" }).click();
      const countdown = host.getByText(/\d:\d\d 后过期/);
      await expect(countdown).not.toHaveText(await countdown.innerText());
      await shot(host, "lan-offer");
      const invite = new URL(await host.getByLabel("生成的配对链接").inputValue());
      // 主窗口不可见时暂停读取，回来时本地显示已过期，但配对在有效期内完成了。
      await host.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, value: true }));
      invite.searchParams.set("addr", "127.0.0.1:" + port);

      const app = await launchDesktop(client, home);
      try {
        const page = await app.firstWindow();
        const nav = page.getByRole("navigation").first();
        await openAddComputer(page);
        const pairing = page.getByRole("dialog", { name: "添加电脑" });
        await pairing.getByLabel("配对链接").fill(invite.toString());
        await pairing.getByRole("button", { name: "配对并连接" }).click();
        await expect(pairing).toBeHidden();
        await host.evaluate(() => {
          const now = Date.now;
          Date.now = () => now() + 6 * 60_000;
          Reflect.deleteProperty(document, "hidden");
          document.dispatchEvent(new Event("visibilitychange"));
          Date.now = now;
        });
        await expect(offer).toHaveCount(0, { timeout: 10_000 });
        await expect(host.getByText(/这份邀请已被使用/)).toBeVisible();
        await host.keyboard.press("Escape");
        const remote = nav.getByRole("group", { name: computerName, exact: true });
        await expect(remote.getByText("直连", { exact: true })).toBeVisible();

        // 从那台电脑的主目录开始，逐级找到主工作树和附加工作树，分别添加。
        const browse = page.getByRole("dialog", { name: `在 ${computerName} 上添加项目` });
        const path = browse.getByLabel("当前文件夹");
        const add = async (name: string) => {
          await remote.getByRole("button", { name: computerName, exact: true }).hover();
          await page.getByRole("button", { name: `在 ${computerName} 上添加项目` }).click();
          if (name === "site") {
            await expect(path).toHaveText(user);
            await browse.getByRole("button", { name: "code" }).click();
          } else await expect(path).toHaveText(join(user, "code"));
          await expect(browse.getByRole("listitem").filter({ hasText: "Git 仓库" })).toHaveCount(2);
          await shot(page, "lan-directory");
          await browse.getByRole("button", { name: new RegExp(`^${name}(?!-)`) }).click();
          await expect(path).toHaveText(join(user, "code", name));
          await browse.getByRole("button", { name: "下一步" }).click();
          await page.getByRole("dialog").getByRole("button", { name: "添加项目", exact: true }).click();
          await expect(browse).toBeHidden();
          await expect(page.getByRole("main").getByRole("button", { name, exact: true })).toBeVisible();
        };
        const hint = nav.getByText("先选一个放着你要处理的文件的文件夹。");
        await expect(hint).toBeVisible();
        await add("site");
        await expect(hint).toHaveCount(0);
        await expect(remote.getByRole("heading", { level: 3 })).toHaveText(["site"]);
        await add("site-ui");

        // 等审批时就能看到标题，取第一行的前 40 个字。
        const line = "把侧栏的间距调小一点，标题和图标对齐，窄窗口下不要换行，改完以后截图给我看看效果如何";
        await delayCommand(page, "CreateSession", 3000);
        await send(page, line + "\n第二行不进标题");
        // 还在创建时不能换电脑和项目，离开再回来也一样，免得把正在发送的话搬走再发一次。
        const main = page.getByRole("main");
        const pickers = [main.getByRole("button", { name: `电脑：${computerName}`, exact: true }), main.getByRole("button", { name: "site-ui", exact: true })];
        for (const picker of pickers) await expect(picker).toBeDisabled({ timeout: 500 });
        await page.getByRole("button", { name: "设置", exact: true }).click();
        await expect(page.getByRole("region", { name: "设置", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "新对话", exact: true }).click();
        for (const picker of pickers) await expect(picker).toBeDisabled({ timeout: 500 });
        for (const picker of pickers) await expect(picker).toBeEnabled();
        await expect(page.getByRole("textbox", { name: "消息" })).toHaveValue("");
        await remote.getByRole("button", { name: new RegExp("^" + line.slice(0, 10)) }).click();
        await expect(page.getByText("等待你审批")).toBeVisible();
        const title = [...line].slice(0, 40).join("");
        const task = remote.getByRole("button", { name: new RegExp("^" + title) });
        await expect(task.getByText(title, { exact: true })).toBeVisible();
        await expect(task).toContainText("feat/ui");
        await expect(remote.getByRole("heading", { level: 3 })).toHaveText(["site"]);
        await page.getByRole("button", { name: /^本次允许/ }).click();
        await expect(page.getByText(/即可启动开发服务器/)).toBeVisible();
        await shot(page, "lan-worktree");
        // 被连接的电脑自己的列表同步更新，它停在设置页，侧栏没显示。
        await expect(host.getByRole("navigation", { includeHidden: true }).first().getByText(title, { exact: true })).toBeAttached();

        await allow.click();
        await expect(allow).not.toBeChecked();
        await expect(remote.getByText("离线", { exact: true })).toBeVisible();
        await expect(task).toBeVisible();
        expect(await task.evaluate((element) => {
          let opacity = 1;
          for (let at: Element | null = element; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
          return opacity;
        })).toBeLessThan(1);
        await shot(page, "lan-switched-off");

        await allow.click();
        await expect(allow).toBeChecked();
        await expect(remote.getByText("直连", { exact: true })).toBeVisible({ timeout: 40_000 });
        await expect(task).toBeVisible();
      } finally {
        await app.close();
      }
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("局域网 · 启动时端口被占用则显示关闭，再打开说明原因，腾出后能打开", async () => {
  await withDesktop("lan-port", async (start, home) => {
    const blocker = createServer().listen(0);
    await once(blocker, "listening");
    const { port } = blocker.address() as AddressInfo;
    writeFileSync(join(home, "config.json"), JSON.stringify({ lan: { enabled: true, port } }));
    try {
      const page = await start();
      const allow = await openNetwork(page);
      await expect(allow).toBeEnabled();
      await expect(allow).not.toBeChecked();
      await allow.click();
      await expect(page.getByText(`端口 ${port} 打不开，可能被其他程序占用。`)).toBeVisible();
      await expect(allow).toBeEnabled();
      await expect(allow).not.toBeChecked();
      await shot(page, "lan-port-busy");
      // 窗口刚打开、还没连上后台服务就进了设置，连上后照样读到，不误报失败。
      await expect(page.getByText("读取“与其他 Agent 协作”设置失败")).toHaveCount(0);
      await page.getByRole("button", { name: "Domo 与协作" }).click();
      await expect(page.getByRole("checkbox", { name: "与其他 Agent 协作" })).toBeEnabled();
    } finally {
      blocker.close();
      await once(blocker, "close");
    }
    const page = await start();
    const allow = await openNetwork(page);
    await allow.click();
    await expect(allow).toBeChecked();
  });
});
