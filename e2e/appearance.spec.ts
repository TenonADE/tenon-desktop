import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { shot, withDesktop } from "./desktop";

test("模拟 daemon · 外观：深浅、主题、强调色、背景和主题文件立即生效，重启后保留", async () => {
  await withDesktop("mock", async (start, home, electron) => {
    const page = await start();
    const color = (token: string) => page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name), token);
    const choose = (name: string) => page.getByRole("radio", { name, exact: true }).click();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "外观" }).click();
    const preview = page.getByRole("region", { name: "效果预览" });
    const mine = preview.locator(".bg-mine");
    await expect(preview).toContainText("这里是 Agent 的回复");
    await expect(mine).toHaveCSS("max-width", "70%");
    const reply = preview.locator(".wall .bg-raised");
    await expect(reply).toHaveCSS("max-width", "none");
    const [questionBox, replyBox] = await Promise.all([mine.boundingBox(), reply.boundingBox()]);
    expect(Math.abs(questionBox!.x + questionBox!.width - replyBox!.x - replyBox!.width)).toBeLessThan(1);
    const meta = (await preview.locator(".tn-mine-meta").boundingBox())!;
    expect(meta.y).toBeGreaterThan(questionBox!.y + questionBox!.height);
    expect(replyBox!.y - meta.y - meta.height).toBeCloseTo(8, 1);
    await expect(reply.getByRole("button", { name: "复制回复" })).toHaveCount(0);
    await expect(preview.getByRole("button", { name: "复制回复" })).toBeVisible();
    await choose("深色");
    await expect.poll(() => color("--tn-surface-app")).toBe("#10151b");
    await choose("浓");
    await expect.poll(() => color("--tn-surface-app")).toBe("#0a142a");
    await shot(page, "appearance-dark");
    await choose("浅色");
    await expect.poll(() => color("--tn-surface-app")).toBe("#d7e4fc");
    await choose("淡");
    await expect.poll(() => color("--tn-surface-app")).toBe("#e3e9f1");
    await choose("薄荷");
    await expect.poll(() => color("--tn-accent-default")).not.toBe("#2372bf");
    await choose("紫");
    await expect.poll(() => color("--tn-accent-default")).toBe("#6a55c4");
    const icon = preview.locator("[data-tool]");
    const colored = await icon.evaluate((el) => getComputedStyle(el).backgroundColor);
    await choose("灰色");
    await expect(page.locator("html")).toHaveAttribute("data-tool-icons", "gray");
    expect(await icon.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(colored);
    await choose("大");
    await expect(page.locator("html")).toHaveAttribute("data-size", "large");
    await shot(page, "appearance-light-purple");

    const frame = page.getByRole("main").locator("..");
    const column = page.locator(".wall-column");
    await expect(frame).toHaveCSS("background-image", /radial-gradient/);
    await expect(page.getByRole("main")).toHaveCSS("background-image", /svg/);
    await expect(column).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const picture = join(home, "wall.png");
    writeFileSync(picture, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    await page.getByLabel("背景图片", { exact: true }).setInputFiles(picture);
    await expect(page.getByRole("radio", { name: "换一张图…" })).toBeChecked();
    await expect(page.getByRole("slider", { name: "图片淡化" })).toBeVisible();
    await expect(frame).toHaveCSS("background-image", /blob:/);
    await expect.poll(() => color("--wall-image")).toContain("blob:");
    // 图片上没有压印，侧栏单独垫底，文字才看得清。
    await expect(page.getByRole("main")).toHaveCSS("background-image", "none");
    await expect(column).toHaveCSS("background-color", /rgba\(255, 255, 255, 0\.9/);
    await choose("纯色");
    await expect(page.getByRole("slider", { name: "图片淡化" })).toBeHidden();
    await expect.poll(() => color("--tn-wall-base")).toBe("#e3ebe7");
    await expect(frame).not.toHaveCSS("background-image", /blob:/);
    await expect(page.getByRole("main")).toHaveCSS("background-image", "none");
    await expect(column).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    // 图片留着，切回来直接恢复，不用再选文件。
    await choose("我的图片");
    await expect(page.getByRole("radio", { name: "换一张图…" })).toBeChecked();
    await expect.poll(() => color("--wall-image")).toContain("blob:");
    await choose("纯色");
    await expect(page.getByRole("radio", { name: "我的图片" })).not.toBeChecked();

    const file = join(home, "forest.json");
    const pick = () => electron().evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, file);
    writeFileSync(file, JSON.stringify({ tenonTheme: 1, name: "森林", dark: { "surface.app": "red" } }));
    await pick();
    await page.getByRole("button", { name: "导入…" }).click();
    await expect(page.getByText("没能导入主题")).toBeVisible();

    // 只有深色的主题会固定成深色。
    writeFileSync(file, JSON.stringify({ tenonTheme: 1, name: "森林", dark: { "surface.app": "#101a14", "surface.sidebar": "#0a120d" } }));
    await page.getByRole("button", { name: "导入…" }).click();
    await expect(page.getByText("已启用主题“森林”")).toBeVisible();
    await expect.poll(() => color("--tn-surface-app")).toBe("#101a14");
    await expect(page.getByRole("radio", { name: "浅色" })).toBeDisabled();
    await expect(page.getByRole("radio", { name: "浓", exact: true })).toBeDisabled();
    await shot(page, "appearance-theme");

    const reopened = await start();
    await expect.poll(() => reopened.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--tn-surface-app"))).toBe("#101a14");
    await reopened.getByRole("button", { name: "设置", exact: true }).click();
    await reopened.getByRole("button", { name: "外观" }).click();
    await expect(reopened.getByRole("radio", { name: "森林" })).toBeChecked();
    await expect(reopened.getByRole("radio", { name: "灰色" })).toBeChecked();
    await reopened.getByRole("radio", { name: "晴空" }).click();
    await expect(reopened.getByRole("radio", { name: "浅色" })).toBeChecked();
    await reopened.getByRole("button", { name: "移除主题“森林”" }).click();
    const confirm = reopened.getByRole("dialog", { name: "移除主题“森林”？" });
    await confirm.getByRole("button", { name: "取消" }).click();
    await expect(confirm).toBeHidden();
    await expect(reopened.getByRole("radio", { name: "森林" })).toBeVisible();
    await reopened.getByRole("button", { name: "移除主题“森林”" }).click();
    await confirm.getByRole("button", { name: "移除" }).click();
    await expect(reopened.getByRole("radio", { name: "森林" })).toBeHidden();
  });
});
