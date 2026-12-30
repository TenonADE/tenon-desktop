// 用真实的 relay 进程和两个隔离的 daemon，检查只经中继配对、切到直连和回到 relay。
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { once } from "node:events";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ListRuntimesResult, ListSessionsResult, PeerIdentity, Project } from "@tenonade/protocol";
import {
  computerName, entry, freePort, git, observe, openAddComputer, peerDaemon, send, shot, startDaemon, stop, tenon, withDesktop,
} from "./desktop";

const relayMain = resolve("../relay/dist/main.js");
const TOKEN = "e2e-relay-access-token-0123456789abcdef";

async function startRelay(port: number, admin?: number) {
  const child = spawn(process.execPath, [relayMain], {
    env: { TENON_RELAY_PORT: String(port), TENON_RELAY_STUN_PORT: "off", ...(admin
      ? { TENON_RELAY_DATABASE: ":memory:", TENON_RELAY_ADMIN_PORT: String(admin), TENON_RELAY_ADMIN_TOKEN: TOKEN }
      : { TENON_RELAY_ACCESS_TOKEN: TOKEN }) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise<void>((ready, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error("Relay startup timed out")); }, 10_000);
    child.once("exit", () => { clearTimeout(timer); reject(new Error("Relay stopped")); });
    child.stdout.on("data", (chunk) => { if (String(chunk).includes('"listening"')) { clearTimeout(timer); ready(); } });
  });
  return child;
}

async function enableRelay(home: string, port: number) {
  execFileSync(process.execPath, [entry, "relay", "enable", "--url", `ws://127.0.0.1:${port}`, "--stdin"], {
    env: { ...process.env, TENON_HOME: home }, input: TOKEN,
  });
  await expect.poll(() => tenon(home, "relay", "status").state).toBe("online");
}

/** daemon 日志里它连上其他电脑的先后途径，换途径时带 switch。 */
function peerRoutes(home: string) {
  const dir = join(home, "logs");
  return readdirSync(dir).filter((file) => file.startsWith("daily-")).sort()
    .flatMap((file) => readFileSync(join(dir, file), "utf8").trim().split("\n"))
    .map((line) => JSON.parse(line)).filter((row) => row.msg === "Peer connected")
    .map(({ relay, switched }) => (switched ? "switch:" : "connect:") + (relay ? "relay" : "direct"));
}

/** 目标机的任务先请求审批，再问一个口令。 */
async function approveTask(page: Page) {
  await page.getByRole("button", { name: /^本次允许/ }).click();
  await page.getByLabel("回答").fill("e2e");
  await page.getByRole("button", { name: "提交" }).click();
}

async function approve(page: Page) {
  await page.getByRole("button", { name: /^本次允许/ }).click();
  await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
}

test("relay · 只经中继配对、打开会话和续聊，能直连时切过去，关掉直连后回到 relay", async () => {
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
      await enableRelay(remote, relayPort);
      const { link } = tenon(remote, "pair");
      expect([...new URL(link).searchParams.keys()]).not.toContain("addr");

      const page = await start();
      await observe(page, "tenon-local");
      await openAddComputer(page);
      await page.getByLabel("配对链接", { exact: true }).fill(link);
      await page.getByRole("button", { name: "配对并连接" }).click();
      const computer = page.getByRole("navigation").getByRole("group", { name: computerName, exact: true }).last();
      const via = (text: string) => expect(computer.getByText(text, { exact: true })).toBeVisible({ timeout: 40_000 });
      await expect(computer).toContainText("tenon-remote");
      await via("完整中继");
      const saved = () => JSON.parse(readFileSync(join(home, "profile", "paired-hosts.json"), "utf8")).hosts[0];
      expect(saved()).toMatchObject({ addresses: [], relay: { url: `ws://127.0.0.1:${relayPort}` } });
      await expect.poll(() => tenon(home, "peer", "list").peers).toMatchObject([{ state: "online", outboundEnabled: true }]);

      await page.getByRole("button", { name: `${computerName} 的更多操作` }).last().click();
      await page.getByRole("menuitem", { name: "在这台电脑上新建对话" }).click();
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
      await via("完整中继");
      await expect.poll(saved).toMatchObject({ addresses: [] });
      await send(page, "回到 relay 后继续");
      await expect(page.getByText("等待你审批")).toBeVisible();
      await approve(page);
      await expect(reply).toHaveCount(3);
      const seqs = await page.evaluate(() => window.received.map((event) => event.seq));
      const cursor = await page.evaluate(() => window.snapshotCursor);
      expect(seqs).toEqual(seqs.map((_, index) => cursor + index + 1));
      await shot(page, "relay-back");

      // 连不上时说明原因，恢复后自动连上。
      await stop(relay, "SIGKILL");
      const banner = page.getByRole("status").filter({ hasText: "正在重连" });
      await expect(banner).toContainText("连不上中继");
      await shot(page, "relay-unreachable");
      relay = await startRelay(relayPort);
      await via("完整中继");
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

test("relay · 只经中继配对后交办，交办途中切到直连不重跑也不误报，对方改了途径后跟着更新", async () => {
  test.setTimeout(180_000);
  test.skip(!existsSync(relayMain), "需要并排检出并构建 relay");
  const network = Object.values(networkInterfaces()).some((items) => items?.some((item) => !item.internal && item.family === "IPv4"));
  test.skip(!network, "需要测试机有网卡地址才能直连");
  await withDesktop("relay-peers", async (start, home) => {
    const homeB = join(home, "b");
    const repo = join(home, "work");
    const clone = join(homeB, "work");
    mkdirSync(repo);
    mkdirSync(homeB);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    git(home, "clone", "-q", "--no-local", repo, clone);
    tenon(home, "project", "add", repo);
    const project: Project = tenon(homeB, "project", "add", clone);
    const relayPort = await freePort();
    const relay = await startRelay(relayPort);
    const b = await peerDaemon(homeB, "b-host", "worker");
    const a = await peerDaemon(home, "a-host", "lead");
    const route = { url: `ws://127.0.0.1:${relayPort}` };
    // 桌面端和本机 daemon 各自保存对方的途径。
    const saved = () => [
      JSON.parse(readFileSync(join(home, "profile", "paired-hosts.json"), "utf8")).hosts[0],
      JSON.parse(readFileSync(join(home, "peer-targets.json"), "utf8"))[0],
    ];
    const online = () => expect.poll(() => tenon(home, "peer", "list").peers, { timeout: 40_000 })
      .toMatchObject([{ state: "online", outboundEnabled: true }]);
    try {
      await enableRelay(homeB, relayPort);
      const { peerId }: PeerIdentity = tenon(homeB, "peer", "identity");
      const { runtimes }: ListRuntimesResult = tenon(homeB, "runtime", "list");
      const page = await start();
      const nav = page.getByRole("navigation");
      await expect(nav.getByText("work")).toBeVisible();
      await openAddComputer(page);
      await page.getByLabel("配对链接", { exact: true }).fill(tenon(homeB, "pair").link);
      await page.getByRole("button", { name: "配对并连接" }).click();
      const via = (text: string) => expect(nav.getByRole("group", { name: "b-host" }).getByText(text, { exact: true })).toBeVisible({ timeout: 40_000 });
      await via("完整中继");
      await online();
      expect(saved()).toMatchObject([{ addresses: [], relay: route }, { addresses: [], relay: route }]);
      expect(peerRoutes(home)).toEqual(["connect:relay"]);

      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "电脑与连接" }).click();
      await page.getByRole("region", { name: "已连接的电脑" }).getByRole("listitem", { name: "b-host" }).getByRole("button").click();
      const detail = page.getByRole("region", { name: "本机连接它（我 → 它）" });
      await expect(detail.getByRole("checkbox", { name: "向此电脑委派任务" })).toBeChecked();
      await expect(detail.getByRole("alert")).toHaveCount(0);
      await expect(detail).not.toContainText(/离线|升级本机后台服务/);
      await shot(page, "relay-peers-settings");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");

      await send(page, "请 B 机核对命令");
      await expect(page.getByText("完成：请 B 机核对命令", { exact: true })).toBeVisible();
      const { sessions }: ListSessionsResult = tenon(home, "session", "list");
      const parent = sessions.find((session) => session.title === "请 B 机核对命令")!;
      const delegate = (id: string, task: string) => tenon(home, "delegate", "--from", parent.id, "--id", id, "--peer", peerId,
        "--runtime", runtimes[0]!.id, "--project", project.id, "--task", task);
      const enter = page.getByRole("button", { name: "委派给 Worker · b-host" });
      const cards = page.locator("[data-reveal]", { has: enter });
      const tasksB = () => (tenon(homeB, "session", "list") as ListSessionsResult).sessions.map((session) => session.title).sort();
      delegate("only-relay", "核对测试命令");
      await expect(cards).toContainText("完成：核对测试命令");
      expect(peerRoutes(home)).toEqual(["connect:relay"]);
      await shot(page, "relay-peers-receipt");

      // 对方在等审批时换到直连。
      delegate("switching", "需要审批：核对构建命令");
      const card = cards.last();
      await expect(card).toContainText("待审批 1");
      await page.evaluate(() => {
        const seen: string[] = [];
        Object.assign(window, { seen });
        new MutationObserver(() => {
          const found = /状态未知|还不知道结果|那台电脑离线/.exec(document.body.innerText);
          if (found) seen.push(found[0]);
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      });
      tenon(homeB, "lan", "enable", "--port", String(await freePort()));
      await expect.poll(() => peerRoutes(home), { timeout: 40_000 }).toEqual(["connect:relay", "switch:direct"]);
      await via("直连");
      await expect(card).toContainText("待审批 1");
      await enter.last().click();
      await approveTask(page);
      const done = page.getByText("完成：需要审批：核对构建命令（已收到口令）", { exact: true });
      await expect(done).toHaveCount(1);
      await page.getByRole("button", { name: "来自 a-host 上“请 B 机核对命令”的委派" }).click();
      await expect(card).toContainText("完成：需要审批：核对构建命令（已收到口令）");
      expect(tasksB()).toEqual(["核对测试命令", "需要审批：核对构建命令"].sort());
      expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
      await shot(page, "relay-peers-switched");

      // 对方关掉 relay，两处保存的都删除，直连照常交办。
      tenon(homeB, "relay", "disable");
      await expect.poll(() => saved().map((host) => host.relay)).toEqual([undefined, undefined]);
      delegate("only-direct", "核对检查命令");
      await expect(cards.last()).toContainText("完成：核对检查命令");

      // 重新开启 relay 再关掉局域网，对方只剩 relay。
      await enableRelay(homeB, relayPort);
      await expect.poll(saved).toMatchObject([{ relay: route }, { relay: route }]);
      tenon(homeB, "lan", "disable");
      await via("完整中继");
      await expect.poll(saved, { timeout: 40_000 }).toMatchObject([{ addresses: [], relay: route }, { addresses: [], relay: route }]);
      await online();
      expect(peerRoutes(home)).toEqual(["connect:relay", "switch:direct", "connect:relay"]);
      delegate("relay-again", "核对发布命令");
      await expect(cards.last()).toContainText("完成：核对发布命令");
      expect(tasksB()).toHaveLength(4);
      await shot(page, "relay-peers-back");
    } finally {
      await stop(a, "SIGTERM");
      await stop(b, "SIGTERM");
      await stop(relay, "SIGTERM");
    }
  });
});

// 只在回环地址转发测试进程的 WebSocket。可以单独让信令不可达，模拟不能打洞的网络。
async function relayNetwork(port: number) {
  const paths: string[] = [];
  const server = createServer();
  const sockets = new Set<Socket>();
  const clients = new Set<Socket>();
  let signal = true;
  let holdSignal: (() => void) | undefined;
  server.on("upgrade", (req, socket, head) => {
    paths.push(req.url!);
    socket.on("error", () => socket.destroy());
    if (!signal && req.url === "/signal") {
      socket.end("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = connect(port, "127.0.0.1");
    sockets.add(upstream);
    if (req.url === "/client") clients.add(upstream);
    upstream.on("close", () => clients.delete(upstream));
    upstream.on("error", () => socket.destroy());
    upstream.on("close", () => { sockets.delete(upstream); socket.destroy(); });
    socket.on("close", () => upstream.destroy());
    let raw = "GET " + req.url + " HTTP/1.1\r\n";
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += req.rawHeaders[i] + ": " + req.rawHeaders[i + 1] + "\r\n";
    upstream.write(raw + "\r\n");
    if (head.length) upstream.write(head);
    if (req.url === "/signal" && holdSignal) {
      socket.once("data", holdSignal);
      holdSignal = undefined;
    } else socket.pipe(upstream);
    upstream.pipe(socket);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port, paths,
    blockSignal() { signal = false; },
    holdSignal() { return new Promise<void>(resolve => { holdSignal = resolve; }); },
    dropClients() { for (const ws of clients) ws.destroy(); },
    close() { for (const ws of sockets) ws.destroy(); server.close(); },
  };
}

for (const blocked of [false, true]) {
  test("新中继 · " + (blocked ? "信令不通只走基础中继，配对后文字收发和审批可用" : "无已知地址时先用信令配对，重连同时拨中继，打通后用直连，协商中可更新退出"), async () => {
    test.skip(!existsSync(relayMain), "需要并排构建中继");
    await withDesktop("relay-service", async (start, home, electron) => {
      const remote = join(home, "host");
      const project = join(remote, "tenon-remote");
      const local = join(home, "tenon-local");
      mkdirSync(project, { recursive: true });
      mkdirSync(local);
      tenon(remote, "project", "add", project);
      tenon(home, "project", "add", local);
      const port = await freePort();
      const relay = await startRelay(port, await freePort());
      const network = await relayNetwork(port);
      if (blocked) network.blockSignal();
      const daemon = await startDaemon(remote);
      try {
        tenon(remote, "relay", "enable", "--url", "ws://127.0.0.1:" + network.port);
        await expect.poll(() => tenon(remote, "relay", "status").tier).toBe("ordinary");
        const { link } = tenon(remote, "pair");
        expect(new URL(link).searchParams.has("addr")).toBe(false);
        const page = await start();
        await observe(page, "tenon-local");
        await openAddComputer(page);
        await page.getByLabel("配对链接", { exact: true }).fill(link);
        await page.getByRole("button", { name: "配对并连接" }).click();
        const computer = page.getByRole("navigation").getByRole("group", { name: computerName, exact: true }).last();
        await expect(computer).toContainText("tenon-remote", { timeout: 35_000 });
        await expect(computer.getByText(blocked ? "基础中继" : "直连", { exact: true })).toBeVisible({ timeout: 35_000 });
        // 邀请先走信令。保存配对后，即使能打洞，桌面端也会同时拨中继。
        await expect.poll(() => network.paths).toContain("/client");
        expect(network.paths.find(path => path === "/signal" || path === "/client")).toBe("/signal");
        await expect.poll(() => tenon(home, "peer", "list").peers).toMatchObject([{ state: "online" }]);
        await page.getByRole("button", { name: computerName + " 的更多操作" }).last().click();
        await page.getByRole("menuitem", { name: "在这台电脑上新建对话" }).click();
        await send(page, "读一下项目说明");
        await expect(page.getByText("等待你审批")).toBeVisible();
        if (blocked) {
          const calls = () => network.paths.filter(path => path === "/client").length;
          const before = calls();
          network.dropClients();
          await expect.poll(calls).toBeGreaterThan(before);
          await expect(computer.getByText("基础中继", { exact: true })).toBeVisible();
          await expect(page.getByRole("button", { name: /^本次允许/ })).toBeEnabled();
        }
        await approve(page);
        await expect(page.getByText(/即可启动开发服务器/)).toHaveCount(1);
        await shot(page, blocked ? "relay-service-ordinary" : "relay-service-direct");
        expect(network.paths.filter(path => path === "/signal").length).toBeGreaterThanOrEqual(2);
        if (blocked) {
          await expect(page.getByRole("button", { name: "添加图片或文件" })).toHaveAccessibleDescription(/基础中继不支持附件/);
          await page.getByRole("main").getByRole("button", { name: "编辑前询问", exact: true }).click();
          await expect(page.getByRole("menuitemcheckbox", { name: /^自动批准/ })).toBeEnabled();
          await shot(page, "relay-service-approval");
          await page.keyboard.press("Escape");
        } else {
          // 保留现有直连，拦住另一次拨号的第一帧，让更新退出时还有正在协商的 DataChannel。
          const pending = network.holdSignal();
          await page.evaluate(link => { void window.tenon!.pairHost(link); }, tenon(remote, "pair").link);
          await pending;
          // 更新直接 app.exit()，以旧进程真的退出为准。
          const child = electron().process();
          const exited = once(child, "exit", { signal: AbortSignal.timeout(15_000) });
          try {
            await electron().evaluate(({ app }) => { setImmediate(() => app.exit()); });
            expect(await exited).toEqual([0, null]);
          } finally {
            await stop(child, "SIGKILL");
          }
        }
      } finally {
        await stop(daemon, "SIGTERM");
        network.close();
        await stop(relay, "SIGTERM");
      }
    });
  });
}

test("新中继 · A 和 B 绑定同一实例，A 可以同时使用本机、基础中继的 B 和另一实例完整中继的 C", async () => {
  test.skip(!existsSync(relayMain), "需要并排构建中继");
  await withDesktop("relay-multiple", async (start, home) => {
    const servers: Awaited<ReturnType<typeof startRelay>>[] = [];
    const networks: Awaited<ReturnType<typeof relayNetwork>>[] = [];
    const daemons = [];
    const b = join(home, "b"), c = join(home, "c");
    try {
      for (const [dir, name] of [[home, "A"], [b, "B"], [c, "C"]] as const) {
        const project = join(dir, "project-" + name);
        mkdirSync(project, { recursive: true });
        tenon(dir, "project", "add", project);
        daemons.push(await peerDaemon(dir, name, dir === home ? "lead" : "worker"));
      }
      async function instance() {
        const port = await freePort(), admin = await freePort();
        servers.push(await startRelay(port, admin));
        const network = await relayNetwork(port);
        networks.push(network);
        network.blockSignal();
        return { url: "ws://127.0.0.1:" + network.port, admin: "http://127.0.0.1:" + admin + "/api/keys" };
      }
      const shared = await instance(), own = await instance();
      const headers = { authorization: "Bearer " + TOKEN, "content-type": "application/json" };
      const key = await (await fetch(own.admin, { method: "POST", headers, body: JSON.stringify({ name: "C" }) })).json();
      for (const dir of [home, b]) tenon(dir, "relay", "enable", "--url", shared.url);
      execFileSync(process.execPath, [entry, "relay", "enable", "--url", own.url, "--stdin"], {
        env: { ...process.env, TENON_HOME: c }, input: key.token,
      });
      await expect.poll(() => [home, b, c].map(dir => tenon(dir, "relay", "status").tier)).toEqual(["ordinary", "ordinary", "full"]);
      const page = await start();
      const nav = page.getByRole("navigation");
      await expect(nav.getByText("project-A")).toBeVisible();
      await send(page, "本机消息");
      await expect(page.getByText("完成：本机消息", { exact: true })).toBeVisible();
      for (const [dir, name, tier] of [[b, "B", "基础中继"], [c, "C", "完整中继"]] as const) {
        const invite = tenon(dir, "pair").link;
        expect(invite.includes(key.token)).toBe(false);
        await openAddComputer(page);
        await page.getByLabel("配对链接", { exact: true }).fill(invite);
        await page.getByRole("button", { name: "配对并连接" }).click();
        const group = nav.getByRole("group", { name, exact: true });
        await expect(group).toContainText("project-" + name);
        await expect(group.getByText(tier, { exact: true })).toBeVisible();
        await page.getByRole("button", { name: name + " 的更多操作", exact: true }).click();
        await page.getByRole("menuitem", { name: "在这台电脑上新建对话" }).click();
        await send(page, "发给 " + name);
        await expect(page.getByText("完成：发给 " + name, { exact: true })).toBeVisible();
      }
      const online = () => expect.poll(() => tenon(home, "peer", "list").peers).toMatchObject([{ state: "online" }, { state: "online" }]);
      await online();
      const saved = () => [
        JSON.parse(readFileSync(join(home, "profile", "paired-hosts.json"), "utf8")).hosts,
        JSON.parse(readFileSync(join(home, "peer-targets.json"), "utf8")),
      ];
      for (const hosts of saved()) {
        expect(JSON.stringify(hosts).includes(key.token)).toBe(false);
        expect(hosts).toEqual(expect.arrayContaining([
          expect.objectContaining({ name: "B", relay: expect.objectContaining({ url: shared.url }) }),
          expect.objectContaining({ name: "C", relay: expect.objectContaining({ url: own.url }) }),
        ]));
      }
      await expect(nav.getByText("基础中继", { exact: true })).toBeVisible();
      await expect(nav.getByText("完整中继", { exact: true })).toBeVisible();
      await shot(page, "relay-multiple");
      // 关闭 A 自己的入站中继，再重载桌面，B、C 的路由和密钥仍各自独立。
      tenon(home, "relay", "disable");
      await page.reload();
      await expect(nav.getByText("project-A")).toBeVisible();
      await expect(nav.getByRole("group", { name: "B", exact: true })).toContainText("基础中继");
      await expect(nav.getByRole("group", { name: "C", exact: true })).toContainText("完整中继");
      await online();
      for (const [dir, text] of [[home, "本机消息"], [b, "发给 B"], [c, "发给 C"]] as const) {
        const { sessions }: ListSessionsResult = tenon(dir, "session", "list");
        expect(sessions.map(s => s.title)).toEqual([text]);
      }
      const view = await (await fetch(own.admin, { headers })).json();
      expect(view.keys).toMatchObject([{ computers: 1, online: 1 }]);
      expect(view.keys[0].used).toBeGreaterThan(0);
      expect(view.ordinary.used).toBe(0);
    } finally {
      for (const daemon of daemons) await stop(daemon, "SIGTERM");
      for (const network of networks) network.close();
      for (const server of servers) await stop(server, "SIGTERM");
    }
  });
});
