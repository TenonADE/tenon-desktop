// Domo 头像的选择和上传：设置页、新建弹窗和标题栏。
import { expect, test, type Locator, type Page } from "@playwright/test";
import { agentSettings, collaboration, createAgent, mockOnline, openNewAgent, pickManaged, send, sessions, shot, withDesktop } from "./desktop";

const WOOD = "Domo：官网改版";
const WORKING = "Domo：核对安装包";
/** 弹窗打开时读屏看不到后面的侧栏，按标签找。 */
const nav = (page: Page) => page.locator("nav").first();
const row = (page: Page, title: string) => nav(page).locator("[data-session-id]").filter({ hasText: title }).first();
const avatarIn = (at: Locator) => at.locator("[data-avatar]");
const change = (at: Page | Locator) => at.getByRole("button", { name: "换头像" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Domo 头像" });
/** 选择界面里的大预览。 */
const preview = (page: Page) => avatarIn(dialog(page)).first();
const save = (page: Page) => dialog(page).getByRole("button", { name: "保存" }).click();
const files = (page: Page) => dialog(page).locator("input[type=file]");
const photo = (at: Locator) => at.locator('[data-avatar="image"] img');

async function open(page: Page, title: string) {
  await row(page, title).click();
  return agentSettings(page);
}

async function theme(page: Page, appearance: "dark" | "light") {
  await page.evaluate((value) => window.tenon!.setTheme({ appearance: value }), appearance);
  await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(appearance === "dark");
  await page.waitForTimeout(250);
}

async function shots(page: Page, name: string) {
  for (const appearance of ["light", "dark"] as const) {
    await theme(page, appearance);
    await shot(page, `avatar-${name}-${appearance}`);
  }
  await theme(page, "light");
}

/** 左红右蓝的噪点图，四周 100 像素透明。 */
async function picture(page: Page, width: number, height: number) {
  const url = await page.evaluate(([w, h]) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d")!;
    const image = context.createImageData(w, h);
    for (let i = 0; i < image.data.length; i += 4) {
      const x = (i / 4) % w;
      const y = Math.floor(i / 4 / w);
      if (x < 100 || y < 100 || x >= w - 100 || y >= h - 100) continue;
      const noise = Math.random() * 120;
      image.data.set(x < w / 2 ? [255, noise, noise, 255] : [noise, noise, 255, 255], i);
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL("image/png");
  }, [width, height] as const);
  return { name: "照片.png", mimeType: "image/png", buffer: Buffer.from(url.slice(url.indexOf(",") + 1), "base64") };
}

/** 图片的大小、宽高和左上角、左边中间、右边中间的颜色。 */
const inspect = (image: Locator) => image.evaluate(async (element) => {
  const img = element as HTMLImageElement;
  await img.decode();
  const { naturalWidth: width, naturalHeight: height } = img;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d")!;
  context.drawImage(img, 0, 0);
  const at = (x: number, y: number) => [...context.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1).data];
  return { bytes: atob(img.src.slice(img.src.indexOf(",") + 1)).length, width, height, corner: at(0, 0), left: at(0.3, 0.5), right: at(0.7, 0.5) };
});

/** 让下一次设置头像失败：daemon 找不到会话。 */
const failAvatar = (page: Page) => page.evaluate(() => {
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (this: MessagePort, line: string) {
    if (typeof line === "string" && line.includes('"SetSuperAgentSettings"')) {
      MessagePort.prototype.postMessage = post;
      line = line.replace(/"sessionId":"[^"]+"/, '"sessionId":"missing"');
    }
    post.call(this, line, {});
  };
});

test("模拟 daemon · 设置页换头像：形象、底色和恢复默认，先预览，点保存才生效，取消和 Esc 不改", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const view = await open(page, WOOD);
    const saved = avatarIn(row(page, WOOD));
    const background = (at: Locator) => at.evaluate((element) => getComputedStyle(element).backgroundColor);
    await expect(avatarIn(change(view))).toHaveAttribute("data-avatar", "mushroom");
    await shots(page, "settings");

    // 用键盘打开，停在当前形象的页签。
    await change(view).focus();
    await page.keyboard.press("Enter");
    const item = (name: string) => dialog(page).getByRole("button", { name, exact: true });
    await expect(dialog(page).getByRole("tab", { name: "木头" })).toHaveAttribute("aria-selected", "true");
    await expect(item("蘑菇")).toHaveAttribute("aria-pressed", "true");
    await expect(item("蘑菇")).toHaveAttribute("title", "蘑菇");
    await expect(item("紫色")).toHaveAttribute("aria-pressed", "true");
    await expect(dialog(page).getByRole("tabpanel").getByRole("button")).toHaveCount(12);
    await shots(page, "wood");

    // 预览在动，列表里静止。
    const moving = (at: Locator) => at.evaluate((element) => element.getAnimations({ subtree: true }).length);
    expect(await moving(preview(page))).toBe(2);
    expect(await moving(dialog(page).getByRole("tabpanel"))).toBe(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => moving(preview(page))).toBe(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // 方向键换页签，换形象时底色保留。
    await dialog(page).getByRole("tab", { name: "木头" }).focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByRole("tab", { name: "几何" })).toHaveAttribute("aria-selected", "true");
    await item("云朵").click();
    await expect(preview(page)).toHaveAttribute("data-avatar", "cloud");
    await expect(saved).toHaveAttribute("data-avatar", "mushroom");
    const violet = await background(preview(page));

    // 底色改了，列表跟着变；“默认”各用各的。
    await item("薄荷色").click();
    const mint = await background(preview(page));
    expect(mint).not.toBe(violet);
    for (const figure of await avatarIn(dialog(page).getByRole("tabpanel")).all()) expect(await background(figure)).toBe(mint);
    expect(await background(saved)).toBe(violet);
    await shots(page, "background");
    // 保存后才换上。
    await save(page);
    await expect(dialog(page)).toHaveCount(0);
    await expect(saved).toHaveAttribute("data-avatar", "cloud");
    await expect.poll(() => background(saved)).toBe(mint);
    await change(view).click();
    await expect(dialog(page).getByRole("button", { name: "保存" })).toBeDisabled();
    await item("默认").click();
    expect(await background(preview(page))).not.toBe(mint);
    expect(new Set(await Promise.all((await avatarIn(dialog(page).getByRole("tabpanel")).all()).map(background))).size).toBe(12);
    await shots(page, "geo");

    // 取消就不改。
    await dialog(page).getByRole("button", { name: "取消" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await background(saved)).toBe(mint);
    await change(view).click();
    await item("恢复默认").click();
    await expect(preview(page)).toHaveAttribute("data-avatar", "peak");
    await expect(item("恢复默认")).toBeDisabled();
    await expect(item("小峰")).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(saved).toHaveAttribute("data-avatar", "cloud");
    await expect(view).toBeVisible();
    await expect(change(view)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);

    // 英文界面用英文名。
    await page.evaluate(() => window.tenon!.setLanguage("en"));
    await page.reload();
    await row(page, WOOD).click();
    await page.locator("header").getByRole("button", { name: "Domo settings" }).click();
    await page.getByRole("button", { name: "Change avatar" }).click();
    const english = page.getByRole("dialog", { name: "Domo avatar" });
    await expect(english.getByRole("tab", { name: "Shapes" })).toBeVisible();
    await expect(english.getByRole("button", { name: "Mushroom", exact: true })).toBeVisible();
    expect(await english.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await shot(page, "avatar-en");
  });
});

test("模拟 daemon · 上传头像：裁成正方形，不超过 64 KB，保留透明，能拖动和缩放，读不出的文件给出提示", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const view = await open(page, WOOD);
    await change(view).click();

    await files(page).setInputFiles({ name: "说明.txt", mimeType: "text/plain", buffer: Buffer.from("不是图片") });
    await expect(dialog(page).getByRole("alert")).toHaveText("这个文件不是图片。请选择 PNG、JPEG 或 WebP 图片。");
    await files(page).setInputFiles({ name: "坏图.png", mimeType: "image/png", buffer: Buffer.from("坏的") });
    await expect(dialog(page).getByRole("alert")).toContainText("请换一张");
    await shot(page, "avatar-unreadable");
    await expect(avatarIn(row(page, WOOD))).toHaveAttribute("data-avatar", "mushroom");

    const file = await picture(page, 2400, 1600);
    expect(file.buffer.length).toBeGreaterThan(1024 * 1024);
    await files(page).setInputFiles(file);
    const crop = dialog(page).getByRole("img", { name: /^选取范围/ });
    await expect(crop).toBeVisible();
    await shots(page, "crop");
    // 默认取中间：四角透明，左红右蓝。
    await expect(crop).toBeFocused();
    await dialog(page).getByRole("button", { name: "使用" }).click();
    await expect(dialog(page).getByRole("button", { name: "上传图片…" })).toBeFocused();
    await expect(photo(dialog(page))).toBeVisible();
    await expect(photo(row(page, WOOD))).toHaveCount(0);
    const centered = await inspect(photo(dialog(page)));
    expect(centered).toMatchObject({ width: 256, height: 256 });
    expect(centered.bytes).toBeLessThanOrEqual(64 * 1024);
    expect(centered.corner[3]).toBe(0);
    expect(centered.left[0]).toBeGreaterThan(200);
    expect(centered.right[2]).toBeGreaterThan(200);
    await expect(dialog(page).getByRole("button", { name: "薄荷色" })).toBeDisabled();
    await shots(page, "uploaded");

    // 放大并把图片往右拖，只剩左边的红色。
    await files(page).setInputFiles(file);
    const zoom = dialog(page).getByRole("slider", { name: "缩放" });
    const box = (await crop.boundingBox())!;
    await page.mouse.move(box.x + 60, box.y + 120);
    await page.mouse.wheel(0, -150);
    await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(1.5);
    await page.mouse.down();
    await page.mouse.move(box.x + 235, box.y + 120, { steps: 5 });
    await page.mouse.up();
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    await dialog(page).getByRole("button", { name: "使用" }).click();
    await save(page);
    await expect(photo(row(page, WOOD))).toBeVisible();
    const moved = await inspect(photo(row(page, WOOD)));
    expect(moved.bytes).toBeLessThanOrEqual(64 * 1024);
    expect(moved.right[0]).toBeGreaterThan(200);
    expect(moved.right[2]).toBeLessThan(200);

    // 裁到一半按 Esc 就不要了，设置页还在。
    await change(view).click();
    await files(page).setInputFiles(file);
    await expect(crop).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(view).toBeVisible();
    await change(view).click();
    await expect(crop).toHaveCount(0);
    await expect(photo(dialog(page))).toBeVisible();
  });
});

test("模拟 daemon · 新建 Domo：随机一个头像，能换能拖图片，建好后已设置", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const form = await openNewAgent(page);
    await expect(avatarIn(change(form))).toHaveAttribute("data-avatar", /./);
    await change(form).click();
    await dialog(page).getByRole("tab", { name: "木头" }).click();
    await dialog(page).getByRole("button", { name: "城堡", exact: true }).click();
    await shots(page, "new");
    // 只关上选头像的这一层。
    await save(page);
    await expect(dialog(page)).toHaveCount(0);
    await expect(avatarIn(change(form))).toHaveAttribute("data-avatar", "castle");
    await createAgent(page, form, "盯着发布");
    await expect(avatarIn(page.locator("header"))).toHaveAttribute("data-avatar", "castle");
    await expect(avatarIn(row(page, "盯着发布"))).toHaveAttribute("data-avatar", "castle");

    await openNewAgent(page);
    await change(form).click();
    const file = await picture(page, 600, 400);
    const data = await page.evaluateHandle((base64) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], "照片.png", { type: "image/png" }));
      return transfer;
    }, file.buffer.toString("base64"));
    await dialog(page).dispatchEvent("dragover", { dataTransfer: data });
    await dialog(page).dispatchEvent("drop", { dataTransfer: data });
    await dialog(page).getByRole("button", { name: "使用" }).click();
    await save(page);
    await expect(photo(change(form))).toBeVisible();
    await shot(page, "avatar-new-uploaded");
    await createAgent(page, form, "盯着反馈");
    await expect(page.getByRole("main").getByRole("list", { name: "附件" })).toHaveCount(0);
    await expect(photo(row(page, "盯着反馈"))).toBeVisible();
    expect(await inspect(photo(row(page, "盯着反馈")))).toMatchObject({ width: 256, height: 256 });
  });
});

test("模拟 daemon · 标题栏的头像跟随状态；旧版电脑和离线时不能换，写明原因", async () => {
  await withDesktop("mock", async (start) => {
    const page = await start();
    const mark = avatarIn(page.locator("header"));
    for (const [title, figure, mood] of [
      [WORKING, "bolt", "working"], ["Domo：准备 1.0 发布", "clover", "needs"], [WOOD, "mushroom", "idle"],
    ] as const) {
      await row(page, title).click();
      await expect(mark).toHaveAttribute("data-avatar", figure);
      await expect(mark).toHaveAttribute("data-mood", mood);
      if (mood !== "idle") await shots(page, `header-${mood}`);
    }
    await nav(page).getByText("查看测试配置").click();
    await expect(mark).toHaveCount(0);

    const old = await open(page, "Domo：移动端");
    await expect(change(old)).toBeDisabled();
    await expect(old.getByText("还不能换头像")).toBeVisible();
    await shot(page, "avatar-outdated");
    await mockOnline(page, "MacBook", false);
    await expect(old.getByText("电脑离线，连上后才能换头像。")).toBeVisible();
    await shot(page, "avatar-offline");
  });
});

test("真实 daemon · 内置形象和上传的图片，重启 App 后仍在；没存成时恢复原样，新建时没设置上只提示", async () => {
  test.setTimeout(120_000);
  await collaboration(async (first, home, start) => {
    let page = first;
    const saved = () => sessions(home)[0]!.superAgentSettings?.avatar;
    const title = "列出负责项目";
    const form = await openNewAgent(page, "启用 Domo");
    await pickManaged(page, form, "sample");
    await change(form).click();
    await dialog(page).getByRole("tab", { name: "木头" }).click();
    await dialog(page).getByRole("button", { name: "木兔", exact: true }).click();
    await dialog(page).getByRole("button", { name: "珊瑚色", exact: true }).click();
    await save(page);
    await createAgent(page, form, title);
    await send(page, title);
    await expect(page.getByRole("main").getByText("完成：sample")).toBeVisible();
    await expect.poll(saved).toEqual({ type: "builtin", name: "bunny", color: "coral" });

    page = await start();
    await expect(avatarIn(row(page, title))).toHaveAttribute("data-avatar", "bunny");
    const view = await open(page, title);
    await change(view).click();
    await files(page).setInputFiles(await picture(page, 1500, 1000));
    await dialog(page).getByRole("button", { name: "使用" }).click();
    await save(page);
    await expect.poll(() => saved()?.type).toBe("image");
    const image = await inspect(photo(row(page, title)));
    expect(image.bytes).toBeLessThanOrEqual(64 * 1024);

    page = await start();
    await expect(photo(row(page, title))).toBeVisible();
    expect(await inspect(photo(row(page, title)))).toEqual(image);

    await open(page, title);
    await change(page).click();
    await failAvatar(page);
    await dialog(page).getByRole("button", { name: "太阳", exact: true }).click();
    await save(page);
    await expect(page.getByText("没能换头像，已恢复原来的")).toBeVisible();
    await expect(photo(change(page))).toBeVisible();
    await shot(page, "avatar-failed");
    expect(saved()?.type).toBe("image");
    await change(page).click();
    await dialog(page).getByRole("button", { name: "恢复默认" }).click();
    await save(page);
    await expect(avatarIn(row(page, title))).toHaveAttribute("data-avatar", "peak");
    await expect.poll(saved).toBeUndefined();

    const next = await openNewAgent(page);
    await failAvatar(page);
    await createAgent(page, next, "盯着测试");
    await expect(page.getByText("头像没设置上")).toHaveCount(1);
    await expect(avatarIn(row(page, "盯着测试"))).toHaveAttribute("data-avatar", "peak");
    expect(sessions(home)).toHaveLength(2);
  });
});
