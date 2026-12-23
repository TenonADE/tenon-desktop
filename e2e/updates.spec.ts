import { expect, test } from "@playwright/test";
import { shot, withDesktop } from "./desktop";

test("Tenon 更新 · 通道只存本机，手动检查，切换时清除旧结果", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    // 只拦截测试 App 主进程的网络请求，仍走设置、IPC、版本筛选和清单校验。
    await electron().evaluate(() => {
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
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const group = page.getByRole("region", { name: "Tenon 更新" });
    const channel = group.getByRole("combobox", { name: "更新通道" });
    await expect(channel).toHaveValue("stable");
    await expect(channel.locator("option")).toHaveText(["正式版", "测试版", "内测版"]);
    await channel.selectOption("alpha");
    await expect(group).not.toContainText("最新版本");
    await group.getByRole("button", { name: "检查更新" }).click();
    await expect(group.getByText("最新版本 0.2.0 内测版 10")).toHaveAttribute("title", "0.2.0-alpha.10");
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
