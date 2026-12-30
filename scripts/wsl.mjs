// 仅在 Linux 发行版里运行。通过 wsl.exe 的标准流转发本机 socket，不监听任何网络端口。
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import * as daemon from "./dist/cli/daemon.js";
import { paths } from "./dist/paths.js";

process.env.TENON_HOME = join(homedir(), ".tenon-wsl");
const files = paths();
const id = () => readFileSync(join(files.root, "device-id"), "utf8").trim();
const digest = basename(import.meta.dirname);
const marker = join(files.root, "current");
const isBundle = name => /^[a-f0-9]{64}$/.test(name) && existsSync(join(files.root, name, "dist/cli.js"));
function version(name) {
  return JSON.parse(readFileSync(join(files.root, name, "package.json"), "utf8")).version;
}

async function start(name) {
  const cli = name === digest ? daemon : await import(pathToFileURL(join(files.root, name, "dist/cli/daemon.js")));
  const started = await cli.startDetached(true);
  const live = await cli.status();
  if (!live.running || live.pid !== started.pid || live.version !== version(name)) {
    await cli.stop({ idle: true, expectedPid: started.pid });
    throw new Error("WSL daemon did not acknowledge its version");
  }
}

async function prepare() {
  const live = await daemon.status();
  if (live.running && live.version === version(digest)) return digest;
  let previous = existsSync(marker) ? readFileSync(marker, "utf8").trim() : "";
  if (!isBundle(previous)) previous = "";
  if (live.running) {
    // 旧预览版没有 current。只能按正在运行的版本定位，找不到可恢复的旧版就不停止。
    if (!previous || version(previous) !== live.version) {
      previous = readdirSync(files.root).find(name => isBundle(name) && version(name) === live.version);
    }
    if (!previous) throw new Error("Missing previous WSL runtime");
    if ((await daemon.stop({ idle: true, expectedPid: live.pid })).running) process.exit(43);
  }
  try {
    await start(digest);
    return digest;
  } catch (error) {
    if (!previous || previous === digest || (await daemon.status()).running) throw error;
    await start(previous);
    return previous;
  }
}

const [action, expected] = process.argv.slice(2);
if (action === "prepare") {
  const active = await prepare();
  const temp = marker + "." + process.pid;
  writeFileSync(temp, active, { flag: "wx", mode: 0o600 });
  renameSync(temp, marker);
  // 回退后让 Windows 也用旧目录转发和重连，避免再次拉起失败的版本。
  console.log(active === digest ? id() : id() + " " + active);
} else if (action === "connect" && id() === expected) {
  if (!(await daemon.status()).running) await start(digest);
  const socket = connect(files.socket);
  process.stdin.pipe(socket).pipe(process.stdout);
  socket.once("close", () => process.stdin.destroy());
} else {
  throw new Error("Unknown WSL environment");
}
