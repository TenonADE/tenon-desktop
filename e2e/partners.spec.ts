import { expect, test, type Page } from "@playwright/test";
import { openFromSearch, withDesktop } from "./desktop";

const settings = (page: Page) => page.getByRole("region", { name: "设置" });
const partners = (page: Page) => settings(page).getByRole("list", { name: "你的搭档" }).getByRole("listitem");

async function openPartners(page: Page) {
  await expect(page.getByRole("textbox", { name: "消息" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("group", { name: "设置分类" }).getByRole("button", { name: "搭档", exact: true }).click();
  await expect(settings(page).getByRole("heading", { name: "搭档", level: 3 })).toBeVisible();
}

test("模拟 daemon · 新建搭档：必须选定模型，重名当场提示，别处抢先存了同名的则保留输入", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openPartners(page);
    await expect(partners(page)).toHaveText([/代码审查.*GPT 6\.3 Astra · High/, /界面开发.*Opus 5\.6 · Medium/, /查资料.*Haiku 5\.5/]);

    const view = settings(page);
    const save = view.getByRole("button", { name: "保存" });
    await view.getByRole("button", { name: "新建", exact: true }).click();
    await view.getByRole("textbox", { name: "名称" }).fill("代码审查");
    await expect(view.getByText("选定一个模型后才能保存")).toBeVisible();
    await expect(save).toBeDisabled();

    await view.getByRole("button", { name: "Claude", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Agent、模型和深度" });
    await expect(picker.getByRole("option", { name: /跟随默认/ })).toHaveCount(0);
    await picker.getByRole("option", { name: /Opus 5\.6/ }).click();
    await page.keyboard.press("Escape");
    await expect(view.getByRole("button", { name: "Opus 5.6 · Medium" })).toBeVisible();
    await expect(view.getByRole("button", { name: "按交办规则" })).toBeVisible();
    await view.getByRole("textbox", { name: "适合做什么" }).fill("核对文案");
    await view.getByRole("textbox", { name: "提示词" }).fill("只列问题。");
    await expect(view.getByText("已有同名的搭档")).toBeVisible();
    await expect(save).toBeDisabled();

    // 别的设备刚好抢先存了同名的：让下一次保存在 daemon 那边撞名。
    await view.getByRole("textbox", { name: "名称" }).fill("文案校对");
    await expect(view.getByText("已有同名的搭档")).toHaveCount(0);
    await page.evaluate(() => {
      const { stringify } = JSON;
      JSON.stringify = (value, ...rest: []) => {
        if (value?.command?.type !== "SavePartner") return stringify(value, ...rest);
        JSON.stringify = stringify;
        return stringify({ ...value, command: { ...value.command, partner: { ...value.command.partner, name: "代码审查" } } });
      };
    });
    await save.click();
    await expect(view.getByRole("alert")).toContainText("没能保存，你写的内容还在：已有同名的搭档");
    await expect(view.getByRole("textbox", { name: "提示词" })).toHaveValue("只列问题。");
    await expect(view.getByRole("textbox", { name: "适合做什么" })).toHaveValue("核对文案");

    await expect(view.getByRole("textbox", { name: "名称" })).toHaveValue("文案校对");
    await save.click();
    await expect(partners(page)).toHaveCount(4);
    await expect(partners(page).last()).toContainText(/文案校对核对文案Opus 5\.6 · Medium/);
    await expect(view.getByRole("button", { name: "新建", exact: true })).toBeFocused();
  });
});

test("模拟 daemon · 没保存就离开会提示，点回去或重新打开内容都在，可以放弃", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openPartners(page);
    const view = settings(page);
    const prompt = view.getByRole("textbox", { name: "提示词" });
    const notice = page.getByText("搭档还没保存");
    // 没改过就离开，不提示。
    await partners(page).first().getByRole("button").click();
    const saved = await prompt.inputValue();
    await page.keyboard.press("Escape");
    await expect(partners(page)).toHaveCount(3);
    await expect(notice).toHaveCount(0);

    // 改到一半换到别的设置，点“回去”接着改。
    await partners(page).first().getByRole("button").click();
    await prompt.fill("写到一半");
    await page.getByRole("group", { name: "设置分类" }).getByRole("button", { name: "通用", exact: true }).click();
    await expect(notice).toBeVisible();
    await page.getByRole("button", { name: "回去", exact: true }).click();
    await expect(prompt).toHaveValue("写到一半");
    await view.getByRole("button", { name: "放弃修改" }).click();
    await expect(prompt).toHaveValue(saved);

    // 新建的同样留着，保存后不再提示。
    await page.keyboard.press("Escape");
    await view.getByRole("button", { name: "新建", exact: true }).click();
    await view.getByRole("textbox", { name: "名称" }).fill("没填完");
    await page.keyboard.press("Escape");
    await expect(notice).toBeVisible();
    await view.getByRole("button", { name: "新建", exact: true }).click();
    await expect(view.getByRole("textbox", { name: "名称" })).toHaveValue("没填完");

    // 重新启动后仍在。
    await page.reload();
    await openPartners(page);
    await view.getByRole("button", { name: "新建", exact: true }).click();
    await expect(view.getByRole("textbox", { name: "名称" })).toHaveValue("没填完");
    await view.getByRole("button", { name: "放弃修改" }).click();
    await page.keyboard.press("Escape");

    // 点了保存没等结果就离开：保存成功后不再留草稿，也不再提示。
    await partners(page).first().getByRole("button").click();
    await prompt.fill("改好了");
    await view.getByRole("button", { name: "保存" }).evaluate((save: HTMLElement) => {
      save.click();
      [...document.querySelectorAll<HTMLElement>('[role="group"][aria-label="设置分类"] button')].find((item) => item.textContent === "通用")!.click();
    });
    await expect(notice).toHaveCount(0);
    await page.getByRole("group", { name: "设置分类" }).getByRole("button", { name: "搭档", exact: true }).click();
    await partners(page).first().getByRole("button").click();
    await expect(prompt).toHaveValue("改好了");
    await expect(view.getByRole("button", { name: "放弃修改" })).toHaveCount(0);
  });
});

test("模拟 daemon · 删除搭档先确认，全部删掉后是空状态，不支持的电脑说明要更新", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await openPartners(page);
    const view = settings(page);
    const confirm = page.getByRole("dialog", { name: /^删除搭档/ });
    await partners(page).first().getByRole("button").click();
    await view.getByRole("button", { name: "删除" }).click();
    await expect(confirm).toContainText("已经派出的活不受影响。");
    await confirm.getByRole("button", { name: "取消" }).click();
    await expect(view.getByRole("textbox", { name: "名称" })).toHaveValue("代码审查");
    await page.keyboard.press("Escape");
    for (const left of [2, 1, 0]) {
      await partners(page).first().getByRole("button").click();
      await view.getByRole("button", { name: "删除" }).click();
      await confirm.getByRole("button", { name: "删除" }).click();
      await expect(partners(page)).toHaveCount(left);
    }
    await expect(view.getByText(/^还没有搭档/)).toBeVisible();
    await expect(view.getByRole("button", { name: "新建搭档" })).toBeVisible();

    await page.getByRole("combobox", { name: "设置哪台电脑" }).click();
    await page.getByRole("option", { name: "MacBook" }).click();
    await expect(view.getByText(/还不支持这项设置/)).toBeVisible();

    // 已经派出的活仍写着原来的名字。
    await page.keyboard.press("Escape");
    await openFromSearch(page, "并行跑基准");
    const card = page.getByRole("button", { name: "交给搭档「代码审查」 · Codex" });
    await expect(card).toContainText("审查基准脚本的改动");
    await card.click();
    await expect(page.locator("header").getByText("审查基准脚本")).toBeVisible();
    await page.locator("header").getByRole("button", { name: "对话概览" }).click();
    await expect(page.getByRole("region", { name: "对话信息" })).toContainText("代码审查");
  });
});

test("模拟 daemon · @ 搭档：和对话一起查找，选中后随消息发出，对方不支持时不列出", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const input = page.getByRole("textbox", { name: "消息" });
    const menu = page.getByRole("listbox", { name: "@ 搭档、对话或文件" });
    const group = menu.getByRole("group", { name: "搭档", exact: true });
    // 选中后下一帧才放好光标，等过这一帧再接着打字。
    const type = async (text: string) => {
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await input.pressSequentially(text);
    };
    const picked = page.getByRole("button", { name: "移除引用 代码审查" });
    await expect(input).toBeFocused();
    await input.pressSequentially("改完让 @");
    await expect(menu.getByRole("group").first()).toHaveAccessibleName("搭档");
    await expect(menu.getByRole("group", { name: "对话", exact: true })).toBeVisible();
    await expect(group.getByRole("option")).toHaveText([/代码审查只读审查改动，找出会出错的地方GPT 6\.3 Astra · High/, /界面开发.*Opus 5\.6 · Medium/, /查资料Haiku 5\.5/]);
    await input.pressSequentially("代码");
    await expect(group.getByRole("option")).toHaveCount(1);
    await input.press("Enter");
    await expect(input).toHaveValue("改完让 @代码审查 ");
    await expect(menu).toBeHidden();
    await expect(picked).toBeVisible();

    // 选过的不再列出。名字删掉一个字就不再带上。
    await type("和 @");
    await expect(group.getByRole("option")).toHaveCount(2);
    await input.fill("改完让 @代码审 ");
    await expect(picked).toHaveCount(0);

    await input.fill("改完让 @代码");
    await input.press("Enter");
    await expect(input).toHaveValue("改完让 @代码审查 ");
    await type("看一遍");
    await input.press("Enter");
    await expect(page.locator("[data-partner]")).toHaveText("@代码审查");
    await expect(page.getByRole("main")).toContainText("改完让 @代码审查 看一遍");

    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await page.getByRole("button", { name: "电脑：本机" }).click();
    await page.getByRole("menuitemradio", { name: /MacBook/ }).click();
    await input.fill("@");
    await expect(menu.getByRole("group", { name: "对话", exact: true })).toBeVisible();
    await expect(group).toHaveCount(0);
  });
});

test("模拟 daemon · 话题派给搭档的任务列在 Domo 的概览里，写明来自哪个话题", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("navigation").locator("[data-session-id]").filter({ hasText: "Domo：官网改版" }).first().click();
    await page.locator("header").getByRole("button", { name: "对话概览" }).click();
    const tasks = page.getByRole("region", { name: "一起做的任务" });
    const topic = tasks.getByRole("group", { name: "来自话题“截图放哪些”" });
    await expect(topic.getByRole("button", { name: /^看五个同类产品的首页/ })).toContainText("已完成");
    await expect(topic.getByRole("button", { name: /^查首屏图片多大/ })).toContainText("已完成");
    await topic.getByRole("button", { name: "来自话题“截图放哪些”" }).click();
    await expect(page.locator("header").getByRole("heading", { name: "截图放哪些" })).toBeVisible();
    await expect(page.locator("[data-partner]")).toHaveText("@查资料");
    await page.locator("header").getByRole("button", { name: "对话设置" }).click();
    await expect(page.getByRole("dialog", { name: "对话设置" })).toContainText("目前只能交办给你在这个对话里 @ 过的搭档。");
  });
});
