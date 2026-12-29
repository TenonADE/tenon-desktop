import { expect, test, type Locator, type Page } from "@playwright/test";
import { send, shot, showActivity, withDesktop } from "./desktop";

const feed = (page: Page) => page.locator(".tn-feed > *");
const fromEnd = (page: Page) => feed(page).evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
const top = async (target: Locator) => Math.round((await target.boundingBox())!.y);
const open = (page: Page, title: string) => page.getByRole("navigation").getByText(title, { exact: true }).click();
/** 侧栏每个项目先显示 5 条，较早的任务要展开才点得到。 */
const showOlder = (page: Page) => page.getByRole("navigation").getByRole("button", { name: /^再显示 \d+ 个$/ }).first().click();
test("后台任务出现、展开、停止单项直到消失", async () => {
  await withDesktop("mock", async start => {
    const page = await start();
    await send(page, "后台构建");
    const heading = page.getByRole("button", { name: "2 项在后台运行" });
    await heading.click();
    await expect(page.getByTitle("pnpm build", { exact: true })).toBeVisible();
    const stop = page.getByRole("button", { name: "停止 构建桌面端" });
    await stop.click();
    await expect(stop).toBeDisabled();
    await expect(page.getByText("正在停止", { exact: true })).toBeVisible();
    await expect(heading).toHaveCount(0);
    await expect(stop).toHaveCount(0);
    await page.getByRole("button", { name: "停止 等待构建结果" }).click();
    await expect(page.getByText("等待构建结果", { exact: true })).toHaveCount(0);
  });
});

test("后台任务停止失败后显示原因，恢复单项按钮", async () => {
  await withDesktop("mock", async start => {
    const page = await start();
    await send(page, "后台构建停止失败");
    await page.getByRole("button", { name: "2 项在后台运行" }).click();
    const stop = page.getByRole("button", { name: "停止 构建桌面端" });
    await stop.click();
    await expect(page.getByText(/终端没有确认停止/)).toBeVisible();
    await expect(stop).toBeEnabled();
    await expect(page.getByText("正在停止", { exact: true })).toHaveCount(0);
  });
});

test("任务过程 · 子 Agent 完成后独立保留，按名称进入子对话", async () => {
  await withDesktop("mock", async start => {
    const page = await start();
    await send(page, "核对各项界面改动");
    const result = feed(page).getByRole("button", { name: /panels/ });
    await expect(result).toBeVisible();
    await expect(result).toContainText("24 个工具 · 5 分 26 秒");
    await expect(feed(page).locator("[data-subagent]")).toHaveCount(7);
    await expect(feed(page).getByRole("button", { name: /终端保留阅读底色/ })).not.toContainText("个工具");
    await expect(feed(page)).not.toContainText("Original subtask");
    await result.click();
    await expect(page.getByRole("heading", { name: "panels", exact: true })).toBeVisible();
    await expect(feed(page).getByText("左右侧栏底色已对齐", { exact: true })).toBeVisible();
    const nav = page.getByRole("navigation");
    await expect(nav.getByText("左右侧栏底色已对齐")).toHaveCount(0);
    await expect(nav.locator('[aria-current="true"]')).toContainText("核对各项界面改动");
    await page.getByRole("button", { name: "返回上级对话" }).click();
    await expect(result).toBeVisible();
  });
});

test("原生子 Agent 的审批共用所属对话一行，处理时仍送到实际子会话", async () => {
  await withDesktop("mock", async start => {
    const page = await start();
    const nav = page.getByRole("navigation");
    const title = "并行检查两个目录";
    await send(page, title);
    const dock = page.getByRole("group", { name: "等你确认" });
    await expect(dock).toContainText("第 1 件，共 2 件");
    const cards = feed(page).locator("[data-subagent]");
    await expect(feed(page).locator('[data-subagent="running"]')).toHaveCount(2);
    const order = await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute("title")));
    await showActivity(page);
    const needs = nav.getByRole("region", { name: "需要你", exact: true });
    const row = needs.locator("[data-session-id]").filter({ hasText: title });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("2 件待办");
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(nav.getByRole("button", { name: "“并行检查两个目录”的子对话" })).toHaveCount(0);
    const request = dock.locator("pre:visible");
    const first = await request.innerText();
    await dock.getByRole("button", { name: "下一件" }).click();
    await expect(request).not.toHaveText(first);
    await row.click();
    await expect(request).toHaveText(first);
    await dock.getByRole("button", { name: "下一件" }).click();
    await dock.getByRole("button", { name: "本次允许" }).click();
    await expect(request).toHaveText(first);
    await expect(feed(page).locator('[data-subagent="completed"]')).toHaveCount(1);
    await expect(feed(page).locator('[data-subagent="running"]')).toHaveCount(1);
    await expect(row).toHaveCount(1);
    await dock.getByRole("button", { name: "拒绝", exact: true }).click();
    await expect(row).toHaveCount(0);
    await expect(feed(page).locator('[data-subagent="completed"]')).toHaveCount(2);
    expect(await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute("title")))).toEqual(order);
  });
});

/** 用真实滚轮往上翻，和用户操作一致。 */
async function wheel(page: Page, by: number) {
  await feed(page).hover();
  await page.mouse.wheel(0, by);
}

test("任务过程 · 展开记忆更新能查看写入的正文和所属项目", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await send(page, "记住左侧栏宽度");
    await expect(feed(page).getByText("已更新左侧栏偏好。")).toBeVisible();
    await feed(page).getByRole("button", { name: "更新记忆" }).click();
    const step = feed(page).locator(".tn-step");
    await step.getByRole("button", { name: "更新记忆" }).click();
    await expect(step).toContainText("desktop-sidebar-preference");
    await expect(step).toContainText("左侧栏默认和双击复位时都用 308 px");
    await expect(step).toContainText("~/Developer/tenon");
    await expect(step).not.toContainText("PluginToolResult");
    await shot(page, "memory-write");
  });
});

test("任务过程 · 工具列表能展开，错误只写原因，读对话从标题进入", async () => {
  await withDesktop("mock", async start => {
    const page = await start();
    await send(page, "查看工具结果");
    const thread = feed(page);
    await expect(thread.getByText("检查结束，消息没有发出。")).toBeVisible();
    await thread.getByRole("button", { name: /搜索记忆.*查看对话内容/ }).click();
    const steps = thread.locator(".tn-step");
    await steps.getByRole("button", { name: /搜索记忆.*版本.*6 条/ }).click();
    await expect(steps.getByText("发布前检查版本")).toHaveCount(0);
    await steps.getByRole("button", { name: "还有 1 条" }).click();
    await expect(steps.getByText("发布前检查版本")).toBeVisible();
    await steps.getByRole("button", { name: /给对话发消息.*没有发出/ }).click();
    await expect(steps.getByText("Access denied")).toBeVisible();
    await expect(thread).not.toContainText(/PluginToolResult|CommandError|省略对话原文/);
    await steps.getByRole("button", { name: /查看对话内容.*受托：核对 README 测试命令.*“README”/ }).click();
    await expect(page.getByRole("heading", { name: "受托：核对 README 测试命令" })).toBeVisible();
  });
});

test("任务过程 · 贴底展开再收起整组工具时，摘要逐帧留在原位", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await showOlder(page);
    await open(page, "整理依赖版本（长任务）");
    await expect(feed(page).getByText("p80 改完了，测试通过。")).toBeInViewport();
    await expect.poll(() => fromEnd(page)).toBe(0);
    const group = feed(page).getByRole("button", { name: /运行了 1 条命令/ }).last();
    await expect(group).toBeInViewport();
    // 也覆盖略微上翻的情况，收起后不能把这段距离吸到底。
    for (const gap of [0, 24]) {
      if (gap) await wheel(page, -gap);
      await expect.poll(() => fromEnd(page)).toBe(gap);
      const before = await top(group);
      for (const expanded of [true, false]) {
        // 等到恢复贴底后再点下一次，只比较动画前后会漏掉中途的回弹。
        const tops = await group.evaluate(async (button: HTMLButtonElement) => {
          const samples: number[] = [];
          button.click();
          const until = performance.now() + 550;
          do {
            await new Promise(requestAnimationFrame);
            samples.push(button.getBoundingClientRect().top);
          } while (performance.now() < until);
          return samples;
        });
        await expect(group).toHaveAttribute("aria-expanded", String(expanded));
        expect(Math.max(...tops.map(y => Math.abs(y - before)))).toBeLessThanOrEqual(1);
        if (expanded) expect(await fromEnd(page)).toBeGreaterThan(40);
        else expect(await fromEnd(page)).toBe(gap);
      }
    }
    // 已主动滚回底部时收起，动画末尾回复继续长高也要跟上。
    await group.click();
    await page.waitForTimeout(550);
    await page.getByRole("button", { name: /^回到底部/ }).click();
    await expect.poll(() => fromEnd(page)).toBe(0);
    await page.waitForTimeout(300);
    await group.click();
    await page.waitForTimeout(360);
    const reply = feed(page).getByText("p80 改完了，测试通过。");
    await reply.evaluate(el => el.append(document.createElement("br"), "补充一行测试结果。"));
    await page.waitForTimeout(300);
    expect(await fromEnd(page)).toBe(0);
  });
});

test("任务过程 · 步骤两级展开、改动卡、长代码块、轮次刻度、回到底部", async () => {
  await withDesktop("mock", async (start, _home, electron) => {
    const page = await start();
    const clipboard = () => electron().evaluate((app) => app.clipboard.readText());
    await showOlder(page);
    await open(page, "登录改成验证码方式");
    const bottom = page.getByRole("button", { name: /^回到底部/ });
    const code = page.locator(".tn-feed").getByText("src/auth/code-login.ts", { exact: true }).first();
    await expect(code).toBeVisible();
    await expect(bottom).toBeHidden();

    // 贴着底部时展开改动卡：点的那一行不动，之后也不会被拉回底部。
    const changes = page.getByRole("region", { name: "5 个文件有改动" });
    const more = page.getByRole("button", { name: "再显示 2 个文件" });
    const files = changes.getByRole("button", { name: /^src\// });
    await expect(files).toHaveText([/code-login\.ts\+72 −1/, /Login\.tsx\+3 −2/, /session\.ts\+1 −2/]);
    const before = await top(changes);
    // 复制、分叉整轮只有一条，排在改动卡下面。
    const copy = page.getByRole("button", { name: "复制回复" }).last();
    expect(await top(copy)).toBeGreaterThan(await top(changes) + (await changes.boundingBox())!.height);
    expect(await copy.evaluate(el => el.closest(".tn-card") === null)).toBe(true);
    await more.click();
    await expect(files).toHaveCount(5);
    await files.nth(2).click();
    await expect(page.getByText('write("remember_plain", "1");')).toBeVisible();
    await expect(bottom).toBeVisible();
    expect(Math.abs(await top(changes) - before)).toBeLessThanOrEqual(1);

    // 超过 20 行的代码块先显示 7 行，复制的是全部内容。
    const block = page.locator(".group\\/code").filter({ hasText: "export async function verify" });
    await expect(block.locator(".shiki")).toHaveCount(7);
    await block.hover();
    await block.getByRole("button", { name: "复制" }).click();
    await expect(block.getByRole("button", { name: "已复制" })).toBeVisible();
    expect((await clipboard()).split("\n")).toHaveLength(35);
    await block.getByRole("button", { name: "再显示 28 行" }).click();
    await expect(block.locator(".shiki")).toHaveCount(35);

    // 步骤：摘要不展开也看得到失败，展开后逐条列出，再展开看命令和输出。
    const steps = page.getByRole("button", { name: /^运行了 3 条命令/ });
    await expect(steps).toHaveText(/编辑了 code-login\.ts、session\.ts 及另外 3 个文件\+79 −6·1 项失败$/);
    // 图标在文字左边，每种一个，互相重叠；箭头跟在文字后面，悬停才出现。
    const icons = steps.locator("[data-tool]");
    const kinds = await icons.evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.tool));
    expect(kinds).not.toContain("think");
    expect(new Set(kinds).size).toBe(kinds.length);
    const text = steps.getByText("1 项失败", { exact: true });
    const caret = steps.locator("> svg");
    const [first, next, label, arrow] = await Promise.all([icons.first(), icons.nth(1), text, caret].map(node => node.boundingBox()));
    expect([first!.width, first!.height]).toEqual([18, 18]);
    expect(next!.x).toBeGreaterThan(first!.x);
    expect(next!.x).toBeLessThan(first!.x + first!.width);
    expect(label!.x).toBeGreaterThan(next!.x + next!.width);
    expect(arrow!.x - label!.x - label!.width).toBeCloseTo(8, 0);
    expect(await text.evaluate((el) => getComputedStyle(el).color)).toBe(await steps.evaluate((el) => getComputedStyle(el).color));
    await expect(caret).toHaveCSS("opacity", "0");
    await steps.hover();
    await expect(caret).toHaveCSS("opacity", "1");
    await steps.click();
    await expect(steps).toBeInViewport();
    const failed = page.getByRole("button", { name: /^运行了 pnpm vitest run code-login 失败$/ });
    await failed.click();
    await expect(page.getByText("expected 'expired' to be 'resend'")).toBeVisible();
    await expect(page.getByText("退出码 1", { exact: true })).toBeVisible();
    const copyRun = page.locator(".tn-step", { hasText: "code-login失败" }).getByRole("button", { name: "复制命令和输出" });
    await expect(copyRun).toHaveCount(1);
    await copyRun.click();
    await expect.poll(clipboard).toMatch(/^pnpm vitest run code-login\n\n[^]*expected 'expired' to be 'resend'/);

    // 轮次刻度：悬停列出每次说的话，点一下跳过去；切走再回来位置和展开状态都还在。
    const ticks = page.getByRole("navigation", { name: "跳到某次说的话" });
    const marks = ticks.locator("> div").first().getByRole("button");
    await expect(marks).toHaveCount(3);
    await marks.first().hover();
    await expect(ticks.getByText("可以，开始吧")).toBeVisible();
    await marks.first().click();
    await expect(marks.first()).toHaveAttribute("aria-current", "true");
    await expect(feed(page).getByText("看一下登录这块现在是怎么做的，有没有历史包袱")).toBeInViewport();
    await page.mouse.move(900, 300);
    await expect(ticks.getByText("可以，开始吧")).toHaveCount(0);

    await open(page, "准备报告");
    await expect(steps).toHaveCount(0);
    await expect(ticks).toHaveCount(0);
    await open(page, "登录改成验证码方式");
    await expect(feed(page).getByText("看一下登录这块现在是怎么做的，有没有历史包袱")).toBeInViewport();
    await marks.nth(2).click();
    await expect(failed).toHaveAttribute("aria-expanded", "true");
    await page.locator(".tn-feed").getByRole("button", { name: "收起", exact: true }).first().click();
    await expect(failed).toHaveCount(0);

    await wheel(page, -400);
    await bottom.click();
    await expect.poll(() => fromEnd(page)).toBe(0);
    await expect(bottom).toBeHidden();
    await expect(page.getByText('write("remember_plain", "1");')).toBeVisible();
  });
});

test("任务过程 · 流式时保留展开状态，往上翻不被拽回，键盘确认不误批", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await showOlder(page);
    await open(page, "登录改成验证码方式");
    await send(page, "再补两条用例");
    await expect(page.locator(".tn-feed").getByText(/^\d+ 秒$/)).toBeVisible();

    // 第一步刚出现就展开，后面的步骤继续加进来时保持展开。
    // 前面的轮次也有“读取了”，只认正在进行的这一轮。
    await page.locator(".tn-feed button[aria-expanded]").filter({ hasText: "正在" }).click();
    const listed = page.locator(".tn-step");
    await expect(listed.filter({ hasText: "搜索了" })).toBeVisible();
    await expect(page.getByRole("button", { name: "读取了 2 个文件 搜索了 1 次" })).toHaveAttribute("aria-expanded", "true");

    // 往上翻以后，新内容只提示，不改变滚动位置。
    const from = await feed(page).evaluate((el) => el.scrollTop);
    await wheel(page, -500);
    await expect.poll(() => feed(page).evaluate((el) => el.scrollTop)).toBe(from - 500);
    const bottom = page.getByRole("button", { name: "回到底部，有新内容" });
    await expect(bottom).toBeVisible();
    const dock = page.getByRole("group", { name: "等你确认" });
    await expect(dock).toContainText("在 本机 上的 tenon 里执行");
    expect(await feed(page).evaluate((el) => el.scrollTop)).toBe(from - 500);
    await bottom.click();
    await expect.poll(() => fromEnd(page)).toBe(0);

    // 卡片在输入框正上方，不盖住消息流末尾。
    const box = page.getByRole("textbox", { name: "消息" });
    const waiting = feed(page).getByText("等你确认", { exact: true });
    await expect(waiting).toBeInViewport();
    expect(await top(waiting)).toBeLessThan(await top(dock));
    expect(await top(dock)).toBeLessThan(await top(box));

    // 输入框里有字时，回车、数字和 Esc 都不能碰到审批。
    await page.waitForTimeout(400);
    await box.fill("先别");
    await box.press("Escape");
    await box.press("2");
    await expect(box).toHaveValue("先别2");
    await expect(dock).toBeVisible();
    // 连按两下：第一下发出，第二下时输入框已空，也不能批准。
    await box.press("Enter");
    await box.press("Enter");
    await expect(box).toHaveValue("");
    await page.waitForTimeout(300);
    await expect(dock).toBeVisible();
    await expect(page.getByText(/^已(允许|拒绝)/)).toHaveCount(0);

    // 空输入框里的数字多半是要打字；输入法组合时的回车也不算。
    await box.fill("");
    await box.press("2");
    await expect(box).toHaveValue("2");
    await box.fill("");
    await box.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })));
    await expect(dock.getByRole("button", { name: /^本次允许/ })).toBeEnabled();

    await box.press("Enter");
    await expect(page.getByText("已允许（本次）")).toBeVisible();
    await expect(page.getByRole("group", { name: "等你确认" }).getByRole("button", { name: /^本次允许/ })).toHaveCount(0);

    // 已经在等的审批：打开任务后焦点在卡片上，Esc 拒绝。
    await open(page, "查看测试配置");
    await expect(dock).toBeFocused();
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await expect(page.getByText("已拒绝")).toBeVisible();
    await expect(dock).toHaveCount(0);

    // Domo 派出的从它的右侧边栏打开。
    await open(page, "Domo 协调（唤醒）");
    await page.getByRole("complementary", { name: "右侧边栏" }).getByRole("button", { name: /^运行数据库迁移/ }).click();
    await expect(dock).toBeFocused();
    await page.waitForTimeout(400);
    // 数字不对应选项，回车才是“本次允许”。
    await expect(dock.locator("kbd")).toHaveText(["↵", "Esc"]);
    await page.keyboard.press("2");
    await page.keyboard.press("Enter");
    await expect(page.getByText("已允许（本次）")).toBeVisible();
  });
});

test("任务过程 · 长代码输出时不折叠，一轮结束时底部不跳，再打开才折叠", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    // 最后一段写完后逐帧记下它的位置，直到这一轮结束后又过了一会儿。
    await page.evaluate(() => {
      const seen: { top: number; running: boolean }[] = [];
      Object.assign(window, { seen });
      const step = () => {
        const last = [...document.querySelectorAll(".tn-feed p")].find((el) => el.textContent === "每一档都有上限，不会越等越久。");
        const list = document.querySelector(".tn-feed > *");
        // 刚多出一行、还没滚到底的那一帧不算。
        const settled = list && list.scrollHeight - list.scrollTop - list.clientHeight < 1;
        if (last && (settled || document.querySelector("[data-turn-stats]"))) seen.push({ top: last.getBoundingClientRect().top, running: !document.querySelector("[data-turn-stats]") });
        requestAnimationFrame(step);
      };
      step();
    });
    await send(page, "长代码");
    await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
    await expect(page.locator("[data-turn-stats]")).toBeVisible();
    await page.waitForTimeout(600);
    const seen = await page.evaluate(() => (window as unknown as { seen: { top: number; running: boolean }[] }).seen);
    const running = seen.filter((frame) => frame.running);
    expect(running.length).toBeGreaterThan(0);
    const tops = [running.at(-1)!, ...seen.filter((frame) => !frame.running)].map((frame) => frame.top);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    expect(await fromEnd(page)).toBe(0);
    const lines = page.locator(".group\\/code .shiki");
    await expect(lines).toHaveCount(44);

    await showOlder(page);
    await open(page, "登录改成验证码方式");
    await open(page, "长代码");
    await expect(lines).toHaveCount(7);
  });
});

test("任务过程 · 失败只说一次原因，中断过的一轮在历史里仍看得出", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await page.getByRole("button", { name: "新对话", exact: true }).click();
    await send(page, "模拟出错");
    await expect(page.getByRole("alert")).toContainText("这一轮失败了");
    await expect(page.getByRole("alert").getByText("模拟出错", { exact: true })).toHaveCount(1);
    await expect(feed(page).getByText("模拟出错", { exact: true })).toHaveCount(2);
    await send(page, "跑一次完整构建");
    await expect(feed(page).getByText(/^正在运行 pnpm build/).first()).toBeVisible();
    await page.getByRole("button", { name: "停止" }).click();
    await expect(feed(page).getByText("已中断", { exact: true })).toBeVisible();
    await send(page, "再看一眼");
    await expect(feed(page).getByText("再看一眼", { exact: true })).toBeVisible();
    await expect(feed(page).getByText("已中断", { exact: true })).toHaveCount(1);
    await expect(feed(page).getByText("这一轮失败了")).toHaveCount(1);
  });
});
