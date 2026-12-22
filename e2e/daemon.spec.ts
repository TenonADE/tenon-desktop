import { expect, test } from "@playwright/test";
import { tenon, withDesktop } from "./desktop";

test("真实 daemon · 关闭窗口报错也能回收用例的桌面端和后台进程", async () => {
  const failure = new Error("Simulated close failure");
  const pids: number[] = [];
  await expect(withDesktop("cleanup", async (start, home, electron) => {
    await start();
    const status = () => tenon(home, "daemon", "status");
    await expect.poll(status).toMatchObject({ running: true });
    const app = electron();
    pids.push(app.process().pid!, status().pid);
    app.close = async () => { throw failure; };
  })).rejects.toBe(failure);
  // 信号 0 只检查进程是否存在。只检查本用例握手确认的 PID。
  for (const pid of pids) {
    expect(pid).toBeGreaterThan(1);
    await expect(() => expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" })))
      .toPass({ timeout: 5000 });
  }
});
