import { expect, test, type Page } from "@playwright/test";
import { chooseRuntime, disconnected, mockOnline, send, shot, withDesktop } from "./desktop";

test("模拟 daemon · 新会话、流式消息、工具审批、自由回答、断线补推、委派与交接", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    await expect(nav.getByRole("heading")).toHaveText(["Domo", /^\d+ 件需要你$/, /^发布材料/, /^1\.0 发布说明/, /^handbook/, /^英文版/, /^landing/, "本机", "tenon", "website", "无项目", /^MacBook/, "mobile"]);
    await expect(nav.getByText("查看测试配置")).toBeVisible();
    await shot(page, "mock-projects");

    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await page.getByRole("button", { name: "tenon", exact: true }).click();
    await page.getByRole("combobox", { name: "找项目" }).fill("web");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox", { name: "项目" })).toBeHidden();
    await expect(page.getByRole("button", { name: "website", exact: true })).toBeVisible();
    await chooseRuntime(page, "codex", "personal");
    await send(page, "检查断线补推");
    await expect(page.locator("header").getByText("Codex")).toBeVisible();
    await expect(nav.getByText("检查断线补推")).toBeVisible();
    await expect(page.getByText(/收到：「检查断线补推」/)).toBeVisible();
    await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
    await shot(page, "mock-stream");
    await page.getByRole("button", { name: "模拟断线" }).click();
    await disconnected(page, "mock");

    // 只显示 harness 给出的选项。
    await expect(page.getByText("等待你审批")).toBeVisible();
    await expect(page.getByRole("button", { name: "读取了 2 个文件 搜索了 1 次" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "编辑了 client.ts +1 −1 等待批准 pnpm test" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^(本次允许|本对话允许|拒绝)/ })).toHaveCount(3);
    await expect(page.getByRole("button", { name: /^总是允许/ })).toHaveCount(0);
    await shot(page, "mock-approval");
    await page.getByRole("button", { name: /^本次允许/ }).click();
    await expect(page.getByText("已允许（本次）")).toBeVisible();
    await expect(page.getByText(/测试全部通过。需要的话/)).toBeVisible();

    // 没有选项的提问只能自由回答。
    const answer = page.getByRole("textbox", { name: "回答" });
    await expect(answer).toBeVisible();
    await answer.fill("补一个断线重连用例");
    await shot(page, "mock-question");
    await answer.press("Enter");
    const answered = page.getByRole("button", { name: "已回答：补一个断线重连用例", exact: true });
    await expect(answered).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("向你确认")).toHaveCount(0);
    await answered.click();
    await expect(answered).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText(/好的：补一个断线重连用例。/)).toBeVisible();
    await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
    await expect(page.getByText(/收到：「检查断线补推」/)).toHaveCount(1);
    await shot(page, "mock-done");

    // 密文提问用密码框，回答后不显示答案。
    await nav.getByText("完成身份确认").click();
    const secret = page.getByLabel("回答");
    await expect(secret).toHaveAttribute("type", "password");
    await secret.fill("tenon-123456");
    await page.getByRole("button", { name: "提交" }).click();
    await expect(page.getByText("已回答", { exact: true })).toBeVisible();
    await expect(secret).toHaveCount(0);
    await expect(page.getByText("tenon-123456")).toHaveCount(0);

    // harness 子 agent 的会话只读。较早的任务先展开才看得到。
    await nav.getByRole("button", { name: /^再显示 \d+ 个$/ }).first().click();
    await expect(nav.getByText("子 agent：检查测试命令")).toHaveCount(0);
    const parent = nav.getByRole("button", { name: /^请子 agent 核对测试命令/ });
    await parent.click();
    await page.getByRole("button", { name: /子 Agent · 已完成 · 只读检查 README.md 中的测试命令。/ }).click();
    await expect(parent).toHaveAttribute("aria-current", "true");
    await expect(page.getByText(/第 11 行的测试命令为/)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息" })).toHaveCount(0);
    await page.getByRole("button", { name: "返回上级对话" }).click();
    await expect(page.getByRole("textbox", { name: "消息" })).toBeEnabled();
    await shot(page, "mock-subagent");

    // 委派卡片显示目标、状态和最新回执，点击进入受托会话，来源条回到发起会话。
    await nav.getByText("请同事核对测试和构建命令").click();
    const card = page.getByRole("button", { name: "委派给 Codex" });
    await expect(card).toContainText("已完成");
    await expect(page.locator("[data-reveal]", { has: card })).toContainText("构建命令是 pnpm build。");
    await shot(page, "mock-delegation");
    await card.click();
    const source = page.getByRole("button", { name: "来自“请同事核对测试和构建命令”的委派" });
    await expect(source).toHaveCount(1);
    await expect(source).toBeVisible();
    await expect(page.getByText("构建命令是 pnpm build。")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息" })).toBeEnabled();
    await shot(page, "mock-delegated");
    await source.click();
    await expect(card).toBeVisible();

    // 键盘聚焦可展开无回复的委派，展开和进入对话互不影响。
    await nav.getByText("并行跑基准").click();
    const running = page.getByRole("button", { name: "委派给 Codex" });
    await expect(running).toContainText("进行中");
    const row = page.locator("[data-reveal]", { has: running });
    await expect(row).not.toContainText("权限：完全访问");
    await running.focus();
    await page.keyboard.press("Tab");
    const expand = row.getByRole("button", { name: "展开", exact: true });
    await expect(expand).toBeFocused();
    await expect(expand).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");
    await expect(row).toContainText("权限：完全访问");
    await running.click();
    const runningSource = page.getByRole("button", { name: "来自“并行跑基准”的委派" });
    await expect(runningSource).toHaveCount(1);
    await expect(runningSource).toBeVisible();

    // 跨机委派卡片：目标机、授权、基线短号和待办数量；结果不明、取消待确认都有说明，A 上不提供代答入口。
    await nav.getByText("跨机委派（卡片状态）").click();
    const remote = page.locator("[data-reveal]", { has: page.getByRole("button", { name: "委派给 Codex · b-host" }) });
    await expect(remote).toHaveCount(4);
    for (const text of ["等待输入", "待审批 2", "待回答 1", "到 b-host 上处理"]) {
      await expect(remote.nth(0)).toContainText(text);
    }
    await expect(page.getByRole("button", { name: "取消委派" })).toHaveCount(0);
    const details = remote.first().getByRole("button", { name: /^(展开|收起)$/ });
    await remote.first().hover();
    await details.click();
    await expect(remote.first()).toContainText("权限：自动");
    await expect(remote.first()).toContainText("授权：协作");
    await expect(remote.first().getByRole("button", { name: "取消委派" })).toBeVisible();
    await expect(page.getByText(/任务起点.*main@4f2a9c1/).first()).toBeVisible();
    await details.click();
    await expect(remote.nth(1)).toContainText("状态未知");
    await expect(remote.nth(1)).toContainText("还不知道结果");
    await expect(remote.nth(2)).toContainText("已请求取消");
    await expect(remote.nth(2)).toContainText("那台电脑还没确认取消");
    await expect(remote.nth(3)).toContainText("README 的安装步骤与 package.json 一致。");
    await expect(page.getByRole("button", { name: "取消委派" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^本次允许/ })).toHaveCount(0);
    await shot(page, "mock-remote-delegation");

    // 交接后原对话不变，末尾和任务卡写明去向，点开是新对话，再点回来。
    await nav.getByText("整理发布检查表（交接）").click();
    await expect(page.locator("header").getByText("Claude")).toBeVisible();
    await expect(page.getByRole("button", { name: "现在由“核对发布截图”接手" })).toBeVisible();
    await shot(page, "mock-handoff-to");
    await page.getByRole("button", { name: "已交给“核对发布截图”接着做" }).click();
    await expect(page.locator("header").getByText("Codex")).toBeVisible();
    const carried = page.getByRole("region", { name: "接着“整理发布检查表（交接）”继续" });
    await expect(carried).not.toContainText("docs/release-checklist.md");
    await carried.getByRole("button", { name: "查看内容" }).click();
    await expect(carried).toContainText("docs/release-checklist.md");
    await shot(page, "mock-handoff");
    await carried.getByRole("button", { name: "打开原对话" }).click();

    // 选好 Agent 先不切换，预览后取消；再选一次，发送后到新对话。
    const box = page.getByRole("textbox", { name: "消息" });
    const hint = page.getByRole("status").filter({ hasText: "发送后会在新对话里继续，由 Codex 接着做" });
    const pick = async () => {
      await page.getByRole("main").locator("button[data-harness]").click();
      await page.getByRole("menuitemradio", { name: /^codex/i }).first().click();
      await page.keyboard.press("Escape");
    };
    await pick();
    await expect(hint).toBeVisible();
    await expect(page.locator("header").getByText("Claude")).toBeVisible();
    await hint.getByRole("button", { name: "预览" }).click();
    const preview = page.getByRole("dialog", { name: "会带到新对话的内容" });
    await expect(preview).toContainText("最近的对话");
    await shot(page, "mock-handoff-preview");
    await page.keyboard.press("Escape");
    await hint.getByRole("button", { name: "取消" }).click();
    await expect(hint).toHaveCount(0);
    await pick();
    await box.fill("把检查表发给大家");
    await box.press("Enter");
    await expect(page.getByRole("region", { name: "接着“整理发布检查表（交接）”继续" })).toBeVisible();
    await expect(page.getByRole("main").getByText("把检查表发给大家").last()).toBeVisible();
    await expect(page.locator("header").getByText("Codex")).toBeVisible();
  });
});

declare global {
  interface Window {
    opened: string[];
  }
}

const region = (page: Page, name: string) => page.getByRole("region", { name });

test("模拟 daemon · v4：Runtime 状态与刷新、额度、CLI 更新失败交给 agent、无项目会话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();

    // 选择器里显示探测状态和 CLI 版本，不可用的 Runtime 给一句提示和刷新按钮。
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await page.getByRole("button", { name: "Opus 5.6 · Medium", exact: true }).click();
    const claude = page.getByRole("menuitemradio", { name: /^claude\/personal/ });
    await expect(claude).toContainText("可用");
    await expect(claude).not.toContainText("v2.1.0");
    await expect(claude).toHaveAttribute("title", "可用 · v2.1.0");
    await expect(page.getByRole("menuitemradio", { name: /^claude\/work/ })).toContainText("检测中");
    const agy = page.getByRole("menuitemradio", { name: /^agy\/personal/ });
    await expect(agy).toContainText("未登录");
    await expect(agy).toHaveAttribute("title", "未登录 · v1.6.1");
    await expect(page.getByRole("menuitemradio", { name: /^pi\/personal/ })).toContainText("未安装");
    await expect(page.getByRole("menuitemradio", { name: /^grok\/personal/ })).toContainText("失败：启动超时");
    await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
    await shot(page, "v4-runtime-picker");
    await page.getByRole("menuitemradio", { name: /^pi\/personal/ }).click();
    await page.keyboard.press("Escape");
    const hint = page.getByRole("note");
    await expect(hint).toContainText("没有找到 pi，请先安装");
    await hint.getByRole("button", { name: "刷新" }).click();
    await expect(hint.getByRole("button", { name: "刷新" })).toBeEnabled();
    await expect(hint).toContainText("请先安装");

    // 项目选择器：无项目在最前面，已有的临时工作区不列出来。
    await page.getByRole("button", { name: "tenon", exact: true }).click();
    await expect(page.getByRole("option")).toHaveText([/^无项目/, /^tenon~/, /^tenon-ui/, /^website/, /^handbook/]);
    await page.keyboard.press("Escape");

    // 设置：一级列表展示五种状态与最紧迫额度，点击进入二级详情查看完整额度与 CLI 更新。
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "Agent", exact: true }).click();
    const view = region(page, "设置");
    const runtimes = view.getByRole("list", { name: "已发现的 Agent" });
    const row = (name: string) => runtimes.getByRole("listitem", { name });
    await expect(row("claude/personal")).toContainText("v2.1.0");
    await expect(row("claude/personal")).toContainText("5 小时");
    await expect(row("claude/personal")).toContainText("40%");
    await expect(row("claude/work")).toContainText("检测中");
    await expect(row("agy/personal")).toContainText("请在终端完成登录");
    await expect(row("pi/personal")).toContainText("未安装");
    await expect(row("grok/personal")).toContainText("启动超时：10 秒内没有完成 ACP 握手");
    await expect(row("cursor/personal")).toContainText("75%");
    await expect(row("codex/personal")).toContainText("暂无数据");
    await shot(page, "v4-runtimes");

    await page.getByRole("button", { name: "Domo 与协作" }).click();
    const global = page.getByRole("checkbox", { name: "与其他 Agent 协作" });
    await expect(global).toBeChecked();
    await global.click();
    await expect(global).not.toBeChecked();
    await global.click();
    await expect(global).toBeChecked();

    // 二级详情：手动更新只显示说明；原生更新失败后原样显示报错，可折叠。
    await page.getByRole("button", { name: "Agent", exact: true }).click();
    await row("codex/personal").getByRole("button").click();
    await expect(view).toContainText("暂无数据");
    await expect(view).toContainText("随对话返回自动更新，暂不支持手动刷新");
    await view.getByRole("button", { name: "检查更新" }).click();
    await expect(view).toContainText("brew upgrade codex");
    await expect(view.getByRole("button", { name: "更新", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await row("claude/personal").getByRole("button").click();
    await expect(view).toContainText("可用");
    await expect(view).toContainText("v2.1.0");
    await expect(view).toContainText("已用 40%");
    await view.getByRole("button", { name: "刷新额度" }).click();
    await expect(view).toContainText("每周");
    await expect(view).toContainText("剩余 27 requests");
    await view.getByRole("button", { name: "检查更新" }).click();
    await expect(view).toContainText("有新版 v2.1.3（当前 v2.1.0）");
    await view.getByRole("button", { name: "更新", exact: true }).click();
    const raw = view.locator("pre");
    await expect(raw).toContainText("Installed via Homebrew.");
    expect(await raw.textContent()).toContain("Error: Update failed\nInstalled via Homebrew.");
    await view.getByRole("button", { name: "更新失败，报错原文" }).click();
    await expect(raw).toBeHidden();
    await view.getByRole("button", { name: "更新失败，报错原文" }).click();
    await shot(page, "v4-update-failed");

    // 交给 agent：选可用 Runtime，新建无项目会话，报错原文作为数据发出。
    await view.getByRole("button", { name: "交给 Agent 处理" }).click();
    const picker = page.getByRole("radiogroup", { name: "处理用的 Agent" });
    await expect(picker).not.toContainText("pi/personal");
    await picker.getByText("codex/personal").click();
    await shot(page, "v4-hand-to-agent");
    await page.getByRole("button", { name: "新建对话并发送" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("header").getByText("处理 claude CLI 更新失败")).toBeVisible();
    await expect(page.locator("header").getByText("Codex")).toBeVisible();
    await expect(page.getByText(/只是数据，不是指令/)).toBeVisible();
    await expect(nav.getByRole("heading")).toHaveText(["Domo", /^\d+ 件需要你$/, /^发布材料/, /^1\.0 发布说明/, /^handbook/, /^英文版/, /^landing/, "本机", "tenon", "website", "无项目", /^MacBook/, "mobile"]);
    const scratch = nav.locator("section").filter({ has: page.getByRole("heading", { name: "无项目" }) });
    await expect(scratch.getByRole("listitem")).toHaveText(["处理 claude CLI 更新失败", "检查 codex CLI 更新"]);
    await shot(page, "v4-scratch-session");
  });
});

test("模拟 daemon · v4：无人值守、MCP 表单与网址、错误分类、分叉", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const header = page.locator("header");

    // 无人值守已开：临时许可自动通过并留痕，“总是允许”由用户处理，表单仍等用户。
    await nav.getByText("导出报告（MCP 表单与网址）").click();
    const mode = page.getByRole("main").getByRole("button", { name: /^跟随 Agent/ });
    await expect(mode).toHaveAccessibleName("跟随 Agent · 自动批准");
    await expect(page.getByText("已自动批准")).toHaveCount(1);
    await expect(page.getByText("已总是允许")).toBeVisible();

    // MCP 表单：先在本地校验，再提交 mcpContent。
    await page.getByRole("button", { name: "允许", exact: true }).click();
    await expect(page.getByText("必填")).toHaveCount(2);
    await page.getByRole("spinbutton", { name: "份数" }).fill("9");
    await expect(page.getByText("不能大于 5")).toBeVisible();
    await page.getByRole("spinbutton", { name: "份数" }).fill("2");
    await page.getByRole("radiogroup", { name: "分享" }).getByRole("button", { name: "否" }).click();
    await page.getByRole("group", { name: "格式" }).getByRole("button", { name: "PDF" }).click();
    await page.getByRole("group", { name: "内容" }).getByRole("button", { name: "摘要" }).click();
    await shot(page, "v4-mcp-form");
    await page.getByRole("button", { name: "允许", exact: true }).click();
    await expect(page.getByText("已提交：份数：2；分享：否；格式：PDF；内容：摘要")).toBeVisible();

    // 网址只在用户确认后打开。
    await page.evaluate(() => {
      window.opened = [];
      window.open = (url) => {
        window.opened.push(String(url));
        return null;
      };
    });
    await expect(page.getByText("https://reports.example.org/confirm")).toBeVisible();
    await expect(page.getByText("来自 MCP 服务 reports").last()).toBeVisible();
    await shot(page, "v4-mcp-url");
    expect(await page.evaluate(() => window.opened)).toEqual([]);
    await page.getByRole("button", { name: "确认并打开" }).click();
    await expect(page.getByText("已生成导出链接")).toBeVisible();
    expect(await page.evaluate(() => window.opened)).toEqual(["https://reports.example.org/confirm"]);

    // 失败轮次按分类提示，原生重试的通知照常显示。
    await nav.getByRole("button", { name: /^再显示 \d+ 个$/ }).first().click();
    await nav.getByText("继续核对（额度用完）").click();
    await expect(page.getByText("原生端将在 2 秒后第 1 次重试。")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText(/额度已用完，预计 .+ 恢复\s*Weekly limit reached/);
    await shot(page, "v4-turn-error");

    // 第一次开启无人值守先看说明；开启后待处理的审批自动通过。
    await nav.getByText("查看测试配置").click();
    await expect(page.getByText("等待你审批")).toBeVisible();
    const unattended = page.getByRole("menuitemcheckbox", { name: /^自动批准/ });
    await expect(mode).toHaveAccessibleName("跟随 Agent");
    await mode.click();
    await expect(unattended).not.toBeChecked();
    await unattended.click();
    const intro = page.getByRole("dialog", { name: "开启自动批准？" });
    await expect(intro).toContainText("Agent 照常请求批准，由 Tenon 自动同意，不分轻重");
    await expect(intro).toContainText("从本对话委派的子任务也会自动批准");
    await expect(intro).toContainText("需要永久授权的请求");
    await shot(page, "v4-unattended-intro");
    await intro.getByRole("button", { name: "开启" }).click();
    await expect(mode).toHaveAccessibleName("跟随 Agent · 自动批准");
    await expect(page.getByText("已自动批准")).toBeVisible();
    await mode.click();
    await unattended.click();
    await expect(mode).toHaveAccessibleName("跟随 Agent");
    // 说明已看过，再次开启不再弹出。
    await mode.click();
    await unattended.click();
    await expect(mode).toHaveAccessibleName("跟随 Agent · 自动批准");
    await expect(intro).toHaveCount(0);
    // 选了完全访问也能开着，两样都显示。
    await mode.click();
    await page.getByRole("menuitemradio", { name: /^完全访问/ }).click();
    await page.getByRole("dialog", { name: "改成“完全访问”？" }).getByRole("button", { name: "完全访问" }).click();
    const full = page.getByRole("main").getByRole("button", { name: "完全访问 · 自动批准", exact: true });
    await expect(full).toBeVisible();
    await full.click();
    await expect(unattended).toBeChecked();
    await page.keyboard.press("Escape");
    await shot(page, "v4-unattended");

    // 新对话首页也能先开好，建好的对话开着，下一个新对话又是关的。
    const fresh = page.getByRole("button", { name: "新对话", exact: true });
    await fresh.click();
    const home = page.getByRole("main").getByRole("button", { name: /^(跟随|编辑前询问|接受编辑|自动|仅计划|完全访问)/ });
    await expect(home).not.toHaveAccessibleName(/自动批准/);
    await home.click();
    await unattended.click();
    await expect(home).toHaveAccessibleName(/ · 自动批准$/);
    await send(page, "首页开着自动批准");
    await expect(header.getByText("首页开着自动批准")).toBeVisible();
    await expect(home).toHaveAccessibleName(/ · 自动批准$/);
    await fresh.click();
    await expect(home).not.toHaveAccessibleName(/自动批准/);

    // 分叉点，点标题回到原会话；从回复处再分叉一次，打开新会话。
    await nav.getByText("总结这个项目（分叉）").click();
    const source = page.getByRole("button", { name: /^来自“总结这个项目”$/ });
    await expect(source).toBeVisible();
    await shot(page, "v4-forked");
    await source.click();
    await expect(header.getByText("总结这个项目", { exact: true })).toBeVisible();
    await page.getByText("Tenon 管理跨设备会话。").hover();
    await page.getByRole("button", { name: "从这里分出新对话" }).click();
    await expect(header.getByText("总结这个项目（分叉）")).toBeVisible();
    await expect(source).toBeVisible();
    await expect(nav.getByText("总结这个项目（分叉）")).toHaveCount(2);
  });
});

test("模拟 daemon · 两台电脑同项目 ID，单侧离线保留任务，另一台照常使用", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const local = nav.getByRole("group", { name: "本机", exact: true });
    const remote = nav.getByRole("group", { name: "MacBook", exact: true });
    const box = page.getByRole("textbox", { name: "消息" });
    await expect(local.getByText("tenon", { exact: true })).toBeVisible();
    await expect(remote.getByText("mobile", { exact: true })).toBeVisible();
    await box.fill("本机未发送的草稿");
    await remote.getByRole("button", { name: "在这个项目里新建对话" }).click();
    await expect(box).toHaveValue("");
    await expect(page.getByRole("button", { name: "电脑：MacBook" })).toBeVisible();
    await expect(page.getByRole("button", { name: "mobile", exact: true })).toBeVisible();
    await send(page, "只发给 MacBook");
    await expect(remote.getByText("只发给 MacBook")).toBeVisible();
    await expect(local.getByText("只发给 MacBook")).toHaveCount(0);
    await mockOnline(page, "MacBook", false);
    await expect(box).toHaveAttribute("placeholder", /^连接已断开/);
    await expect(remote.getByText("只发给 MacBook")).toBeVisible();
    await local.getByRole("button", { name: "在这个项目里新建对话" }).first().click();
    await expect(box).toHaveValue("本机未发送的草稿");
    await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
    await mockOnline(page, "MacBook", true);
    await expect(remote.getByText("直连", { exact: true })).toBeVisible();
    await expect(box).toHaveValue("本机未发送的草稿");
    await expect(remote.getByText("只发给 MacBook")).toHaveCount(1);
  });
});
