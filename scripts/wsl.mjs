// 仅在 Linux 发行版里运行。通过 wsl.exe 的标准流转发本机 socket，不监听任何网络端口。
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { startDetached, status, stop } from "./dist/cli/daemon.js";
import { paths } from "./dist/paths.js";

process.env.TENON_HOME = join(homedir(), ".tenon-wsl");
const files = paths();
const id = () => readFileSync(join(files.root, "device-id"), "utf8").trim();
const [action, expected] = process.argv.slice(2);
if (action === "prepare") {
  const version = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8")).version;
  let current = await status();
  if (current.running && current.version !== version) {
    current = await stop({ idle: true, expectedPid: current.pid });
    if (current.running) process.exit(43);
  }
  if (!current.running) await startDetached(true);
  console.log(id());
} else if (action === "connect" && id() === expected) {
  if (!(await status()).running) await startDetached(true);
  const socket = connect(files.socket);
  process.stdin.pipe(socket).pipe(process.stdout);
  socket.once("close", () => process.stdin.destroy());
} else {
  throw new Error("Unknown WSL environment");
}
