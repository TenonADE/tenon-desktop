import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { _electron, expect, type Page } from "@playwright/test";

/** home 由调用方为每次启动单独创建。等后台就绪再关窗口，避免退出后才启动 daemon。 */
export async function withPackaged(bundle: string, home: string, run: (page: Page, version: string) => Promise<void>) {
  const env = { ...process.env, HOME: home, TENON_HOME: home, TENON_MOCK: "0" };
  const contents = join(bundle, "Contents");
  const executablePath = join(contents, "MacOS/Tenon");
  const desktop = await _electron.launch({
    executablePath, args: ["--user-data-dir=" + join(home, "profile"), "--background"],
    env, colorScheme: null, timeout: 30_000,
  });
  try {
    const page = await desktop.firstWindow({ timeout: 30_000 });
    await expect.poll(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()),
      { timeout: 30_000 }).toBe(true);
    await expect.poll(() => existsSync(join(home, "runtime/current")), { timeout: 60_000 }).toBe(true);
    await run(page, await desktop.evaluate(({ app }) => app.getVersion()));
  } finally {
    try {
      await desktop.close();
    } finally {
      execFileSync(executablePath, [join(contents, "Resources/daemon/dist/cli.js"), "daemon", "stop", "--force"], {
        env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 20_000,
      });
    }
  }
}
