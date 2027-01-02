import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import type {} from "@tenonade/protocol/panel";
import { expect, test, type Frame, type Page } from "@playwright/test";
import { computerName, freePort, openAddComputer, peerDaemon, shot, startDaemon, stop, taskById, tenon, withDesktop } from "./desktop";

const fixture = resolve("../daemon/test/fixtures/plugins/panels");
const key = process.platform === "darwin" ? "Meta" : "Control";

function prepare(home: string, name = "sample") {
  const project = join(home, name);
  mkdirSync(project, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: project });
  tenon(home, "project", "add", project);
  return project;
}

function install(home: string, path = fixture) {
  tenon(home, "plugin", "install", path, "--yes");
  tenon(home, "plugin", "enable", "panels");
}

const calls = (home: string, method: string) => {
  const file = join(home, "plugin-data/panels/calls.ndjson");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((call) => call.method === method) : [];
};

const sidebar = (page: Page) => page.getByRole("complementary", { name: "右侧边栏" });
/** 当前显示的面板网页。 */
const web = (page: Page) => sidebar(page).getByRole("tabpanel").filter({ visible: true }).frameLocator("iframe");

async function frame(page: Page): Promise<Frame> {
  const element = await sidebar(page).getByRole("tabpanel").filter({ visible: true }).locator("iframe").elementHandle();
  return (await element!.contentFrame())!;
}

async function openFrom(page: Page, name: string) {
  await sidebar(page).getByRole("button", { name: "打开面板" }).click();
  await page.getByRole("menuitem", { name }).click();
}

async function say(page: Page, text: string) {
  const input = web(page).locator("#text");
  // 应用刚启动时，第一次鼠标点击偶尔到不了 iframe，先确认能点到。
  await expect(async () => {
    await input.click();
    await expect(input).toBeFocused({ timeout: 500 });
  }).toPass();
  await input.fill(text);
  await web(page).locator("#send").click();
}

test("关掉最后一个标签自动收起右侧边栏，窄窗口回到对话", async () => {
  await withDesktop("last-panel", async (start, home, electron) => {
    prepare(home);
    const daemon = await startDaemon(home);
    try {
      install(home);
      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      const side = sidebar(page);
      const resize = (size: number) => electron().evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 760), size);
      for (const width of [1280, 760]) {
        await resize(width);
        await page.keyboard.press(`${key}+Backslash`);
        await side.getByRole("button", { name: "列表" }).click();
        if (width === 1280) await side.getByRole("button", { name: "最大化" }).click();
        await expect(side.getByRole("button", { name: "返回对话" })).toBeVisible();
        await side.getByRole("button", { name: "关闭 列表" }).click();
        await expect(side).toBeHidden();
        await shot(page, "last-panel-" + width);
      }
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("右侧边栏 · 开合、多标签、按项目记忆、重启恢复、快捷键、停用与崩溃", async () => {
  test.setTimeout(120_000);
  await withDesktop("panels", async (start, home, electron) => {
    const project = prepare(home);
    const daemon = await startDaemon(home);
    try {
      let page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      const toggle = page.locator("header").getByRole("button", { name: "右侧边栏" });
      const side = sidebar(page);
      // 默认收起。没有面板时说明去哪里启用。
      await expect(side).toBeHidden();
      await page.keyboard.press(`${key}+Backslash`);
      await expect(side).toContainText("还没有可用的面板");
      await shot(page, "panels-none");
      await side.getByRole("button", { name: "去插件页" }).click();
      await expect(side).toBeHidden();
      install(home);
      const plugins = page.getByRole("region", { name: "插件" });
      await expect(plugins.getByRole("listitem", { name: "插件 面板样例" })).toContainText("使用时启动");
      await plugins.getByRole("button", { name: "返回" }).click();
      expect(existsSync(join(home, "plugin-data/panels/starts"))).toBe(false);

      // 新任务页按项目打开，要在任务里用的面板不列出。
      await expect(side.getByRole("listitem")).toHaveText(["列表", "表单", "网页"]);
      await side.getByRole("button", { name: "列表" }).click();
      const list = side.getByRole("list", { name: "列表" });
      await expect(list.getByRole("listitem")).toHaveCount(2);
      await expect(list).toContainText("正在处理");
      await list.getByRole("listitem").first().getByRole("button", { name: "移除" }).click();
      await expect(list.getByRole("listitem")).toHaveCount(1);
      await side.getByRole("button", { name: "添加" }).click();
      await side.getByRole("textbox", { name: "名称" }).fill("新的一项");
      await side.getByRole("form", { name: "动作 添加" }).getByRole("button", { name: "添加" }).click();
      await expect(list).toContainText("新的一项");

      // 列表项里的文件交给能打开它的面板。
      await list.getByRole("button", { name: "说明文件" }).click();
      await expect(web(page).locator("#log")).toHaveText("file README.md");
      await expect(web(page).locator("#cwd")).toHaveText(project);
      await openFrom(page, "网页");
      await expect(side.getByRole("tab")).toHaveText(["列表", "网页", "网页"]);
      await expect(web(page).locator("#cwd")).toHaveText(project);
      await say(page, "第二个");
      await expect(side.getByRole("tab", { name: "第二个" })).toHaveAttribute("aria-selected", "true");
      await expect(web(page).locator("#count")).toHaveText("1");
      await shot(page, "panels-web");

      // 切换标签和收起都不重新加载网页。
      await (await frame(page)).evaluate(() => { document.body.dataset.kept = "yes"; });
      await side.getByRole("tab", { name: "列表" }).click();
      await page.keyboard.press(`${key}+Backslash`);
      await expect(side).toBeHidden();
      await toggle.click();
      await side.getByRole("tab", { name: "第二个" }).click();
      await expect(web(page).locator("body")).toHaveAttribute("data-kept", "yes");

      // 焦点在网页里时，全局快捷键仍可用。
      await web(page).locator("#text").focus();
      await page.keyboard.press(`${key}+k`);
      const palette = page.getByRole("dialog", { name: "搜索对话、消息、项目和操作" });
      await expect(palette).toBeVisible();
      await page.keyboard.press(`${key}+k`);
      await expect(palette).toBeHidden();
      await web(page).locator("#text").click();
      await page.keyboard.press(`${key}+b`);
      await expect(page.getByRole("navigation")).toBeHidden();
      await web(page).locator("#text").click();
      await page.keyboard.press(`${key}+b`);
      await expect(page.getByRole("navigation")).toBeVisible();
      await web(page).locator("#text").click();
      await page.keyboard.press(`${key}+Backslash`);
      await expect(side).toBeHidden();
      await page.keyboard.press(`${key}+Backslash`);

      // 其他组合键归网页。
      for (const [text, combo] of [["设置", `${key}+Comma`], ["后退", `${key}+BracketLeft`], ["新对话", `${key}+n`]] as const) {
        await web(page).locator("#text").focus();
        await page.keyboard.press(combo);
        await page.waitForTimeout(150);
        await expect(web(page).locator("body"), text).toHaveAttribute("data-kept", "yes");
        await expect(side, text).toBeVisible();
      }

      // 语言和深浅即时生效，网页不重新加载。
      const root = web(page).locator("html");
      const panelBackground = () => side.evaluate((node) => getComputedStyle(node).backgroundColor);
      const light = await panelBackground();
      await expect(root).toHaveCSS("background-color", light);
      await page.evaluate(() => window.tenon!.setTheme({ appearance: "dark" }));
      await expect.poll(panelBackground).not.toBe(light);
      const dark = await panelBackground();
      await expect(root).toHaveCSS("background-color", dark);
      await expect(root).toHaveAttribute("data-appearance", "dark");
      await shot(page, "panels-web-dark");
      await page.evaluate(() => window.tenon!.setTheme({ appearance: "light" }));
      await expect(root).toHaveCSS("background-color", light);
      await expect(web(page).locator("body")).toHaveAttribute("data-kept", "yes");

      // 拖宽、最大化，窄窗口改为盖在主区上，主区宽度不变。
      const width = async () => (await side.boundingBox())!.width;
      const before = await width();
      const handle = side.getByRole("separator", { name: "调整右侧边栏宽度" });
      const box = (await handle.boundingBox())!;
      await page.mouse.move(box.x + 4, box.y + 300);
      await page.mouse.down();
      await page.mouse.move(box.x + 84, box.y + 300, { steps: 5 });
      await page.mouse.up();
      expect(await width()).toBeLessThan(before - 60);
      const saved = await width();
      await side.getByRole("button", { name: "最大化" }).click();
      expect(await width()).toBeGreaterThan(800);
      await expect(root).toHaveCSS("background-color", light);
      await expect(web(page).locator("body")).toHaveAttribute("data-kept", "yes");
      await side.getByRole("button", { name: "还原" }).click();
      expect(await width()).toBe(saved);
      const resize = (size: number) => electron().evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 760), size);
      await resize(780);
      await expect.poll(async () => (await page.getByRole("main").boundingBox())!.width).toBeGreaterThan(400);
      await expect(side).toHaveCSS("position", "absolute");
      await shot(page, "panels-narrow");
      await resize(1280);
      await expect(side).toHaveCSS("position", "relative");

      // 重启后标签、宽度和面板自己存的内容都在，没点开的标签不加载。
      page = await start();
      let again = sidebar(page);
      await expect(again.getByRole("tab")).toHaveText(["列表", "网页", "第二个"]);
      await expect(web(page).locator("#log")).toHaveText("第二个");
      await expect(again.locator("iframe")).toHaveCount(1);
      expect((await again.boundingBox())!.width).toBe(saved);

      // 有没完成的工作时先确认再关闭，插件收到 closed。
      await say(page, "busy");
      await expect(again.getByRole("tab", { name: "busy" })).toBeVisible();
      await again.getByRole("button", { name: "关闭 busy" }).click();
      const confirm = page.getByRole("dialog", { name: "关闭“busy”？" });
      await confirm.getByRole("button", { name: "取消" }).click();
      await expect(again.getByRole("tab")).toHaveCount(3);
      // 重启后还没点开也照样确认，关闭时插件收到 closed。
      await again.getByRole("tab", { name: "列表" }).click();
      page = await start();
      again = sidebar(page);
      await expect(again.getByRole("list", { name: "列表" })).toBeVisible();
      await expect(again.locator("iframe")).toHaveCount(0);
      await again.getByRole("button", { name: "关闭 busy" }).click({ force: true });
      await page.getByRole("dialog", { name: "关闭“busy”？" }).getByRole("button", { name: "关闭", exact: true }).last().click();
      await expect(again.getByRole("tab")).toHaveCount(2);
      await expect.poll(() => calls(home, "panel.close").at(-1)?.params.reason).toBe("closed");

      // 插件还没答应打开就关闭：随后收到 closed，不是 detached。
      const pid = Number(readFileSync(join(home, "plugin-data/panels/starts"), "utf8").trim().split("\n").at(-1));
      const closes = calls(home, "panel.close").length;
      const opens = calls(home, "panel.open").length;
      process.kill(pid, "SIGSTOP");
      try {
        await openFrom(page, "网页");
        await expect(web(page).locator("#send")).toHaveText("发送");
        await page.waitForTimeout(300);
        await again.getByRole("button", { name: /^关闭 / }).last().click();
        await expect(again.getByRole("tab")).toHaveCount(2);
      } finally {
        process.kill(pid, "SIGCONT");
      }
      await expect.poll(() => calls(home, "panel.close").length).toBe(closes + 1);
      const { streamId } = calls(home, "panel.open")[opens]!.params;
      expect(calls(home, "panel.close").at(-1)!.params).toEqual({ streamId, reason: "closed" });

      // 崩溃后说明原因，点一下重新打开；停用后引导去插件页，启用后自己恢复。
      await again.getByRole("tab", { name: "网页" }).click();
      await say(page, "crash");
      await expect(again.getByRole("status").filter({ hasText: "面板已停止" })).toBeVisible();
      await shot(page, "panels-ended");
      await again.getByRole("button", { name: "重新打开" }).click();
      await expect(web(page).locator("#cwd")).toHaveText(project);
      tenon(home, "plugin", "disable", "panels");
      await expect(again).toContainText("“面板样例”已停用");
      tenon(home, "plugin", "enable", "panels");
      await expect(web(page).locator("#cwd")).toHaveText(project);
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("web 面板 · 沙箱不能联网、读桌面端或打开网址，大量输出按处理速度接收", async () => {
  test.setTimeout(90_000);
  await withDesktop("panels-sandbox", async (start, home, electron) => {
    prepare(home);
    // 夹具里加一个能直接碰到网络的目标，记下所有到达本机的连接。
    let reached = 0;
    const tcp = createServer((socket) => { reached++; socket.destroy(); }).listen(0, "127.0.0.1");
    await once(tcp, "listening");
    const udp = createSocket("udp4", () => { reached++; });
    udp.bind(0, "127.0.0.1");
    await once(udp, "listening");
    const ports = { tcp: (tcp.address() as AddressInfo).port, udp: udp.address().port };
    const daemon = await startDaemon(home);
    // 去掉夹具登记的打开方式，网址才会交给系统浏览器。
    const plugin = join(home, "no-openers");
    cpSync(fixture, plugin, { recursive: true });
    const file = join(plugin, "tenon-plugin.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    delete manifest.contributes.openers;
    writeFileSync(file, JSON.stringify(manifest));
    install(home, plugin);
    try {
      const page = await start();
      await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
      await page.keyboard.press(`${key}+Backslash`);
      await sidebar(page).getByRole("button", { name: "网页" }).click();
      await expect(web(page).locator("#cwd")).toHaveText(/sample/);
      const inner = await frame(page);
      const result = await inner.evaluate(async (port) => {
        const failed = async (run: () => unknown) => {
          const slow = new Promise((_, fail) => setTimeout(fail, 5000, "timeout"));
          try { await Promise.race([run(), slow]); return false; } catch (error) { return error === "timeout" ? "没有结果" : true; }
        };
        const url = `http://127.0.0.1:${port.tcp}/`;
        const event = (target: EventTarget, ok: string, bad: string) => new Promise((done, fail) => {
          target.addEventListener(ok, done);
          target.addEventListener(bad, fail);
        });
        const script = document.createElement("script");
        script.textContent = "window.inline = true";
        document.head.append(script);
        const pc = new RTCPeerConnection({ iceServers: [
          { urls: `stun:127.0.0.1:${port.udp}` },
          { urls: [`turn:127.0.0.1:${port.udp}?transport=udp`, `turn:127.0.0.1:${port.tcp}?transport=tcp`], username: "a", credential: "b" },
        ] });
        pc.createDataChannel("x");
        await pc.setLocalDescription();
        const prefetch = document.createElement("link");
        prefetch.rel = "preconnect";
        prefetch.href = url;
        document.head.append(prefetch);
        const blocked = {
          fetch: await failed(() => fetch(url, { mode: "no-cors" })),
          image: await failed(() => {
            const image = new Image();
            image.src = url;
            return event(image, "load", "error");
          }),
          socket: await failed(() => event(new WebSocket(`ws://127.0.0.1:${port.tcp}`), "open", "error")),
          storage: await failed(() => localStorage.length),
          parent: await failed(() => window.parent.document.title),
          top: await failed(() => { window.top!.location.href = url; }),
          inline: !("inline" in window),
          eval: await failed(() => new Function("return 1")()),
          bridge: !("tenon" in window),
          popup: !window.open(url),
          own: !(await failed(() => fetch("./words.js"))),
          outside: !(await fetch("/main.mjs")).ok,
        };
        await new Promise((done) => setTimeout(done, 3000));
        pc.close();
        return blocked;
      }, ports);
      for (const [name, blocked] of Object.entries(result)) expect(blocked, name).toBe(true);
      expect(reached).toBe(0);
      // 网页自己跳走也到不了外面。
      await inner.evaluate((port) => { window.location.href = `http://127.0.0.1:${port}/?leak`; }, ports.tcp).catch(() => {});
      await page.waitForTimeout(500);
      expect(reached).toBe(0);
      await sidebar(page).getByRole("button", { name: /^关闭 / }).click();
      await expect(sidebar(page)).toBeHidden();
      await page.keyboard.press(`${key}+Backslash`);
      await sidebar(page).getByRole("button", { name: "网页" }).click();
      await expect(web(page).locator("#cwd")).toHaveText(/sample/);

      // 只有用户点击才能打开网址。
      await electron().evaluate(({ shell }) => {
        const opened: string[] = [];
        Object.assign(globalThis, { opened });
        shell.openExternal = async (url: string) => { opened.push(url); };
      });
      const opened = () => electron().evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
      await page.waitForTimeout(6000);
      await (await frame(page)).evaluate(() => window.tenonPanel.open({ type: "url", url: "https://example.com/silent" }));
      await page.waitForTimeout(300);
      expect(await opened()).toEqual([]);
      // 点的是桌面端别的地方，不算在面板里点过。
      await page.getByRole("main").getByRole("textbox").first().click();
      await (await frame(page)).evaluate(() => window.tenonPanel.open({ type: "url", url: "https://example.com/elsewhere" }));
      await page.waitForTimeout(300);
      expect(await opened()).toEqual([]);
      // 确认上面确实处在用户点击的有效期内。
      expect(await page.evaluate(() => navigator.userActivation.isActive)).toBe(true);
      await say(page, "https://example.com/inside");
      await expect.poll(opened).toEqual(["https://example.com/inside"]);

      // 每条要 20 毫秒处理：插件发出的数量最多比处理完的多一个窗口。
      const sent = () => existsSync(join(home, "plugin-data/panels/sent")) ? readFileSync(join(home, "plugin-data/panels/sent"), "utf8").trim().split("\n").length : 0;
      const slow = await frame(page);
      await slow.evaluate(() => { Object.assign(window, { pause: 20 }); });
      await say(page, "flood:300:20000");
      await expect(web(page).locator("#count")).not.toHaveText("0");
      const done = await slow.evaluate(() => Number(document.getElementById("count")!.textContent));
      expect(sent()).toBeLessThan(done + 60);
      // 期间界面照常响应。
      await page.keyboard.press(`${key}+Backslash`);
      await expect(sidebar(page)).toBeHidden();
      await page.keyboard.press(`${key}+Backslash`);
      await slow.evaluate(() => { Object.assign(window, { pause: 0 }); });
      await expect(web(page).locator("#count")).toHaveText("300");
    } finally {
      await stop(daemon, "SIGTERM");
      tcp.close();
      udp.close();
    }
  });
});

test("远端面板 · 从已配对的电脑读取网页，断线后自动恢复，插件只在那台电脑运行", async () => {
  test.setTimeout(90_000);
  await withDesktop("panels-remote", async (start, home) => {
    prepare(home, "local");
    const remote = join(home, "host");
    const project = prepare(remote, "remote");
    const port = await freePort();
    tenon(remote, "lan", "enable", "--port", String(port));
    let daemon = await startDaemon(remote);
    install(remote);
    try {
      const page = await start();
      const nav = page.getByRole("navigation");
      await expect(nav.getByText("local")).toBeVisible();
      const url = new URL(tenon(remote, "pair", "--configured").link);
      url.searchParams.delete("addr");
      url.searchParams.set("addr", `127.0.0.1:${port}`);
      await openAddComputer(page);
      await page.getByLabel("配对链接", { exact: true }).fill(url.toString());
      await page.getByRole("button", { name: "配对并连接" }).click();
      await expect(nav.getByRole("group", { name: computerName })).toContainText("remote");
      await page.getByRole("button", { name: `${computerName} 的更多操作` }).click();
      await page.getByRole("menuitem", { name: "在这台电脑上新建对话" }).click();
      await page.keyboard.press(`${key}+Backslash`);
      const side = sidebar(page);
      if (!await side.getByRole("button", { name: "网页" }).isVisible()) {
        await nav.getByRole("group", { name: computerName }).getByRole("button", { name: /remote.*新/ }).click();
      }
      await side.getByRole("button", { name: "网页" }).click();
      await expect(web(page).locator("#cwd")).toHaveText(project);
      await say(page, "远端");
      await expect(web(page).locator("#log")).toHaveText("远端");
      await openFrom(page, "列表");
      await expect(side.getByRole("list", { name: "列表" })).toContainText("第一项");
      await side.getByRole("tab", { name: "远端" }).click();
      await shot(page, "panels-remote");

      await stop(daemon, "SIGTERM");
      await expect(side.getByRole("status").filter({ hasText: "正在重新连接" })).toBeVisible();
      daemon = await startDaemon(remote);
      await expect(web(page).locator("#cwd")).toHaveText(project, { timeout: 30_000 });
      await expect(web(page).locator("#log")).toHaveText("远端");
      expect(existsSync(join(home, "plugin-data/panels"))).toBe(false);

      // 断线时关闭，重新连上后插件仍会收到 closed。
      await stop(daemon, "SIGTERM");
      await expect(side.getByRole("status").filter({ hasText: "正在重新连接" })).toBeVisible();
      await side.getByRole("button", { name: "关闭 远端" }).click();
      expect(calls(remote, "panel.close").filter(({ params }) => params.reason === "closed")).toEqual([]);
      daemon = await startDaemon(remote);
      await expect.poll(() => calls(remote, "panel.close").at(-1)?.params.reason, { timeout: 30_000 }).toBe("closed");
      expect(calls(remote, "panel.open").at(-1)!.params.state).toEqual({ log: "远端\n" });
    } finally {
      await stop(daemon, "SIGTERM");
    }
  });
});

test("工作台弹窗暂停缩略图，画布用静态预览，关窗后按层恢复，点开才交互", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await page.getByRole("button", { name: "插件", exact: true }).click();
    await page.getByRole("listitem", { name: "插件 工作台" }).getByRole("checkbox").check();
    await page.getByRole("button", { name: "工作台", exact: true }).click();
    const images = 'img[src^="blob:"]';
    const cards = page.locator("article").locator(images);
    await expect(cards).toHaveCount(3);
    await expect(page.locator("article iframe")).toHaveCount(0);
    await page.getByRole("button", { name: "连接状态的四种样子", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const canvas = dialog.locator(images);
    await expect(canvas).toHaveCount(4);
    await expect(dialog.locator("iframe")).toHaveCount(0);
    await expect.poll(() => electron().evaluate(({ webContents }) =>
      webContents.getAllWebContents().some(contents => contents.isOffscreen()))).toBe(false);
    await expect(cards).toHaveCount(0);

    // macOS 开启通知时，关窗保留渲染进程。真实的显隐事件未必成对到达。
    if (process.platform === "darwin") {
      await page.evaluate(() => window.tenon!.setBadge(0));
      await electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
      await expect(canvas).toHaveCount(0);
      await electron().evaluate(({ app }) => app.emit("activate"));
      await expect(canvas).toHaveCount(4);
      await expect(cards).toHaveCount(0);
    }
    await expect.poll(() => canvas.evaluateAll(nodes => nodes.every(node => (node as HTMLImageElement).naturalWidth > 0))).toBe(true);
    await dialog.getByRole("button", { name: "直连 · 连接质量", exact: true }).click();
    await expect(page.frameLocator('iframe[title="直连 · 连接质量"]').locator("h1")).toHaveText("连接稳定");
    await expect(canvas).toHaveCount(0);
    await dialog.getByRole("button", { name: "返回画布", exact: true }).click();
    await expect(canvas).toHaveCount(4);
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(cards).toHaveCount(3);
  });
});

test("tenon-artifact · 回复和面板打开离线 HTML，允许内联脚本和相对资源，隔离宿主与网络", async () => {
  await withDesktop("artifact-sandbox", async (start, home) => {
    const project = prepare(home);
    const dir = join(project, "web");
    mkdirSync(dir);
    writeFileSync(join(dir, "index.html"), `<!doctype html><body>
      <script>document.body.textContent = "inline";</script>
      <script src="./app.js"></script>`);
    const script = join(dir, "app.js");
    writeFileSync(script, 'document.body.append(" relative");');
    const daemon = await peerDaemon(home, "artifact", "lead", "--builtins");
    let reached = 0;
    const tcp = createServer(socket => { reached++; socket.destroy(); });
    const udp = createSocket("udp4", () => { reached++; });
    try {
      tcp.listen(0, "127.0.0.1");
      udp.bind(0, "127.0.0.1");
      await Promise.all([once(tcp, "listening"), once(udp, "listening")]);
      const ports = { tcp: (tcp.address() as AddressInfo).port, udp: udp.address().port };
      const { id } = tenon(home, "session", "create", "--project", project, "--runtime", tenon(home, "runtimes").runtimes[0].id);
      tenon(home, "send", id, "[示例](web/index.html) [第三行](web/index.html:3)");
      const page = await start();
      await taskById(page, id).click();
      const reply = page.locator(".tn-feed .prose-tn");
      await reply.getByRole("link", { name: "示例" }).click();
      const side = sidebar(page);
      const body = web(page).locator("body");
      await expect(body).toContainText("inline relative");
      const iframe = side.getByRole("tabpanel").locator("iframe");
      await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
      await expect(iframe).toHaveAttribute("referrerpolicy", "no-referrer");
      expect(await iframe.getAttribute("allow")).toBeNull();
      const inner = await frame(page);
      const original = inner.url();
      expect(original).toMatch(/^tenon-artifact:\/\/local\/[^/]+\/web\/index\.html$/);
      // 离屏缩略图也只能取产物 URL，且网页保持无来源、无宿主接口、禁止联网。
      writeFileSync(join(dir, "preview.html"), `<!doctype html><body><script>
        if (origin === "null" && !("tenon" in window) && !("tenonPanel" in window)) document.body.style.background = "lime";
        fetch("http://127.0.0.1:${ports.tcp}/").catch(() => {});
        const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${ports.udp}" }] });
        pc.createDataChannel("test");
        void pc.setLocalDescription();
      </script>`);
      const preview = await page.evaluate(async src => {
        const png = await window.tenon!.capturePreview(src, 320, 180);
        if (!png) return null;
        const image = await createImageBitmap(new Blob([png], { type: "image/png" }));
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        return [...ctx.getImageData(10, 10, 1, 1).data];
      }, new URL("preview.html", original).href);
      expect(preview).toEqual([0, 255, 0, 255]);
      expect(await page.evaluate(() => window.tenon!.capturePreview("file:///index.html", 320, 180))).toBeNull();
      const result = await inner.evaluate(async port => {
        const failed = async (run: () => unknown) => {
          try { await run(); return false; } catch { return true; }
        };
        const url = `http://127.0.0.1:${port.tcp}/`;
        const pc = new RTCPeerConnection({ iceServers: [
          { urls: `stun:127.0.0.1:${port.udp}` },
          { urls: [`turn:127.0.0.1:${port.udp}?transport=udp`, `turn:127.0.0.1:${port.tcp}?transport=tcp`], username: "a", credential: "b" },
        ] });
        pc.createDataChannel("x");
        await pc.setLocalDescription();
        const preconnect = document.createElement("link");
        preconnect.rel = "preconnect";
        preconnect.href = url;
        document.head.append(preconnect);
        const blocked = new Set<string>();
        document.addEventListener("securitypolicyviolation", event => blocked.add(event.blockedURI));
        const response = await fetch("./app.js");
        const checks = {
          relative: response.ok && (await response.text()).includes("relative"),
          cache: response.headers.get("Cache-Control") === "no-store",
          outside: !(await fetch("/app.js")).ok,
          external: await failed(() => fetch("https://example.invalid/", { mode: "no-cors" })),
          local: await failed(() => fetch(url, { mode: "no-cors" })),
          socket: await failed(() => new Promise((done, fail) => {
            const socket = new WebSocket(`ws://127.0.0.1:${port.tcp}/`);
            socket.onopen = done;
            socket.onerror = fail;
          })),
          storage: await failed(() => localStorage.length),
          parent: await failed(() => window.parent.document.title),
          bridge: !("tenon" in window) && !("tenonPanel" in window),
          opaque: window.origin === "null" && !document.referrer,
        };
        await new Promise(done => setTimeout(done, 3000));
        pc.close();
        return { ...checks, externalCsp: blocked.has("https://example.invalid/"), loopbackCsp: blocked.has(url) };
      }, ports);
      for (const [name, passed] of Object.entries(result)) expect(passed, name).toBe(true);
      expect(reached).toBe(0);

      writeFileSync(script, 'document.body.append(" refreshed");');
      await side.getByRole("button", { name: "刷新" }).click();
      await expect(body).toContainText("inline refreshed");
      expect((await frame(page)).url()).not.toBe(original);
      await side.getByRole("button", { name: "查看源码" }).click();
      await expect(web(page).locator(".code")).toContainText("document.body.textContent");
      const markedLineTop = () => web(page).locator(".mark").evaluate((mark: HTMLElement) => mark.offsetTop);
      const first = await markedLineTop();
      await web(page).getByRole("button", { name: "运行", exact: true }).click();
      await expect(body).toContainText("inline refreshed");
      await reply.getByRole("link", { name: "第三行" }).click();
      await expect.poll(markedLineTop).toBeGreaterThan(first);
      await expect(side.getByRole("tab")).toHaveCount(2);
    } finally {
      tcp.close();
      udp.close();
      await stop(daemon, "SIGTERM");
    }
  });
});
