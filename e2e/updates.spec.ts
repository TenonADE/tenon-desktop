import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { chooseOption, entry, freePort, shot, stop, tenon, withDesktop } from "./desktop";

// 只拦截测试 App 主进程的网络请求，仍走设置、IPC、版本筛选和清单校验。
const mockRelease = (electron: ElectronApplication) => electron.evaluate(({ session }) => {
  session.fromPartition("tenon-updates", { cache: false }).fetch = async url => {
    const version = "0.2.0-alpha.10";
    if (String(url).startsWith("https://api.github.com/repos/TenonADE/tenon-releases/releases?")) {
      return Response.json([{ tag_name: "v" + version, draft: false, prerelease: true }]);
    }
    if (!String(url).endsWith("/download/v" + version + "/manifest.json")) throw new Error("Unexpected download");
    return Response.json({
      version, app: { name: "Tenon-arm64.zip", size: 1, sha256: "a".repeat(64) },
      daemon: { name: "daemon-arm64.tgz", version: version + "+123456789abc", sha256: "b".repeat(64) },
    });
  };
});

async function openUpdates(page: Page) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "更新", exact: true }).click();
}

/** 语言在“通用”，切换后回到更新页。 */
async function useEnglish(page: Page) {
  await page.getByRole("button", { name: "通用", exact: true }).click();
  await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
  await page.getByRole("button", { name: "Updates", exact: true }).click();
}

test("Tenon 更新 · 通道只存本机，手动检查，切换时清除旧结果", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await mockRelease(electron());
    await openUpdates(page);
    const group = page.getByRole("region", { name: "Tenon 更新" });
    const channel = group.getByRole("combobox", { name: "更新通道" });
    await expect(channel).toHaveAttribute("data-value", "stable");
    await channel.click();
    await expect(page.getByRole("option")).toHaveText(["正式版", "测试版", "内测版"]);
    await page.getByRole("option", { name: "内测版", exact: true }).click();
    await expect(group).not.toContainText("最新版本");
    const hint = group.getByText("点“检查更新”，查看内测版有没有新版本。");
    await expect(hint).toBeVisible();
    await shot(page, "updates-channel-zh");
    await group.getByRole("button", { name: "检查更新" }).click();
    await expect(group.getByText("最新版本 0.2.0 内测版 10").first()).toHaveAttribute("title", "0.2.0-alpha.10");
    await expect(hint).toHaveCount(0);
    await group.scrollIntoViewIfNeeded();
    await shot(page, "updates-alpha-zh");
    await useEnglish(page);
    const english = page.getByRole("region", { name: "Tenon updates" });
    await expect(english).toContainText("Latest version 0.2.0 Alpha 10");
    await english.scrollIntoViewIfNeeded();
    await shot(page, "updates-alpha-en");
    const select = english.getByRole("combobox", { name: "Update channel" });
    await chooseOption(page, select, "Beta");
    await expect(english).not.toContainText("Latest version");
    await expect(english).toContainText("keeps your current version");
    await expect(english).toContainText("see what's available on the Beta channel");
    const reopened = await start();
    await reopened.getByRole("button", { name: "Settings", exact: true }).click();
    await reopened.getByRole("button", { name: "Updates", exact: true }).click();
    await expect(reopened.getByRole("combobox", { name: "Update channel" })).toHaveAttribute("data-value", "beta");
  });
});

// 主进程启动 ssh 时换成本机的假脚本，不连任何电脑。
const useSsh = (electron: ElectronApplication, fake: string) => electron.evaluate((_, path) => {
  const child = process.getBuiltinModule("node:child_process");
  const { execFile } = child;
  child.execFile = ((file: string, ...rest: [string[]]) => execFile(file === "/usr/bin/ssh" ? path : file, ...rest)) as typeof execFile;
  process.getBuiltinModule("node:module").syncBuiltinESMExports();
}, fake);

const MACBOOK = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
const demoInvite = (name: string, key = "2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y") => `tenon://pair?v=1&id=${name}&pk=${key}&secret=AAECAwQFBgcICQoLDA0ODw&addr=127.0.0.1%3A43127`;

/** 演示模式下在设置里添加几台模拟电脑，再到“更新与日志”。 */
async function pairDemo(page: Page, ...links: string[]) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "电脑与连接" }).click();
  for (const link of links) {
    await page.getByRole("button", { name: "添加电脑" }).first().click();
    const dialog = page.getByRole("dialog", { name: "添加电脑" });
    await dialog.getByLabel("配对链接").fill(link);
    await dialog.getByRole("button", { name: "配对并连接" }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole("button", { name: "更新", exact: true }).click();
}

test("Tenon 更新 · 经连接分别更新其他电脑的后台服务和 App，断线重连后显示结果", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await mockRelease(electron());
    await page.setViewportSize({ width: 1280, height: 1000 });
    // 模拟电脑只用公钥当 ID，按名字演示不同情况。
    const names = ["mini", "server", "busy-mac", "broken-mac"];
    await pairDemo(page, ...names.map((name, index) => demoInvite(name, String.fromCharCode(66 + index).repeat(42) + "A")), demoInvite("studio"));
    const group = page.getByRole("region", { name: "Tenon 更新" });
    const row = (name: string, component: "后台服务" | "桌面 App") =>
      group.getByRole("group", { name, exact: true }).getByRole("group", { name: component, exact: true });
    const update = (name: string, component: "后台服务" | "桌面 App") => row(name, component).getByRole("button", { name: "更新", exact: true });
    const status = (name: string, component: "后台服务" | "桌面 App") => row(name, component).getByRole("status");
    await chooseOption(page, group.getByRole("combobox", { name: "更新通道" }), "内测版");
    await group.getByRole("button", { name: "检查更新" }).click();
    await expect(row("mini", "后台服务")).toContainText("当前版本 0.2.0 内测版 1 → 0.2.0 内测版 10");
    await expect(row("mini", "桌面 App")).toContainText("当前版本 0.2.0 内测版 1 → 0.2.0 内测版 10");
    // 只装后台服务的没有 App 那一行，能远程更新的都不显示 SSH 设置。
    await expect(row("server", "桌面 App")).toHaveCount(0);
    await expect(group.getByRole("button", { name: "连接设置" })).toHaveCount(1);
    await expect(group.getByRole("group", { name: "studio", exact: true })).toContainText("请先在那台电脑上更新一次");
    await group.scrollIntoViewIfNeeded();
    await shot(page, "remote-updates-idle");

    // 两台同时更新，互不阻塞。同一台的另一项要等。
    await update("mini", "后台服务").click();
    await update("broken-mac", "桌面 App").click();
    await expect(status("mini", "后台服务")).toHaveText(/正在下载 · (25|50|75)%/);
    await expect(status("broken-mac", "桌面 App")).toHaveText(/正在下载 · \d+%/);
    await expect(update("mini", "桌面 App")).toBeDisabled();
    await expect(update("server", "后台服务")).toBeEnabled();
    await shot(page, "remote-updates-downloading");
    // 重启时断线不算错误，离开设置页再回来仍能看到。
    await expect(status("mini", "后台服务")).toHaveText("正在重启，会断开几秒再自动连上…");
    await expect(row("mini", "桌面 App")).toContainText("当前版本 0.2.0 内测版 1");
    await expect(group.getByRole("group", { name: "mini", exact: true })).not.toContainText(/没有连上|连接设置/);
    await shot(page, "remote-updates-restarting");
    await page.getByRole("button", { name: "外观", exact: true }).click();
    await page.getByRole("button", { name: "更新", exact: true }).click();
    await expect(status("mini", "后台服务")).toHaveText("更新成功");
    await expect(row("mini", "后台服务")).toContainText("当前版本 0.2.0 内测版 10");
    await expect(update("mini", "后台服务")).toHaveCount(0);
    await expect(status("broken-mac", "桌面 App")).toContainText("新版没能启动，已恢复原来的版本");
    await expect(update("broken-mac", "桌面 App")).toBeEnabled();
    await group.scrollIntoViewIfNeeded();
    await shot(page, "remote-updates-failed");

    // App 单独更新，后台服务的结果还在。
    await update("mini", "桌面 App").click();
    await expect(status("mini", "桌面 App")).toHaveText("更新成功");
    await expect(status("mini", "后台服务")).toHaveText("更新成功");

    // 有任务在跑先问，默认稍后。
    await update("busy-mac", "后台服务").click();
    const dialog = page.getByRole("dialog", { name: "busy-mac 仍有对话或后台命令在运行" });
    await expect(dialog.getByRole("button", { name: "稍后" })).toBeFocused();
    await expect(dialog).toHaveCSS("opacity", "1");
    await shot(page, "remote-updates-busy");
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(status("busy-mac", "后台服务")).toHaveText("那台电脑仍有对话或后台命令在运行，这次没有更新。");
    await update("busy-mac", "后台服务").click();
    await dialog.getByRole("button", { name: "现在更新" }).click();
    await expect(dialog).toBeHidden();
    await expect(status("busy-mac", "后台服务")).toHaveText("更新成功");

    await update("server", "后台服务").click();
    await expect(status("server", "后台服务")).toHaveText(/正在下载/);
    await page.getByRole("button", { name: "外观", exact: true }).click();
    await page.getByRole("radio", { name: "深色" }).click();
    await page.getByRole("button", { name: "更新", exact: true }).click();
    await expect(status("server", "后台服务")).toHaveText("正在安装…");
    await group.scrollIntoViewIfNeeded();
    await shot(page, "remote-updates-dark");
    await expect(status("server", "后台服务")).toHaveText("更新成功");

    await useEnglish(page);
    const english = page.getByRole("region", { name: "Tenon updates" });
    await expect(english.getByRole("group", { name: "broken-mac", exact: true })).toContainText("The new version couldn't start");
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await page.getByRole("radio", { name: "Light" }).click();
    await page.getByRole("button", { name: "Updates", exact: true }).click();
    await english.scrollIntoViewIfNeeded();
    await shot(page, "remote-updates-en");
    await page.setViewportSize({ width: 760, height: 1000 });
    await english.scrollIntoViewIfNeeded();
    await shot(page, "remote-updates-en-narrow");
    // 重新检查后，之前的结果不再显示。
    await english.getByRole("button", { name: "Check for updates" }).click();
    await expect(english).not.toContainText("The new version couldn't start");
  });
});

test("Tenon 更新 · 其他电脑按安装方式显示，SSH 结果和报错留在自己那一行", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    // 主进程按配对记录核对设备，演示电脑也要登记。
    mkdirSync(join(home, "profile"), { recursive: true });
    writeFileSync(join(home, "profile/paired-hosts.json"), JSON.stringify({ hosts: [{ deviceId: "macbook", name: "MacBook", publicKey: MACBOOK, addresses: ["127.0.0.1:9"] }] }));
    const page = await start();
    await mockRelease(electron());
    // 假 SSH 记下目标，按 body 决定结果。
    const fake = join(home, "ssh");
    const ssh = (body: string) => writeFileSync(fake, `#!/bin/bash\necho "\${@: -2:1}" >> "${home}/targets"\ncat > /dev/null\n${body}\n`, { mode: 0o755 });
    await useSsh(electron(), fake);

    await pairDemo(page, demoInvite("studio"));

    const group = page.getByRole("region", { name: "Tenon 更新" });
    const macbook = group.getByRole("group", { name: "MacBook", exact: true });
    const studio = group.getByRole("group", { name: "studio", exact: true });
    const update = macbook.getByRole("button", { name: "更新", exact: true });
    await expect(macbook).toContainText("当前版本 0.2.0 内测版 1");
    await expect(group).not.toContainText("已是最新");
    await expect(update).toHaveCount(0);
    await chooseOption(page, group.getByRole("combobox", { name: "更新通道" }), "内测版");
    await group.getByRole("button", { name: "检查更新" }).click();
    await expect(studio).toContainText("请先在那台电脑上更新一次");
    await expect(studio.getByRole("button")).toHaveCount(0);

    // 没填过地址，第一次点更新只展开输入框。
    const address = macbook.getByLabel("登录地址");
    await expect(address).toHaveCount(0);
    await update.click();
    await expect(address).toBeFocused();
    await group.scrollIntoViewIfNeeded();
    await shot(page, "updates-peers-zh-light");
    ssh("echo 'Host key verification failed.' >&2; exit 255");
    await address.fill("me@mac");
    await update.click();
    await expect(macbook.getByRole("status")).toContainText("请在终端运行 ssh me@mac");
    await macbook.getByRole("button", { name: "连接设置" }).click();
    await expect(address).toHaveCount(0);

    ssh("echo 'me@mac: Permission denied (publickey).' >&2; exit 255");
    await update.click();
    await expect(macbook.getByRole("status")).toContainText("登录失败");
    await expect(studio.getByRole("status")).not.toContainText("登录失败");
    await group.scrollIntoViewIfNeeded();
    await shot(page, "updates-error-zh-light");
    await page.setViewportSize({ width: 480, height: 860 });
    await group.scrollIntoViewIfNeeded();
    await shot(page, "updates-error-zh-narrow");
    await page.setViewportSize({ width: 1280, height: 860 });

    // 更新时离开设置页，回来仍能看到进度和结果。
    ssh(`while [[ ! -e "${home}/go" ]]; do sleep 0.1; done; echo '{"state":"success","version":"0.2.0-alpha.10+123456789abc"}'`);
    await update.click();
    await expect(macbook.getByRole("status")).toHaveText("正在更新…");
    await page.getByRole("button", { name: "外观", exact: true }).click();
    await page.getByRole("radio", { name: "深色" }).click();
    await page.getByRole("button", { name: "更新", exact: true }).click();
    await expect(macbook.getByRole("status")).toHaveText("正在更新…");
    await group.scrollIntoViewIfNeeded();
    await shot(page, "updates-running-zh-dark");
    writeFileSync(join(home, "go"), "");
    await expect(macbook.getByRole("status")).toHaveText("更新成功 · 0.2.0 内测版 10");
    await expect(update).toHaveCount(0);

    // 重新检查后，之前的结果不再显示。
    await group.getByRole("button", { name: "检查更新" }).click();
    await expect(macbook.getByRole("status")).toHaveText("");
    ssh(`echo '{"state":"app"}'`);
    await update.click();
    await expect(macbook).toContainText("请先在那台电脑上更新一次");
    await expect(macbook.getByRole("button")).toHaveCount(0);

    await useEnglish(page);
    const english = page.getByRole("region", { name: "Tenon updates" });
    await english.getByRole("button", { name: "Check for updates" }).click();
    const mac = english.getByRole("group", { name: "MacBook", exact: true });
    ssh("echo 'ssh: connect to host mac port 22: Connection refused' >&2; exit 255");
    await mac.getByRole("button", { name: "Update", exact: true }).click();
    await expect(mac.getByRole("status")).toContainText("Can't reach that computer");
    await mac.getByRole("button", { name: "Connection settings" }).click();
    await english.scrollIntoViewIfNeeded();
    await shot(page, "updates-error-en-dark");
    await page.setViewportSize({ width: 480, height: 860 });
    await english.scrollIntoViewIfNeeded();
    await shot(page, "updates-error-en-dark-narrow");
    expect(readFileSync(join(home, "targets"), "utf8").trim().split("\n")).toEqual(Array(5).fill("me@mac"));
  });
});

/** 按安装后的目录布局摆放 daemon 并启动，没有 runtime 时和源码目录的布局相同。副本去掉远程更新，代表还不支持它的旧版，也不会碰到测试机上安装的 App。 */
async function startInstalled(home: string, name: string, runtime?: string) {
  const source = dirname(dirname(entry));
  const port = await freePort();
  tenon(home, "lan", "enable", "--port", String(port));
  const config = join(home, "config.json");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), device: { name } }), { mode: 0o600 });
  const installed = "0.2.0-alpha.1+f635b8ccfa03";
  const root = runtime ? join(home, "runtime", installed, runtime) : join(home, "source");
  mkdirSync(root, { recursive: true });
  cpSync(join(source, "dist"), join(root, "dist"), { recursive: true });
  const connection = join(root, "dist/api/connection.js");
  writeFileSync(connection, readFileSync(connection, "utf8").replace("remoteUpdate: !mcp", "remoteUpdate: false"));
  symlinkSync(join(source, "node_modules"), join(root, "node_modules"));
  const { version } = JSON.parse(readFileSync(join(source, "package.json"), "utf8")) as { version: string };
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "tenon-daemon", type: "module", version: runtime ? installed : version }));
  if (runtime) symlinkSync(installed, join(home, "runtime/current"));
  const child = fork(join(root, "dist/cli.js"), ["daemon", "start"], { env: { ...process.env, TENON_HOME: home, HOME: home } });
  await once(child, "message", { signal: AbortSignal.timeout(15_000) });
  const invite = new URL(tenon(home, "pair", "--configured").link);
  invite.searchParams.set("addr", "127.0.0.1:" + port);
  return { child, invite: invite.toString() };
}

test("真实 daemon · 版本和安装方式来自握手，断开后不再显示版本", async () => {
  await withDesktop("updates", async (start, home, electron) => {
    const children: ChildProcess[] = [];
    try {
      const page = await start();
      await mockRelease(electron());
      const computers = [
        { name: "app", runtime: "Contents/Resources/daemon" }, { name: "standalone", runtime: "daemon" }, { name: "source" },
      ];
      for (const { name, runtime } of computers) {
        const { child, invite } = await startInstalled(join(home, name), name, runtime);
        children.push(child);
        const result = await page.evaluate(link => window.tenon!.pairHost(link), invite);
        if (!result.ok) throw new Error(result.error);
      }
      // 用登录地址选电脑，在它的数据目录里执行传来的脚本。
      const fake = join(home, "ssh");
      writeFileSync(fake, `#!/bin/bash\nTENON_HOME="${home}/\${@: -2:1}" exec /bin/bash -s\n`, { mode: 0o755 });
      await useSsh(electron(), fake);

      await openUpdates(page);
      const group = page.getByRole("region", { name: "Tenon 更新" });
      const row = (name: string) => group.getByRole("group", { name, exact: true });
      const button = (name: string, label: string) => row(name).getByRole("button", { name: label, exact: true });
      const { version } = JSON.parse(readFileSync(resolve("../daemon/package.json"), "utf8")) as { version: string };
      await expect(row("app")).toContainText("当前版本 0.2.0 内测版 1");
      await expect(row("standalone")).toContainText("当前版本 0.2.0 内测版 1");
      await expect(row("source")).toContainText(`当前版本 ${version} 开发版`);
      await expect(group).not.toContainText("已是最新");
      await chooseOption(page, group.getByRole("combobox", { name: "更新通道" }), "内测版");
      await group.getByRole("button", { name: "检查更新" }).click();
      await expect(row("app")).toContainText("请先在那台电脑上更新一次");
      await expect(row("app").getByRole("button")).toHaveCount(0);
      await expect(row("standalone").getByRole("status")).toHaveText("");
      await expect(button("standalone", "更新")).toBeEnabled();
      await group.scrollIntoViewIfNeeded();
      await shot(page, "updates-real");

      // 判断不了安装方式时，点更新后由 SSH 核对。
      await button("source", "更新").click();
      await row("source").getByLabel("登录地址").fill("source");
      await button("source", "更新").click();
      await expect(row("source").getByRole("status")).toContainText("没有单独安装 Tenon 后台服务");

      await stop(children[1]!, "SIGTERM");
      await expect(row("standalone")).toContainText("没有连上，暂时看不到版本");
      await expect(row("standalone")).not.toContainText("内测版 1");
      await expect(button("standalone", "更新")).toBeEnabled();
      await group.scrollIntoViewIfNeeded();
      await shot(page, "updates-real-offline");
    } finally {
      await Promise.all(children.map(child => stop(child, "SIGTERM")));
    }
  });
});

test("更新失败后重开 · 提示没关时主窗口可见可用，也能退出", async () => {
  test.skip(process.platform !== "darwin", "提示挂在窗口上是 macOS 的行为");
  // 主线程卡住时启动不会返回，不必等满默认时限。
  test.setTimeout(30_000);
  await withDesktop("rollback", async (start, home, electron) => {
    mkdirSync(join(home, "sample"));
    tenon(home, "project", "add", join(home, "sample"));
    const page = await start();
    await expect(page.getByRole("navigation").getByText("sample")).toBeVisible();
    expect(await electron().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible())).toBe(true);
    await openUpdates(page);
    await expect(page.getByRole("region", { name: "Tenon 更新" })).toBeVisible();
    await shot(page, "update-rollback");
    const exited = once(electron().process(), "exit");
    // 退出时才收到 sheet-end，说明前面的操作都在提示开着时完成。
    await electron().evaluate(({ app, BrowserWindow }) => new Promise<void>((done) => {
      BrowserWindow.getAllWindows()[0]!.once("sheet-end", () => done());
      app.quit();
    }));
    await exited;
  }, ["--tenon-rollback"]);
});
