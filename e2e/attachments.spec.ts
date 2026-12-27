import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockOnline, send, shot, withDesktop } from "./desktop";

const box = (page: Page) => page.getByRole("textbox", { name: "消息" });
const list = (page: Page) => page.getByRole("list", { name: "附件" });
const sendButton = (page: Page) => page.getByRole("button", { name: "发送", exact: true });

async function move(page: Page, from: string, to: string) {
  await page.getByRole("main").getByRole("button", { name: `电脑：${from}` }).click();
  await page.getByRole("menuitemradio", { name: to }).click();
}

type Source = { name: string; color?: string; text?: string };

/** 在元素上触发一次粘贴或拖放，返回是否仍交给浏览器处理。给 color 时现场画一张图片，否则是文本文件。 */
function transfer(target: Locator, type: string, files: Source[], text = "") {
  return target.evaluate(async (element, [event, sources, words]) => {
    const data = new DataTransfer();
    if (words) data.setData("text/plain", words);
    for (const file of sources) {
      let content: BlobPart = file.text ?? "";
      if (file.color) {
        const canvas = new OffscreenCanvas(320, 200);
        const context = canvas.getContext("2d")!;
        context.fillStyle = file.color;
        context.fillRect(0, 0, 320, 200);
        content = await canvas.convertToBlob();
      }
      data.items.add(new File([content], file.name, { type: file.color ? "image/png" : "text/plain" }));
    }
    const init = { bubbles: true, cancelable: true };
    return element.dispatchEvent(event === "paste" ? new ClipboardEvent(event, { ...init, clipboardData: data })
      : new DragEvent(event, { ...init, dataTransfer: data }));
  }, [type, files, text] as const);
}

test("模拟 daemon · 附件：粘贴和移除，只有附件也能发送，历史里看大图", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await expect(sendButton(page)).toBeDisabled();

    // 剪贴板同时有文字时不当附件；访达复制文件附带的文件名不算文字。
    await transfer(box(page), "paste", [{ name: "image.png", color: "red" }], "表格里的一段文字");
    await expect(list(page)).toHaveCount(0);
    await transfer(box(page), "paste", [{ name: "会议纪要.txt", text: "三点开会" }], "会议纪要.txt");
    await transfer(box(page), "paste", [{ name: "首页.png", color: "steelblue" }]);
    await transfer(box(page), "paste", [{ name: "详情.png", color: "seagreen" }]);
    await expect(list(page).getByRole("listitem")).toHaveCount(3);
    await expect(list(page).getByText("会议纪要.txt")).toBeVisible();
    await expect(list(page).getByRole("img", { name: "首页.png" })).toBeVisible();
    await expect(sendButton(page)).toBeEnabled();
    await shot(page, "attachments-input");

    await list(page).getByRole("button", { name: "移除 会议纪要.txt" }).click();
    await expect(list(page).getByRole("listitem")).toHaveCount(2);
    await expect(box(page)).toBeFocused();

    // 没有文字也能发送，消息里只有图片，没有空气泡。
    await sendButton(page).click();
    const sent = page.getByRole("group", { name: "附件" });
    await expect(sent.getByRole("button")).toHaveCount(2);
    await expect(sent).toHaveCSS("max-width", "70%");
    await expect(list(page)).toHaveCount(0);
    await expect(page.locator(".selectable", { hasText: /^$/ }).filter({ visible: true }).and(page.locator("div"))).toHaveCount(0);

    await sent.getByRole("button", { name: "查看图片 首页.png" }).click();
    const viewer = page.getByRole("dialog", { name: "首页.png" });
    await expect(viewer.getByRole("img", { name: "首页.png" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "保存" })).toBeVisible();
    await shot(page, "attachments-viewer");
    await page.keyboard.press("ArrowRight");
    const second = page.getByRole("dialog", { name: "详情.png" });
    await expect(second.getByRole("img", { name: "详情.png" })).toBeVisible();
    await second.getByRole("button", { name: "下一张" }).click();
    await expect(viewer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 点图片旁边的空白也能关闭。
    await sent.getByRole("button", { name: "查看图片 详情.png" }).click();
    const picture = second.getByRole("img", { name: "详情.png" });
    // 图片载入后才有最终大小，之前量的位置会偏到图片上。
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    const image = (await picture.boundingBox())!;
    await page.mouse.click(image.x + image.width / 2, image.y - 20);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test("模拟 daemon · 附件：整页可拖入，离开后提示消失；添加按钮可多选，断线时说明原因", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    const heading = page.getByRole("main").getByRole("heading", { level: 2 });
    const hint = page.getByText("松开即可添加到消息");
    const files = [{ name: "说明.txt", text: "内容" }];
    await transfer(heading, "dragenter", files);
    await expect(hint).toBeVisible();
    await shot(page, "attachments-drop");
    await transfer(heading, "dragleave", files);
    await expect(hint).toHaveCount(0);
    await transfer(heading, "dragover", files);
    await transfer(heading, "drop", files);
    await expect(hint).toHaveCount(0);
    await expect(list(page).getByText("说明.txt")).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "添加图片或文件" }).click();
    await (await chooser).setFiles([
      { name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("a,b") },
      { name: "b.csv", mimeType: "text/csv", buffer: Buffer.from("c,d") },
    ]);
    await expect(list(page).getByRole("listitem")).toHaveCount(3);
    await expect(sendButton(page)).toBeEnabled();

    // 换到别的电脑：文字带过去，附件留在原来的草稿里。
    await box(page).fill("看看这几个文件");
    await page.getByRole("button", { name: "电脑：本机" }).click();
    await page.getByRole("menuitemradio", { name: "MacBook" }).click();
    await expect(box(page)).toHaveValue("看看这几个文件");
    await expect(list(page)).toHaveCount(0);
    await expect(page.getByText("附件没有一起带过来")).toBeVisible();

    await mockOnline(page, "MacBook", false);
    await expect(page.getByRole("button", { name: "添加图片或文件" })).toHaveAttribute("aria-disabled", "true");
    await transfer(box(page), "paste", files);
    await expect(page.getByText("连接已断开，恢复后才能添加附件")).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  });
});

test("模拟 daemon · 输入建议：Tab 填入但不发送，开始写就消失，没有建议时 Tab 照常移动焦点", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const hint = page.locator("[data-suggestion]");
    await box(page).focus();
    await expect(hint).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(box(page)).not.toBeFocused();

    await box(page).fill("整理一下目录");
    await sendButton(page).click();
    await page.getByRole("button", { name: /^拒绝/ }).click();
    await expect(hint).toBeVisible();
    await expect(box(page)).toHaveValue("");
    await expect(box(page)).toHaveAccessibleDescription(/^建议：.+按 Tab/);
    const suggestion = (await hint.locator("span").first().textContent())!;
    await shot(page, "suggestion");

    // ⇧Tab 仍然只切换放行方式。
    await box(page).press("Shift+Tab");
    await expect(page.getByRole("button", { name: "每一步都问我", exact: true })).toBeVisible();
    await expect(box(page)).toHaveValue("");

    await box(page).pressSequentially("我");
    await expect(hint).toHaveCount(0);
    await box(page).press("Backspace");
    await expect(hint).toBeVisible();
    await box(page).press("Tab");
    await expect(box(page)).toHaveValue(suggestion);
    await expect(box(page)).toBeFocused();
    await page.keyboard.type("，谢谢");
    await expect(box(page)).toHaveValue(suggestion + "，谢谢");
    await expect(page.getByRole("button", { name: "停止" })).toHaveCount(0);
  });
});

test("模拟 daemon · 附件：Agent 工作时，附件没传完或失败仍能停止，传完才变成发送", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const stop = page.getByRole("button", { name: "停止", exact: true });
    const steer = page.getByRole("button", { name: "插话", exact: true });
    await send(page, "整理一下目录");
    await expect(page.getByRole("button", { name: /^拒绝/ })).toBeVisible();
    await expect(stop).toBeEnabled();

    // 模拟 daemon 在页面里运行，没有网络可拦，改为让上传时读文件的那一步失败或变慢。前 12 字节只用来认格式，不拦。
    const reading = (mode: "fail" | "slow") => page.evaluate((next) => {
      const read = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = async function (this: Blob) {
        if (this.size > 12) {
          Blob.prototype.arrayBuffer = read;
          if (next === "fail") throw new Error("读取中断");
          await new Promise((resolve) => setTimeout(resolve, 2500));
        }
        return read.call(this);
      };
    }, mode);
    const text = "这份文件的内容比十二个字节长";
    await reading("fail");
    await transfer(box(page), "paste", [{ name: "合同.txt", text }]);
    await expect(page.getByText("有附件没传上，重试或移除后才能发送")).toBeVisible();
    await expect(stop).toBeEnabled();
    await list(page).getByRole("button", { name: "移除 合同.txt" }).click();

    await reading("slow");
    await transfer(box(page), "paste", [{ name: "说明.txt", text }]);
    await expect(page.getByText("附件传完后就能发送")).toBeVisible();
    await expect(stop).toBeEnabled();
    await expect(steer).toBeEnabled();
    await expect(stop).toHaveCount(0);

    await reading("slow");
    await transfer(box(page), "paste", [{ name: "补充.txt", text: text + "补" }]);
    await stop.click();
    await expect(page.getByRole("button", { name: /^拒绝/ })).toHaveCount(0);
    await expect(sendButton(page)).toBeEnabled();
    await expect(list(page).getByRole("listitem")).toHaveCount(2);
  });
});

test("模拟 daemon · 附件：内容相同的只留一个并提示，同名但内容不同的都留", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    await transfer(box(page), "paste", [{ name: "首页.png", color: "steelblue" }, { name: "说明.txt", text: "第一版" }]);
    await transfer(box(page), "paste", [{ name: "首页 副本.png", color: "steelblue" }]);
    await expect(page.getByText("已经添加过，没有重复添加")).toBeVisible();
    await expect(page.getByText("首页 副本.png（和 首页.png 内容相同）")).toBeVisible();
    await expect(list(page).getByRole("listitem")).toHaveCount(2);
    // 窄窗口里提示也不挡输入区。
    const toast = (await page.getByRole("dialog").filter({ hasText: "已经添加过" }).boundingBox())!;
    expect(toast.y + toast.height).toBeLessThan((await list(page).boundingBox())!.y);
    await shot(page, "attachments-repeated");
    await transfer(box(page), "paste", [{ name: "说明.txt", text: "第二版" }]);
    await expect(list(page).getByRole("listitem")).toHaveCount(3);
  });
});

test("模拟 daemon · 附件：另一台电脑的草稿只放了附件时，换过去不混进这台写的话", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await move(page, "本机", "MacBook");
    await transfer(box(page), "paste", [{ name: "合同.txt", text: "条款" }]);
    await expect(list(page).getByText("合同.txt")).toBeVisible();
    await move(page, "MacBook", "本机");
    await expect(list(page)).toHaveCount(0);
    await box(page).fill("本机要做的事");
    await move(page, "本机", "MacBook");
    await expect(list(page).getByText("合同.txt")).toBeVisible();
    await expect(box(page)).toHaveText("");
    await move(page, "MacBook", "本机");
    await expect(box(page)).toHaveText("本机要做的事");
  });
});

test("模拟 daemon · 附件：带附件的草稿换到另一台再换回来，话和附件还在一起", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await box(page).fill("看看合同");
    await transfer(box(page), "paste", [{ name: "合同.txt", text: "条款" }]);
    await expect(list(page).getByText("合同.txt")).toBeVisible();
    await move(page, "本机", "MacBook");
    await expect(box(page)).toHaveText("看看合同");
    await expect(list(page)).toHaveCount(0);
    await move(page, "MacBook", "本机");
    await expect(box(page)).toHaveText("看看合同");
    await expect(list(page).getByText("合同.txt")).toBeVisible();
  });
});

test("模拟 daemon · 长文字：粘贴时变成附件并保留已写的话，攒长了能转成附件再发", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    await expect(box(page)).toBeFocused();
    const limit = "a".repeat(150 * 1024);
    const paste = (text: string) => transfer(box(page), "paste", [], text);
    await box(page).fill("看看这份日志");
    // 刚好不超的交给浏览器照常粘贴，不变成附件。
    expect(await paste(limit)).toBe(true);
    await expect(list(page)).toHaveCount(0);
    expect(await paste(limit + "b")).toBe(false);
    await expect(list(page).getByText("长文字.txt")).toBeVisible();
    await expect(page.getByText("文字较长，已转成附件")).toBeVisible();
    await expect(box(page)).toHaveValue("看看这份日志");
    await expect(sendButton(page)).toBeEnabled();
    await shot(page, "long-text-pasted");

    const text = "第二份日志 " + limit;
    await box(page).fill(text);
    await expect(page.getByText("文字太长，不能直接发送。转成附件后，Agent 会按需读取。")).toBeVisible();
    await expect(sendButton(page)).toBeDisabled();
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue(text);
    await shot(page, "long-text-held");
    await page.getByRole("button", { name: "转成附件", exact: true }).click();
    await expect(list(page).getByText("长文字 2.txt")).toBeVisible();
    await expect(box(page)).toHaveValue("");
    await expect(box(page)).toBeFocused();

    // 附件满了：粘贴的留在输入框，写明原因。
    await transfer(box(page), "paste", Array.from({ length: 18 }, (_, n) => ({ name: `${n}.txt`, text: `${n}` })));
    await expect(list(page).getByRole("listitem")).toHaveCount(20);
    expect(await paste(limit + "c")).toBe(true);
    await expect(list(page).getByRole("listitem")).toHaveCount(20);
    await box(page).fill(limit + "c");
    await expect(page.getByText("现在也转不成附件：每条消息最多带 20 个附件。")).toBeVisible();
    await expect(page.getByRole("button", { name: "转成附件", exact: true })).toHaveCount(0);
    await shot(page, "long-text-full");
    for (let n = 0; n < 18; n++) await list(page).getByRole("button", { name: `移除 ${n}.txt` }).click();

    await box(page).fill("对比这两份日志");
    await sendButton(page).click();
    await expect(page.getByRole("group", { name: "附件" }).getByText("长文字 2.txt")).toBeVisible();
    await expect(page.getByRole("main").getByText("对比这两份日志").first()).toBeVisible();
  });
});
