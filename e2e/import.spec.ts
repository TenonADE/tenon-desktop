import { expect, test } from "@playwright/test";
import { shot, withDesktop } from "./desktop";

test("模拟 daemon · 从项目菜单搜索并导入工作树里的对话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation").first();
    await nav.getByRole("button", { name: "项目 tenon", exact: true }).hover();
    await nav.getByRole("button", { name: "“tenon”项目的更多操作" }).click();
    await page.getByRole("menuitem", { name: "导入对话…" }).click();

    const dialog = page.getByRole("dialog", { name: "导入对话" });
    const rows = dialog.getByRole("option");
    await expect(rows).toHaveText([/优化图片缓存/, /调整侧栏间距.*tenon-ui · feat\/ui/, /补上断线重连测试/]);
    await expect(rows.first().getByRole("img", { name: "Claude" })).toBeVisible();
    await expect(rows.nth(1).getByRole("img", { name: "Codex" })).toBeVisible();
    await shot(page, "import-list");

    await dialog.getByRole("combobox").fill("侧栏");
    await expect(rows).toHaveCount(1);
    await rows.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("header")).toContainText("调整侧栏间距");
    await expect(page.locator(".tn-feed").getByText("改好了，相关测试都通过了。")).toBeVisible();
  });
});
