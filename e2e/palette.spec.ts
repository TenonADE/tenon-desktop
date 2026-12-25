import { expect, test, type Page } from "@playwright/test";
import { shot, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const palette = (page: Page) => page.getByRole("dialog");
const search = async (page: Page, text: string) => {
  await page.keyboard.press("ControlOrMeta+k");
  await palette(page).getByRole("combobox").fill(text);
};
const macMenu = async (page: Page, item: string) => {
  const row = nav(page).getByRole("button", { name: "MacBook", exact: true }).first();
  await row.scrollIntoViewIfNeeded();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: item }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
};

test("模拟 daemon · 搜索：归档结果写明还有多少，可以一直展开到全部", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    // 模拟 daemon 只有一条归档，照它补 30 条。
    await page.addInitScript(() => {
      const parse = JSON.parse;
      JSON.parse = (text: string, ...rest) => {
        const message = parse(text, ...rest);
        const sessions = message?.result?.type === "ListSessionsResult" ? message.result.sessions : [];
        const old = sessions.find((session: { archived?: boolean }) => session.archived);
        if (old) for (let i = 1; i <= 30; i++) sessions.push({ ...old, id: `${old.id.slice(0, -4)}${1000 + i}`, title: `旧方案 ${i}`, updatedAt: old.updatedAt - i * 3_600_000 });
        return message;
      };
    });
    await page.reload();
    await nav(page).getByText("运行测试", { exact: true }).hover();
    await nav(page).getByRole("button", { name: "归档“运行测试”" }).click();
    await search(page, "旧方案");
    const found = palette(page).getByRole("option", { name: /^旧方案/ });
    await expect(found).toHaveCount(6);
    await palette(page).getByRole("option", { name: "再显示 20 个" }).click();
    await expect(found).toHaveCount(26);
    await palette(page).getByRole("option", { name: "再显示 4 个" }).click();
    await expect(found).toHaveCount(30);
    await expect(palette(page).getByRole("option", { name: /^再显示/ })).toHaveCount(0);
    // 换了词从头显示。
    await palette(page).getByRole("combobox").fill("旧方");
    await expect(found).toHaveCount(6);
  });
});

test("模拟 daemon · 搜索：没连上的电脑写明没有搜到，面板开着时连上会自动补搜", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await macMenu(page, "模拟离线");
    await search(page, "mobile");
    const missing = palette(page).getByRole("status").filter({ hasText: "没有搜到 MacBook" });
    const project = palette(page).getByRole("group", { name: "项目" }).getByRole("option", { name: /^mobile/ });
    await expect(missing).toBeVisible();
    await expect(project).toHaveCount(0);
    await shot(page, "search-missing");
    // 面板盖着侧栏，直接触发那台电脑菜单里的“恢复在线”。
    await page.getByRole("button", { name: "MacBook 的更多操作", includeHidden: true }).dispatchEvent("click");
    await page.getByRole("menuitem", { name: "恢复在线", includeHidden: true }).dispatchEvent("click");
    await expect(missing).toHaveCount(0);
    await expect(project).toBeVisible();
    await expect(palette(page).getByRole("combobox")).toHaveValue("mobile");
  });
});

test("模拟 daemon · 引用对话：普通对话派出的任务也写明派出方", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await box(page).fill("@受托");
    await expect(page.getByRole("option", { name: /受托：跑基准/ })).toContainText("并行跑基准");
    await shot(page, "mention-dispatcher");
  });
});
