import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import type { FeedbackSubmission } from "@tenonade/protocol/feedback";
import { send, withDesktop } from "./desktop";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const form = (page: Page) => page.getByRole("dialog", { name: "反馈" });

async function openFromPalette(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox").fill("反馈");
  await page.getByRole("option", { name: "反馈", exact: true }).click();
  await expect(form(page).getByLabel("描述")).toBeVisible();
}

/** 按接口约定收下反馈的假服务。down 时直接断开连接。 */
async function feedbackServer(run: (state: { down: boolean; texts: Map<string, FeedbackSubmission>; files: Map<string, Buffer> }) => Promise<void>) {
  const state = { down: false, texts: new Map<string, FeedbackSubmission>(), files: new Map<string, Buffer>() };
  const server = createServer(async (request, response) => {
    if (state.down) return request.socket.destroy();
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const [, id, fileId] = /^\/v1\/feedback\/([^/]+)(?:\/files\/([^/]+))?$/.exec(request.url!)!;
    const listed = state.texts.get(id!)?.files?.find((file) => file.id === fileId);
    if (request.method !== "PUT" || (fileId && (!listed || Number(request.headers["content-length"]) !== listed.size || body.length !== listed.size))) {
      return response.writeHead(400).end("{}");
    }
    if (fileId) state.files.set(fileId, body);
    else if (!state.texts.has(id!)) state.texts.set(id!, JSON.parse(body.toString()));
    response.writeHead(201).end("{}");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env.TENON_FEEDBACK_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run(state);
  } finally {
    delete process.env.TENON_FEEDBACK_URL;
    server.closeAllConnections();
    server.close();
  }
}

test("反馈 · 从错误卡打开，带截图和日志提交，只显示已收到", async () => {
  await feedbackServer(async ({ texts, files }) => {
    await withDesktop("mock", async (start) => {
      const page = await start();
      await send(page, "模拟出错");
      await page.getByRole("alert").getByRole("button", { name: "反馈" }).click();
      await expect(form(page).getByRole("button", { name: "提交" })).toBeDisabled();
      await form(page).getByLabel("描述").fill("这一轮突然失败了");
      await form(page).locator('input[type="file"]').setInputFiles({ name: "截图.png", mimeType: "image/png", buffer: png });
      await expect(form(page).getByRole("img", { name: "截图.png" })).toBeVisible();
      await form(page).getByLabel("联系方式（选填）").fill("a@example.org");
      await expect(form(page).getByRole("checkbox", { name: "附带日志" })).toBeChecked();
      await form(page).getByRole("button", { name: "预览" }).click();
      const preview = page.getByRole("dialog", { name: "日志预览" });
      await expect(preview.getByRole("region", { name: "桌面端" })).toContainText("Desktop started");
      await preview.getByRole("button", { name: "关闭" }).click();
      const info = form(page).getByRole("button", { name: /^还会附带/ });
      await expect(info).toContainText("local open");
      await info.click();
      await expect(form(page).locator("dl")).toContainText("错误码other");
      await form(page).getByRole("button", { name: "提交" }).click();
      await expect(form(page).getByText("已收到，谢谢你的反馈")).toBeVisible();

      const [body] = [...texts.values()];
      expect(texts.size).toBe(1);
      expect(body).toMatchObject({ text: "这一轮突然失败了", contact: "a@example.org", client: { platform: "macos" }, context: { page: "session", errorCode: "other" } });
      expect(body!.files!.map(({ kind, name }) => [kind, name])).toEqual([["image", "截图.png"], ["log", "desktop.jsonl.gz"]]);
      const [image, log] = body!.files!;
      expect(files.get(image!.id)).toEqual(png);
      expect(gunzipSync(files.get(log!.id)!).toString()).toContain("Desktop started");

      // 再打开是一份空的表单，从设置和命令面板也能进。
      await form(page).getByRole("button", { name: "关闭" }).last().click();
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("group", { name: "设置分类" }).getByRole("button", { name: "反馈" }).click();
      await expect(form(page).getByLabel("描述")).toHaveValue("");
      await page.keyboard.press("Escape");
      await expect(form(page)).toHaveCount(0);
      await openFromPalette(page);
    });
  });
});

test("反馈 · 连不上时草稿还在，恢复后重试只有一条；可以带其他电脑的日志", async () => {
  await feedbackServer(async (server) => {
    await withDesktop("mock", async (start) => {
      const page = await start();
      await expect(page.getByRole("textbox", { name: "消息" })).toBeFocused();
      await openFromPalette(page);
      await form(page).getByLabel("描述").fill("希望能换字体");
      await form(page).getByRole("combobox", { name: "日志来自哪台电脑" }).click();
      await page.getByRole("option", { name: /^MacBook/ }).click();
      await form(page).getByRole("button", { name: "预览" }).click();
      await expect(page.getByRole("region", { name: "后台服务" })).toContainText("Daemon started");
      await page.keyboard.press("Escape");

      server.down = true;
      await form(page).getByRole("button", { name: "提交" }).click();
      await expect(form(page).getByRole("alert")).toContainText("没连上反馈服务", { timeout: 15_000 });
      await expect(form(page).getByRole("button", { name: "只发文字" })).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(form(page)).toHaveCount(0);
      await openFromPalette(page);
      await expect(form(page).getByLabel("描述")).toHaveValue("希望能换字体");
      server.down = false;
      await form(page).getByRole("button", { name: "重试" }).click();
      await expect(form(page).getByText("已收到，谢谢你的反馈")).toBeVisible();
      expect(server.texts.size).toBe(1);
      expect([...server.texts.values()][0]!.files!.map(({ name }) => name)).toEqual(["desktop.jsonl.gz", "daemon.jsonl.gz"]);
      expect(server.files.size).toBe(2);
    });
  });
});
