import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { shot, withDesktop } from "./desktop";

// 只拦截测试 App 主进程的网络请求，仍走设置、IPC、版本筛选和清单校验。
const mockRelease = (electron: ElectronApplication) => electron.evaluate(() => {
  globalThis.fetch = async url => {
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

test("Tenon 更新 · 通道只存本机，手动检查，切换时清除旧结果", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    await mockRelease(electron());
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const group = page.getByRole("region", { name: "Tenon 更新" });
    const channel = group.getByRole("combobox", { name: "更新通道" });
    await expect(channel).toHaveValue("stable");
    await expect(channel.locator("option")).toHaveText(["正式版", "测试版", "内测版"]);
    await channel.selectOption("alpha");
    await expect(group).not.toContainText("最新版本");
    await group.getByRole("button", { name: "检查更新" }).click();
    await expect(group.getByText("最新版本 0.2.0 内测版 10").first()).toHaveAttribute("title", "0.2.0-alpha.10");
    await group.scrollIntoViewIfNeeded();
    await shot(page, "updates-alpha-zh");
    await page.getByRole("combobox", { name: "语言" }).selectOption("en");
    const english = page.getByRole("region", { name: "Tenon updates" });
    await expect(english).toContainText("Latest version 0.2.0 Alpha 10");
    await english.scrollIntoViewIfNeeded();
    await shot(page, "updates-alpha-en");
    const select = english.getByRole("combobox", { name: "Update channel" });
    await select.selectOption("beta");
    await expect(english).not.toContainText("Latest version");
    await expect(english).toContainText("keeps your current version");
    const reopened = await start();
    await reopened.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(reopened.getByRole("combobox", { name: "Update channel" })).toHaveValue("beta");
  });
});

const MACBOOK = "NOQtSvXvlKB6OoQgG4idTNGnQ8snsRtqEEOKj-uOWEc";
const INVITE = "tenon://pair?v=1&id=studio&pk=2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y&secret=AAECAwQFBgcICQoLDA0ODw&addr=127.0.0.1%3A43127";

test("Tenon 更新 · 其他电脑按安装方式显示，SSH 结果和报错留在自己那一行", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    // 主进程按配对记录核对设备，演示电脑也要登记。
    mkdirSync(join(home, "profile"), { recursive: true });
    writeFileSync(join(home, "profile/paired-hosts.json"), JSON.stringify({ hosts: [{ deviceId: "macbook", name: "MacBook", publicKey: MACBOOK, addresses: ["127.0.0.1:9"] }] }));
    const page = await start();
    await mockRelease(electron());
    // 主进程启动 ssh 时换成本机的假脚本，记下目标，不连任何电脑。
    const fake = join(home, "ssh");
    const ssh = (body: string) => writeFileSync(fake, `#!/bin/bash\necho "\${@: -2:1}" >> "${home}/targets"\ncat > /dev/null\n${body}\n`, { mode: 0o755 });
    await electron().evaluate((_, path) => {
      const child = process.getBuiltinModule("node:child_process");
      const { execFile } = child;
      child.execFile = ((file: string, ...rest: [string[]]) => execFile(file === "/usr/bin/ssh" ? path : file, ...rest)) as typeof execFile;
      process.getBuiltinModule("node:module").syncBuiltinESMExports();
    }, fake);

    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "电脑与内网" }).click();
    await page.getByRole("button", { name: "添加电脑" }).first().click();
    const dialog = page.getByRole("dialog", { name: "添加电脑" });
    await dialog.getByLabel("配对链接").fill(INVITE);
    await dialog.getByRole("button", { name: "配对并连接" }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "通用", exact: true }).click();

    const group = page.getByRole("region", { name: "Tenon 更新" });
    const macbook = group.getByRole("group", { name: "MacBook", exact: true });
    const studio = group.getByRole("group", { name: "studio", exact: true });
    const update = macbook.getByRole("button", { name: "更新", exact: true });
    await expect(macbook).toContainText("当前版本 0.2.0 内测版 1");
    await expect(group).not.toContainText("已是最新");
    await expect(update).toHaveCount(0);
    await group.getByRole("combobox", { name: "更新通道" }).selectOption("alpha");
    await group.getByRole("button", { name: "检查更新" }).click();
    await expect(studio).toContainText("请在那台电脑的 Tenon App 里更新");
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
    await page.getByRole("button", { name: "通用", exact: true }).click();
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
    await expect(macbook).toContainText("请在那台电脑的 Tenon App 里更新");
    await expect(macbook.getByRole("button")).toHaveCount(0);

    await page.getByRole("combobox", { name: "语言" }).selectOption("en");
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
