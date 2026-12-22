import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { shot, withDesktop } from "./desktop";

test("模拟 daemon · 外观：深浅、强调色和主题文件立即生效，重启后保留", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    const page = await start();
    const color = (token: string) => page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name), token);
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "外观" }).click();
    await page.getByRole("radio", { name: "深色" }).click();
    await expect.poll(() => color("--tn-surface-app")).toBe("#151517");
    await shot(page, "appearance-dark");
    await page.getByRole("radio", { name: "浅色" }).click();
    await expect.poll(() => color("--tn-surface-app")).toBe("#fff");
    await page.getByRole("radio", { name: "紫", exact: true }).click();
    await expect.poll(() => color("--tn-accent-default")).toBe("#6a55c4");
    await shot(page, "appearance-light-purple");

    const file = join(home, "forest.json");
    const pick = () => electron().evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, file);
    writeFileSync(file, JSON.stringify({ tenonTheme: 1, name: "森林", dark: { "surface.app": "red" } }));
    await pick();
    await page.getByRole("button", { name: "导入主题文件…" }).click();
    await expect(page.getByText("没能导入主题")).toBeVisible();

    // 只有深色的主题会固定成深色。
    writeFileSync(file, JSON.stringify({ tenonTheme: 1, name: "森林", dark: { "surface.app": "#101a14", "surface.sidebar": "#0a120d" } }));
    await page.getByRole("button", { name: "导入主题文件…" }).click();
    await expect(page.getByText("已启用主题“森林”")).toBeVisible();
    await expect.poll(() => color("--tn-surface-app")).toBe("#101a14");
    await expect(page.getByRole("radio", { name: "浅色" })).toBeDisabled();
    await shot(page, "appearance-theme");

    const reopened = await start();
    await expect.poll(() => reopened.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--tn-surface-app"))).toBe("#101a14");
    await reopened.getByRole("button", { name: "设置", exact: true }).click();
    await reopened.getByRole("button", { name: "外观" }).click();
    await reopened.getByRole("combobox", { name: "主题" }).selectOption({ label: "默认" });
    await expect(reopened.getByRole("radio", { name: "浅色" })).toBeChecked();
  });
});
