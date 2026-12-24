// 用真实的 relay 进程和两个隔离的 daemon，检查只经 relay 配对、切到直连和回到 relay。
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entry, freePort, observe, openAddComputer, send, shot, startDaemon, stop, tenon, withDesktop } from "./desktop";

const relayMain = resolve("../relay/dist/main.js");
const TOKEN = "e2e-relay-access-token-0123456789abcdef";

async function startRelay(port: number) {
  const child = spawn(process.execPath, [relayMain], {
    env: { TENON_RELAY_ACCESS_TOKEN: TOKEN, TENON_RELAY_PORT: String(port), TENON_RELAY_STUN_PORT: "off" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise<void>((ready) => {
    child.stdout.on("data", (chunk) => { if (String(chunk).includes('"listening"')) ready(); });
  });
  return child;
}

async function approve(page: Page) {
  await page.getByRole("button", { name: /^本次允许/ }).click();
  await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
}

test("relay · 只经 relay 配对、打开会话和续聊，能直连时切过去，关掉直连后回到 relay", async () => {
  test.setTimeout(180_000);
  test.skip(!existsSync(relayMain), "需要并排检出并构建 relay");
  const network = Object.values(networkInterfaces()).some((items) => items?.some((item) => !item.internal && item.family === "IPv4"));
  test.skip(!network, "需要测试机有网卡地址才能直连");
  await withDesktop("relay", async (start, home) => {
    const remote = join(home, "host");
    const project = join(remote, "tenon-remote");
    const local = join(home, "tenon-local");
    mkdirSync(project, { recursive: true });
    mkdirSync(local);
    tenon(remote, "project", "add", project);
    tenon(home, "project", "add", local);
    const relayPort = await freePort();
    let relay = await startRelay(relayPort);
    const daemon = await startDaemon(remote);
    try {
      execFileSync(process.execPath, [entry, "relay", "enable", "--url", `ws://127.0.0.1:${relayPort}`, "--stdin"], {
        env: { ...process.env, TENON_HOME: remote }, input: TOKEN,
      });
      await expect.poll(() => tenon(remote, "relay", "status").state).toBe("online");
      const { link } = tenon(remote, "pair");
      expect([...new URL(link).searchParams.keys()]).not.toContain("addr");

      const page = await start();
      await observe(page, "tenon-local");
      await openAddComputer(page);
      await page.getByLabel("配对链接", { exact: true }).fill(link);
      await page.getByRole("button", { name: "配对并连接" }).click();
      const computer = page.getByRole("navigation").getByRole("group", { name: hostname(), exact: true }).last();
      const via = (text: string) => expect(computer.getByText(text, { exact: true })).toBeVisible({ timeout: 40_000 });
      await expect(computer).toContainText("tenon-remote");
      await via("经 relay");
      const saved = () => JSON.parse(readFileSync(join(home, "profile", "paired-hosts.json"), "utf8")).hosts[0];
      expect(saved()).toMatchObject({ addresses: [], relay: { url: `ws://127.0.0.1:${relayPort}` } });
      // 电脑之间派活目前只走直连，没有直连地址时先不关联。
      expect(tenon(home, "peer", "list").peers).toEqual([]);

      await page.getByRole("button", { name: `${hostname()} 的更多操作` }).last().click();
      await page.getByRole("menuitem", { name: "在这台电脑上新建任务" }).click();
      await send(page, "读一下项目说明");
      await expect(page.getByText("等待你审批")).toBeVisible();
      await approve(page);
      const reply = page.getByText(/即可启动开发服务器/);
      await expect(reply).toHaveCount(1);
      await shot(page, "relay-only");

      // 续聊到一半换到直连，审批和之后的内容接着显示，界面上没有断线。
      await send(page, "再读一次");
      await expect(page.getByText("等待你审批")).toBeVisible();
      await page.evaluate(() => {
        const seen: string[] = [];
        Object.assign(window, { seen });
        new MutationObserver(() => {
          const text = document.body.innerText;
          if (/正在重连|离线/.test(text)) seen.push("offline");
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      });
      const port = await freePort();
      tenon(remote, "lan", "enable", "--port", String(port));
      await via("直连");
      await approve(page);
      await expect(reply).toHaveCount(2);
      expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
      expect(saved().addresses.length).toBeGreaterThan(0);
      await expect.poll(() => tenon(home, "peer", "list").peers).toMatchObject([{ state: "online", outboundEnabled: true }]);
      await shot(page, "relay-to-direct");

      tenon(remote, "lan", "disable");
      await via("经 relay");
      expect(saved()).toMatchObject({ addresses: [] });
      await send(page, "回到 relay 后继续");
      await expect(page.getByText("等待你审批")).toBeVisible();
      await approve(page);
      await expect(reply).toHaveCount(3);
      const seqs = await page.evaluate(() => window.received.map((event) => event.seq));
      expect(seqs).toEqual(seqs.map((_, index) => index + 1));
      await shot(page, "relay-back");

      // 连不上时说明原因，恢复后自动连上。
      await stop(relay, "SIGKILL");
      const banner = page.getByRole("status").filter({ hasText: "正在重连" });
      await expect(banner).toContainText("连不上 relay");
      await shot(page, "relay-unreachable");
      relay = await startRelay(relayPort);
      await via("经 relay");
      await expect(banner).toBeHidden();
      await stop(daemon, "SIGTERM");
      await expect(banner).toContainText("这台电脑不在线");
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "电脑与连接" }).click();
      await expect(page.getByRole("region", { name: "已连接的电脑" })).toContainText("这台电脑不在线");
      await shot(page, "relay-offline");
      console.log("relay → direct → relay · events", seqs.length, "· no gap OK");
    } finally {
      await stop(daemon, "SIGTERM");
      await stop(relay, "SIGTERM");
    }
  });
});
