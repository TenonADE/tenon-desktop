import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { connect } from "node:net";
import os from "node:os";

if (!process.env.TENON_E2E_OWNER || !process.env.TENON_HOME) throw new Error("Missing test owner");

if (import.meta.main) {
  // 仍由真实 CLI 负责 --detach 和就绪握手。fork 会继承 execArgv，在后台进程启动前接入本用例。
  process.execArgv.push("--import", import.meta.url);
  await import("../../daemon/dist/cli.js");
} else {
  // 本机电脑名默认取主机名，固定下来，不随测试机变化。
  os.hostname = () => "本机";
  syncBuiltinESMExports();
  const owner = connect({ path: process.env.TENON_E2E_OWNER, allowHalfOpen: true });
  await once(owner, "connect");
  // 半关闭让测试端等到 daemon 退出再删目录。断线时只停止当前进程，不读取 PID 文件。
  owner.unref();
  function stop() {
    process.kill(process.pid, "SIGTERM");
    setTimeout(() => process.exit(1), 5000).unref();
  }
  owner.once("end", stop);
  owner.once("error", stop);
}
