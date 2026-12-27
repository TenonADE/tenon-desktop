import { expect, test } from "@playwright/test";
import { shot, withDesktop } from "./desktop";

test("模拟 daemon · 从项目菜单搜索并导入工作树里的对话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation").first();
    const open = async (project = "tenon") => {
      await nav.getByRole("button", { name: `项目 ${project}`, exact: true }).hover();
      await nav.getByRole("button", { name: `“${project}”项目的更多操作` }).click();
      await page.getByRole("menuitem", { name: "导入对话…" }).click();
    };

    const dialog = page.getByRole("dialog", { name: "导入对话" });
    const search = dialog.getByRole("combobox", { name: "搜索对话标题" });
    const filter = dialog.getByRole("combobox", { name: "按 Agent 筛选" });
    const rows = dialog.getByRole("option");
    await open();
    await expect(filter).toHaveText("全部 Agent");
    await expect(rows).toHaveText([/优化图片缓存/, /调整侧栏间距.*tenon-ui · feat\/ui/, /补上断线重连测试/]);
    await expect(rows.first().getByRole("img", { name: "Claude" })).toBeVisible();
    await expect(rows.nth(1).getByRole("img", { name: "Codex" })).toBeVisible();
    await shot(page, "import-list");

    await filter.click();
    const codex = page.getByRole("option", { name: "Codex", exact: true });
    await expect(codex).toBeVisible();
    await shot(page, "import-filter");
    await codex.click();
    await expect(search).toBeFocused();
    await expect(filter).toHaveText("Codex");
    await expect(rows).toHaveText([/调整侧栏间距/]);
    await search.fill("缓存");
    await expect(rows).toHaveCount(0);
    await expect(dialog.getByText("没有找到，换个词试试")).toBeVisible();
    await search.fill("侧栏");
    await expect(rows).toHaveText([/调整侧栏间距/]);

    await search.press("Tab");
    await expect(filter).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(codex).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(codex).toBeHidden();
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await open();
    await expect(filter).toHaveText("全部 Agent");
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(3);
    await search.fill("侧栏");
    await expect(rows).toHaveCount(1);
    await rows.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("header")).toContainText("调整侧栏间距");
    await expect(page.locator(".tn-feed").getByText("改好了，相关测试都通过了。")).toBeVisible();

    await open();
    await expect(rows).toHaveCount(2);
    await expect(filter).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await open("website");
    await expect(rows.getByRole("img", { name: "Cursor" }).locator('svg[data-mark="cursor"]')).toBeVisible();
    await filter.click();
    const cursor = page.getByRole("option", { name: "Cursor", exact: true });
    await expect(cursor.locator('svg[data-mark="cursor"]')).toBeVisible();
    await shot(page, "import-cursor");
    await cursor.click();
    await expect(rows).toHaveText([/修复深色主题/]);
  });
});
