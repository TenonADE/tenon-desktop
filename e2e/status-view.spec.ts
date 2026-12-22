import { expect, test, type Page } from "@playwright/test";
import { translate, type MessageKey } from "../src/shared/i18n";
import { shot, switchView, withDesktop } from "./desktop";

const t = (key: MessageKey, params?: Record<string, string | number>) => translate("zh", key, params);

const nav = (page: Page) => page.getByRole("navigation").first();
const group = (page: Page, key: MessageKey) =>
  nav(page).locator("section").filter({ has: page.getByRole("heading", { name: new RegExp(`^${t(key)} ?\\d+$`) }) });
const card = (page: Page, key: MessageKey, title: string) => group(page, key).getByRole("listitem").filter({ hasText: title });

test("模拟 daemon · 侧栏按状态查看：分组、换组、已结束的展开，重启后保留", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(nav(page).getByRole("heading", { name: "tenon" })).toBeVisible();
    await switchView(page, t("statusView.status"));
    await expect(nav(page).getByRole("heading")).toHaveText([/^需要你\d+$/, /^有新回复\d+$/, /^进行中\d+$/, /^已结束2$/]);

    // 每张卡片写明项目和状态。
    await expect(card(page, "statusView.needsYou", "查看测试配置")).toContainText("tenon");
    await expect(card(page, "statusView.needsYou", "查看测试配置")).toContainText(t("statusView.waiting"));
    await expect(card(page, "statusView.needsYou", "继续核对（额度用完）")).toContainText(t("statusView.error"));
    await expect(card(page, "statusView.newReplies", "检查 codex CLI 更新")).toContainText(t("sessions.noProject"));
    await expect(card(page, "statusView.newReplies", "Super agent 协调（唤醒 token）")).toContainText(t("app.superAgent"));
    await expect(card(page, "statusView.inProgress", "并行跑基准").getByLabel(t("status.background"))).toBeVisible();
    // 子任务不单独占一张。
    await expect(nav(page).getByText("受托：跑基准")).toHaveCount(0);

    // 运行中的任务停下来等审批时换到“需要你”。
    await expect(card(page, "statusView.needsYou", "设计 token 明暗主题")).toBeVisible();

    // 处理完审批后离开“需要你”，正打开着，所以在收起的“已结束”里仍可见。
    await card(page, "statusView.needsYou", "查看测试配置").getByRole("button").first().click();
    await expect(card(page, "statusView.needsYou", "查看测试配置").getByRole("button").first()).toHaveAttribute("aria-current", "true");
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(card(page, "statusView.finished", "查看测试配置").getByRole("button").first()).toHaveAttribute("aria-current", "true");
    await expect(card(page, "statusView.needsYou", "查看测试配置")).toHaveCount(0);
    const finished = group(page, "statusView.finished").getByRole("button", { name: /^已结束/ });
    await expect(finished).toHaveAttribute("aria-expanded", "false");
    await expect(group(page, "statusView.finished").getByRole("listitem")).toHaveCount(1);
    await finished.click();
    await expect(group(page, "statusView.finished").getByRole("listitem")).toHaveCount(3);
    await expect(card(page, "statusView.finished", "整理 README").getByLabel(t("status.interrupted"))).toBeVisible();

    // 新回复打开后先留在原处，离开这个任务才归到“已结束”。
    const reply = card(page, "statusView.newReplies", "核对开发流程").getByRole("button").first();
    await reply.click();
    await expect(reply).toHaveAttribute("aria-current", "true");
    await expect(card(page, "statusView.finished", "核对开发流程")).toHaveCount(0);
    await card(page, "statusView.needsYou", "完成身份确认").getByRole("button").first().click();
    await expect(card(page, "statusView.finished", "核对开发流程")).toBeVisible();

    // 停留片刻显示同一张预览卡。
    await card(page, "statusView.needsYou", "准备报告").hover();
    await expect(page.locator("[data-side]:not([role])").filter({ hasText: "本机 · tenon" })).toContainText("准备报告");

    const reopened = await start();
    await reopened.getByRole("button", { name: t("statusView.label"), exact: true }).click();
    await expect(reopened.getByRole("menuitemradio", { name: t("statusView.status"), exact: true })).toBeChecked();
    await reopened.keyboard.press("Escape");
    await expect(reopened.getByRole("menu")).toHaveCount(0);
    await expect(card(reopened, "statusView.finished", "整理 README")).toBeVisible();
    await switchView(reopened, t("statusView.projects"));
    await expect(nav(reopened).getByRole("heading", { name: "tenon" })).toBeVisible();
  });
});

test("模拟 daemon · 按状态查看时，子任务归到父任务，点说明能打开它", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await switchView(page, t("statusView.status"));
    const parent = card(page, "statusView.needsYou", "Super agent 协调（唤醒）");
    const note = parent.getByRole("button", { name: /^子任务“受托：运行迁移（上级判断中）” ?在等你$/ });
    await expect(note).toBeVisible();
    await expect(nav(page).getByText("受托：运行迁移（上级判断中）")).toHaveCount(1);
    await shot(page, "status-view");

    await note.click();
    await expect(page.locator("header")).toContainText("受托：运行迁移（上级判断中）");
    await expect(parent.getByRole("button").first()).toHaveAttribute("aria-current", "true");

    // 子任务处理完，说明消失；父任务自己出错，留在“需要你”。
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(note).toHaveCount(0);
    await expect(parent).toContainText(t("statusView.error"));
    await expect(parent.getByRole("button").first()).toHaveAttribute("aria-current", "true");
  });
});

test("模拟 daemon · 侧栏最窄时，工具栏不重叠，分组标题的中英文都完整显示", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const grip = (await page.getByRole("separator", { name: t("sidebar.resize") }).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, 400);
    await page.mouse.down();
    await page.mouse.move(200, 400, { steps: 5 });
    await page.mouse.up();
    await switchView(page, t("statusView.status"));
    const fits = async () => {
      expect(Math.round((await page.getByRole("main").boundingBox())!.x)).toBe(289);
      const labels = nav(page).getByRole("heading");
      await expect(labels).toHaveCount(4);
      for (const label of await labels.all()) {
        const { width, height, overflow } = await label.evaluate((element) => ({
          width: element.scrollWidth - element.clientWidth, height: element.scrollHeight - element.clientHeight,
          overflow: getComputedStyle(element).textOverflow,
        }));
        expect([width, height, overflow]).toEqual([0, 0, "clip"]);
      }
    };
    await fits();
    // 六个按钮从左到右依次排开，都在侧栏里。
    const boxes = await Promise.all((["sidebar.collapse", "history.back", "history.forward", "sidebar.search", "statusView.label", "history.title"] as const)
      .map(async (key) => (await page.getByRole("button", { name: t(key), exact: true }).boundingBox())!));
    boxes.forEach((box, i) => expect(box.x + box.width).toBeLessThanOrEqual(boxes[i + 1]?.x ?? 289));
    await page.getByRole("button", { name: t("app.settings"), exact: true }).click();
    await page.getByRole("combobox", { name: "语言" }).selectOption("en");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(nav(page).getByRole("heading").first()).toHaveText(/^Needs you\d+$/);
    await fits();
    await shot(page, "status-view-narrow-en");
  });
});
