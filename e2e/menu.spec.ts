import { expect, test } from "@playwright/test";
import { chooseOption, withDesktop } from "./desktop";

test("开发时保留 Mock daemon，打包后不显示 Developer 菜单", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const menu = () => electron().evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.items.find(item => item.label === "Developer")?.submenu?.items.map(item => item.label));
    expect(await menu()).toContain("Mock daemon");

    // 只在本次隔离进程中模拟打包状态，切换语言让主进程重建菜单。
    await electron().evaluate(({ app }) => {
      Object.defineProperty(app, "isPackaged", { value: true, configurable: true });
    });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await chooseOption(page, page.getByRole("combobox", { name: "语言" }), "English");
    await expect(page.getByRole("combobox", { name: "Language" })).toBeVisible();
    expect(await menu()).toBeUndefined();
  });
});
