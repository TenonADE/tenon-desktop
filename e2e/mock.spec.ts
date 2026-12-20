import { expect, test } from "@playwright/test";
import { chooseRuntime, disconnected, send, shot, withDesktop } from "./desktop";

test("模拟 daemon · 新会话、流式消息、工具审批、自由回答与断线补推", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const nav = page.getByRole("navigation");
    await expect(page.getByText("模拟 daemon", { exact: true })).toBeVisible();
    await expect(nav.getByRole("heading")).toHaveText(["tenon", "website"]);
    await expect(nav.getByText("查看测试配置")).toBeVisible();
    await shot(page, "mock-projects");

    await page.getByRole("button", { name: "新会话" }).click();
    await page.getByRole("button", { name: "tenon", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "website" }).click();
    await expect(page.getByRole("menu")).toBeHidden();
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
    await expect(page.getByText("3 个工具调用")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^(本次允许|本会话允许|拒绝)/ })).toHaveCount(3);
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
    await expect(page.getByText("已回答：补一个断线重连用例")).toBeVisible();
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

    // harness 子 agent 的会话只读。
    await nav.getByText("子 agent：检查测试命令").click();
    await expect(page.getByText(/第 11 行的测试命令为/)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息" })).toBeDisabled();
    await nav.getByText("请子 agent 核对测试命令").click();
    await expect(page.getByText(/子 agent · 已完成 · 只读检查 README.md 中的测试命令。/)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "消息" })).toBeEnabled();
    await shot(page, "mock-subagent");
  });
});
