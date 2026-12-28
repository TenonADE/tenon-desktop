// 从源码运行且没有指定 TENON_HOME：使用独立的数据目录和 daemon。主目录换成临时目录，不碰真实数据。
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron, expect, test } from "@playwright/test";
import { tenon } from "./desktop";

test("开发版 · 独立的 userData 和 ~/.tenon-dev，窗口标题带 Dev", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "tenon-e2e-")));
  const connections = new Set<Socket>();
  const owner = createServer((socket) => connections.add(socket)).listen(join(home, "owner.sock"));
  await once(owner, "listening");
  const env: Record<string, string> = { ...process.env as Record<string, string>, HOME: home, CFFIXED_USER_HOME: home,
    TENON_MOCK: "0", TENON_DAEMON_ENTRY: resolve("e2e/daemon-entry.mjs"), TENON_E2E_OWNER: join(home, "owner.sock") };
  delete env.TENON_HOME;
  const app = await _electron.launch({ args: [process.cwd(), "--background"], env, timeout: 20_000 });
  try {
    const page = await app.firstWindow();
    // 全新的数据目录会先显示新手引导。
    await page.getByRole("button", { name: /退出引导|Exit setup/ }).click();
    await expect(page.getByRole("textbox", { name: /消息|Message/ })).toBeVisible();
    expect(await app.evaluate(({ app: main }) => main.getName())).toBe("Tenon Dev");
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle())).toBe("Tenon Dev");
    expect(realpathSync(await app.evaluate(({ app: main }) => main.getPath("userData"))))
      .toBe(join(home, "Library/Application Support/tenon-desktop-dev"));
    await expect.poll(() => tenon(join(home, ".tenon-dev"), "daemon", "status")).toMatchObject({ running: true });
  } finally {
    await app.close();
    const closed = once(owner, "close");
    owner.close();
    for (const socket of connections) socket.end();
    await closed;
    rmSync(home, { recursive: true, force: true });
  }
});
