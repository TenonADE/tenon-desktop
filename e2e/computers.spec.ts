import { expect, test, type Page } from "@playwright/test";
import { chooseOption, mockOnline, openAddComputer, shot, withDesktop } from "./desktop";

const nav = (page: Page) => page.getByRole("navigation").first();
const computer = (page: Page, name: string) => nav(page).getByRole("group", { name, exact: true });
const INVITE = "tenon://pair?v=1&id=studio&pk=2J47rXlDfb7Z-ENBgwT0YP8Fx_6B_kqVd6gEy5Nn_2Y&secret=AAECAwQFBgcICQoLDA0ODw&addr=127.0.0.1%3A43127";

async function openSettings(page: Page, section: string) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("region", { name: "设置", exact: true });
  await page.getByRole("group", { name: "设置分类" }).getByRole("button", { name: section, exact: true }).click();
  return settings;
}

test("模拟 daemon · 在其他电脑上逐级选文件夹添加项目", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await computer(page, "MacBook").getByRole("button", { name: "MacBook", exact: true }).hover();
    await page.getByRole("button", { name: "在 MacBook 上添加项目" }).click();
    const dialog = page.getByRole("dialog", { name: "在 MacBook 上添加项目" });
    const path = dialog.getByLabel("当前文件夹");
    await expect(path).toHaveText("/Users/demo");
    await expect(dialog.getByRole("listitem").filter({ hasText: "Git 仓库" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "上一级" }).click();
    await expect(path).toHaveText("/Users");
    await dialog.getByRole("button", { name: "demo" }).click();
    await dialog.getByRole("button", { name: "Developer" }).click();
    await expect(dialog.getByRole("listitem").filter({ hasText: "Git 仓库" })).toHaveCount(2);
    await shot(page, "computers-directory");
    await dialog.getByRole("button", { name: /^website/ }).click();
    await expect(path).toHaveText("/Users/demo/Developer/website");
    await expect(dialog.getByText("里面没有文件夹")).toBeVisible();

    await dialog.getByRole("button", { name: "添加这个文件夹" }).click();
    await expect(dialog).toBeHidden();
    await expect(computer(page, "MacBook").getByRole("heading", { name: "项目 website" })).toBeVisible();
    // 直接开始那台电脑上的新任务。
    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: "website", exact: true })).toBeVisible();
    await expect(main.getByRole("button", { name: /MacBook/ })).toBeVisible();
  });
});

test("模拟 daemon · 新任务换电脑，项目和 Agent 跟着换，写好的话带过去，离线的不能选", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const main = page.getByRole("main");
    await expect(computer(page, "MacBook")).toBeVisible();
    await expect(main.getByRole("button", { name: "Opus 5.6 · Medium", exact: true })).toBeVisible();
    const box = page.getByRole("textbox", { name: "消息" });
    await box.fill("跑一遍真机测试");
    await main.getByRole("button", { name: "电脑：本机" }).click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await expect(main.getByRole("button", { name: "mobile", exact: true })).toBeVisible();
    await expect(main.getByRole("button", { name: "GPT 6.3 Astra · Medium", exact: true })).toBeVisible();
    await expect(box).toHaveText("跑一遍真机测试");
    await shot(page, "computers-composer");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(computer(page, "MacBook").getByRole("button", { name: /^跑一遍真机测试/ }).first()).toBeVisible();

    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await main.getByRole("button", { name: "电脑：MacBook" }).click();
    await page.getByRole("menuitemradio", { name: "本机" }).click();
    await expect(main.getByRole("button", { name: "tenon", exact: true })).toBeVisible();
    await expect(box).toHaveText("");

    // 选了“无项目”也一起带过去，不替用户选一个项目。
    await main.getByRole("button", { name: "tenon", exact: true }).click();
    await page.getByRole("dialog", { name: "项目" }).getByRole("option", { name: /^无项目/ }).click();
    await box.fill("想三个周末去处");
    await main.getByRole("button", { name: "电脑：本机" }).click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await expect(box).toHaveText("想三个周末去处");
    await expect(main.getByRole("button", { name: "无项目", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await expect(page.locator("header")).toContainText("想三个周末去处");
    await expect(page.locator("header")).toContainText("无项目");
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await main.getByRole("button", { name: "电脑：MacBook" }).click();
    await page.getByRole("menuitemradio", { name: "本机" }).click();

    await mockOnline(page, "MacBook", false);
    await main.getByRole("button", { name: "电脑：本机" }).click();
    await expect(page.getByRole("menuitemradio", { name: /MacBook/ })).toHaveAttribute("aria-disabled", "true");
  });
});

test("模拟 daemon · 电脑与连接：开关、邀请、撤销访问，添加和移除电脑", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const settings = await openSettings(page, "电脑与连接");
    const allow = settings.getByRole("checkbox", { name: "允许其他设备通过局域网连接这台" });
    await expect(allow).not.toBeChecked();
    await expect(settings.getByRole("img", { name: "配对二维码" })).toHaveCount(0);
    const away = settings.getByRole("region", { name: "跨网连接" });
    const assist = away.getByRole("checkbox", { name: "官方辅助直连" });
    await expect(assist).not.toBeChecked();
    await assist.click();
    await expect(assist).toBeChecked();
    await expect(away.getByText(/还没有支持此方式的已配对设备/)).toBeVisible();
    await expect(allow).not.toBeChecked();
    await expect(away.getByRole("checkbox", { name: /通过中继/ })).not.toBeChecked();
    await shot(page, "computers-assist");
    await assist.click();
    await expect(assist).not.toBeChecked();
    await away.getByRole("button", { name: "查看安装步骤" }).click();
    await expect(away.getByRole("link", { name: "在电脑下载安装" })).toHaveAttribute("href", "https://tailscale.com/download");
    await expect(allow).not.toBeChecked();
    await away.getByRole("button", { name: "完成" }).click();
    await settings.getByRole("button", { name: "开启并生成邀请" }).click();
    await expect(allow).toBeChecked();
    await expect(settings.getByText(/连接是单向的/)).toBeVisible();
    await expect(settings.getByRole("img", { name: "配对二维码" })).toBeVisible();
    await expect(settings.getByText(/二维码和链接共用同一份邀请/)).toBeVisible();
    await expect(settings.getByLabel("生成的配对链接")).toHaveValue(/^tenon:\/\/pair\?/);
    const invite = new URL(await settings.getByLabel("生成的配对链接").inputValue());
    expect(invite.searchParams.get("relay")).toBe("wss://relay.tenon.fans");
    await expect(settings.getByText(/\d:\d\d 后过期/)).toBeVisible();
    await expect(settings.getByRole("button", { name: "复制链接" })).toBeEnabled();
    await shot(page, "computers-network");
    await allow.click();
    await expect(settings.getByLabel("生成的配对链接")).toHaveCount(0);
    await allow.click();
    await away.getByRole("button", { name: "查看安装步骤" }).click();
    await away.getByRole("button", { name: "刷新" }).click();
    await expect(away.getByText(/尚未检测到这台电脑的 Tailscale 地址/)).toBeVisible();
    await shot(page, "computers-away");
    await allow.click();

    await settings.getByRole("button", { name: "撤销 Demo tablet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "撤销" }).click();
    await expect(settings.getByText("还没有设备能访问这台。")).toBeVisible();

    // 从“远程连接”添加，格式不对时留在弹窗里。
    await openAddComputer(page);
    const dialog = page.getByRole("dialog", { name: "添加电脑" });
    await dialog.getByLabel("配对链接").fill("invalid");
    await dialog.getByRole("button", { name: "配对并连接" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("配对链接格式无效");
    await dialog.getByLabel("配对链接").fill(INVITE);
    await dialog.getByRole("button", { name: "配对并连接" }).click();
    await expect(dialog).toBeHidden();
    const connected = settings.getByRole("region", { name: "已连接的电脑" });
    await expect(connected.getByRole("listitem")).toHaveCount(2);
    // 回到任务能看到它，再到设置里移除。
    await page.keyboard.press("Escape");
    await expect(computer(page, "studio")).toContainText("直连");
    await openSettings(page, "电脑与连接");
    await connected.getByRole("listitem", { name: "studio" }).getByRole("button").click();
    await settings.getByRole("button", { name: "移除 studio" }).click();
    await page.getByRole("dialog", { name: "移除 studio" }).getByRole("button", { name: "移除电脑" }).click();
    await expect(connected.getByRole("listitem")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(computer(page, "MacBook")).toBeVisible();
    await expect(computer(page, "studio")).toHaveCount(0);
  });
});

test("模拟 daemon · relay：预填域名，基础中继免密钥，完整中继验密钥，切换域名清除凭据", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const settings = await openSettings(page, "电脑与连接");
    const relay = settings.getByRole("checkbox", { name: "允许其他设备通过中继连接这台" });
    const full = settings.getByRole("checkbox", { name: "启用完整中继" });
    const url = settings.getByLabel("中继域名");
    const token = settings.getByLabel("中继密钥", { exact: true });
    const save = settings.getByRole("button", { name: "保存并开启" });
    const edit = settings.getByRole("button", { name: "设置中继" });
    await edit.click();
    await expect(url).toHaveValue("relay.tenon.fans");
    await expect(full).not.toBeChecked();
    await expect(token).toHaveCount(0);
    await url.fill("relay.example.com");
    await save.click();
    await expect(relay).toBeChecked();
    await expect(settings.getByText("基础中继", { exact: true })).toBeVisible();
    await expect(settings.getByText("wss://relay.example.com")).toBeVisible();
    await shot(page, "computers-ordinary");

    await edit.click();
    await full.click();
    await expect(token).toHaveAttribute("type", "password");
    await save.click();
    await expect(settings.getByRole("alert")).toHaveText("请填写此域名对应的中继密钥。");
    await token.fill("short");
    await save.click();
    await expect(settings.getByRole("alert")).toContainText("32 位");
    await expect(token).toHaveValue("");
    await token.fill("wrong".padEnd(32, "x"));
    await save.click();
    await expect(settings.getByText(/密钥无效，当前使用基础中继/)).toBeVisible();
    await edit.click();
    await expect(token).toHaveValue("");
    await token.scrollIntoViewIfNeeded();
    await shot(page, "computers-full-key");
    await token.fill("x".repeat(32));
    await save.click();
    await expect(settings.getByText("完整中继", { exact: true })).toBeVisible();
    const qr = settings.getByRole("img", { name: "配对二维码" });
    const generate = settings.getByRole("button", { name: "生成邀请", exact: true });
    await generate.click();
    await expect(qr).toBeVisible();
    await expect(settings.getByText(/不必在同一网络/)).toBeVisible();
    await expect(settings.getByLabel("生成的配对链接")).not.toHaveValue(/xxxxxxxx/);
    await shot(page, "computers-relay");
    await edit.click();
    await token.fill("x".repeat(32));
    await url.fill("other.example.com");
    await expect(token).toHaveValue("");
    await save.click();
    await expect(settings.getByRole("alert")).toHaveText("请填写此域名对应的中继密钥。");
    await full.click();
    await save.click();
    await expect(qr).toHaveCount(0);
    await expect(settings.getByText("基础中继", { exact: true })).toBeVisible();
    await relay.click();
    await expect(relay).not.toBeChecked();
    await relay.click();
    await expect(settings.getByText("已连接", { exact: true })).toBeVisible();
  });
});

test("模拟 daemon · 系统代理按电脑分别开关，默认打开", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(computer(page, "MacBook")).toBeVisible();
    const settings = await openSettings(page, "Agent");
    const which = page.getByRole("combobox", { name: "设置哪台电脑" });
    const proxy = settings.getByRole("checkbox", { name: "使用系统代理" });
    await expect(proxy).toBeChecked();
    await proxy.click();
    await expect(proxy).not.toBeChecked();
    await chooseOption(page, which, /^MacBook/);
    await expect(proxy).toBeChecked();
    await chooseOption(page, which, /^本机/);
    await expect(proxy).not.toBeChecked();
  });
});

test("模拟 daemon · 自动命名和输入建议按电脑分别设置", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(computer(page, "MacBook")).toBeVisible();
    const settings = await openSettings(page, "Agent");
    const which = page.getByRole("combobox", { name: "设置哪台电脑" });
    const naming = settings.getByRole("region", { name: "自动命名" });
    const suggestion = settings.getByRole("region", { name: "输入建议" });
    const mode = (name: string) => naming.getByRole("radio", { name, exact: true });

    await settings.getByRole("button", { name: /^自动命名/ }).click();
    await expect(mode("自动")).toBeChecked();
    await expect(settings.getByText("选了其他 Agent 时，首条消息的一段会发给它。")).toBeVisible();
    await mode("指定 Agent 和模型").click();
    // Grok 有模型，但不能被指定来命名。
    const chosen = naming.getByRole("button", { name: "GPT 6.2 Sol", exact: true });
    await naming.getByRole("button", { name: "Opus 5.6", exact: true }).click();
    await expect(page.getByRole("menuitemradio", { name: "grok/personal" })).toBeDisabled();
    await page.getByRole("menuitemradio", { name: "codex/personal" }).click();
    await page.getByRole("option", { name: "GPT 6.2 Sol" }).click();
    await expect(page.getByRole("slider")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(chosen).toBeVisible();
    await shot(page, "computers-naming");

    // 切换电脑后自动退回一级列表。
    await chooseOption(page, which, /^MacBook/);
    await settings.getByRole("button", { name: /^自动命名/ }).click();
    await expect(mode("自动")).toBeChecked();
    await mode("关闭").click();
    await expect(mode("关闭")).toBeChecked();
    await chooseOption(page, which, /^本机/);
    await settings.getByRole("button", { name: /^自动命名/ }).click();
    await expect(mode("指定 Agent 和模型")).toBeChecked();
    await expect(chosen).toBeVisible();

    // 两项各自保存，互不影响。
    await page.keyboard.press("Escape");
    await settings.getByRole("button", { name: /^输入建议/ }).click();
    await expect(suggestion.getByRole("radio", { name: "自动", exact: true })).toBeChecked();
    await expect(suggestion.getByText("选了其他 Agent 时，最近的对话片段会发给它。")).toBeVisible();
    await suggestion.getByRole("radio", { name: "关闭", exact: true }).click();
    await expect(suggestion.getByRole("radio", { name: "关闭", exact: true })).toBeChecked();
    await page.keyboard.press("Escape");
    await settings.getByRole("button", { name: /^自动命名/ }).click();
    await expect(mode("指定 Agent 和模型")).toBeChecked();
  });
});
