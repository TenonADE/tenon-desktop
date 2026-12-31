// 由 install.sh 用刚校验的私有 Node 执行。安装不打开网络接入，也不修改 shell 配置。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [version, name] = process.argv.slice(2);
const home = resolve(process.env.TENON_HOME || join(homedir(), ".tenon"));
const root = join(home, "runtime"), current = join(root, "current");
const bin = join(home, "bin"), cli = join(bin, "tenon");
const installDir = dirname(dirname(process.execPath));
const nodeDir = join(root, basename(installDir));
const node = join(nodeDir, "bin/node");
const marker = "# Tenon standalone";
const read = file => readFileSync(file, "utf8");
const info = file => lstatSync(file, { throwIfNoEntry: false });
const run = (app, ...args) => execFileSync(app, args, { encoding: "utf8", timeout: 45_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
const tenon = (...args) => JSON.parse(run(cli, ...args));
const check = (ok, message) => { if (!ok) throw new Error(message); };
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const versions = /^([0-9]+)\.([0-9]+)\.([0-9]+)(?:-(alpha|beta)\.([0-9]+))?\+[a-f0-9]{12}$/;
function rank(v) {
  const [, a, b, c, channel, n] = versions.exec(v);
  return [+a, +b, +c, channel === "alpha" ? 0 : channel === "beta" ? 1 : 2, Number(n || 0)];
}
function setCurrent(id) {
  const tmp = join(root, ".current-" + process.pid);
  symlinkSync(id, tmp);
  renameSync(tmp, current);
}
function privateDir(path) {
  if (!info(path)) mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = info(path);
  check(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o022), "目录权限不安全 " + path);
}

// 只接管已退出的独立安装器留下的锁。SSH 和后台更新使用同一目录，不能替它们解锁。
function acquire(lock, targetVersion) {
  const record = join(lock, "standalone.json");
  if (info(lock)) {
    const busy = "有安装或更新正在进行";
    check(info(lock).isDirectory() && info(record)?.isFile() && !info(join(lock, "job")), busy);
    const previous = JSON.parse(read(record));
    check(Number.isSafeInteger(previous.pid) && previous.pid > 1 && versions.test(previous.version), busy);
    try { process.kill(previous.pid, 0); throw new Error(busy); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
    const target = join(root, previous.version);
    // 同版本修复有两次原子移动。若中断在两次之间，先把原目录移回，其他阶段重跑即可完成切换。
    if (info(join(lock, "old")) && !info(target)) renameSync(join(lock, "old"), target);
    rmSync(lock, { recursive: true });
  }
  mkdirSync(lock, { mode: 0o700 });
  writeFileSync(record, JSON.stringify({ pid: process.pid, version: targetVersion }), { flag: "wx" });
}

function installNode(lock) {
  if (!info(nodeDir)) {
    cpSync(installDir, join(lock, "node"), { recursive: true });
    renameSync(join(lock, "node"), nodeDir);
    return;
  }
  privateDir(nodeDir);
  privateDir(dirname(node));
  const existing = info(node);
  check(!existing || existing.isFile(), "私有运行环境路径已被占用");
  if (existing && (existing.mode & 0o100) && digest(node) === digest(process.execPath)) return;
  // 进程可能仍在使用旧 inode，不能在原文件上写入。
  copyFileSync(process.execPath, join(lock, "node"));
  renameSync(join(lock, "node"), node);
}

async function install() {
  check(process.getuid() !== 0 && process.versions.node.startsWith("24."), "请使用普通用户安装");
  check(!/["$`\\\r\n]/.test(home), "安装路径含有 shell 特殊字符");
  process.env.TENON_HOME = home;
  const file = join(import.meta.dirname, "daemon.tgz");
  const manifest = JSON.parse(read(join(import.meta.dirname, "manifest.json")));
  const asset = process.platform === "linux" ? manifest.linuxDaemon : manifest.daemon;
  check(manifest.version === version && asset?.name === name && versions.test(asset.version) &&
    asset.version.startsWith(version + "+") && info(file).size === asset.size && digest(file) === asset.sha256,
    "后台服务的文件、版本或 SHA-256 与清单不符");
  privateDir(home);
  privateDir(root);
  privateDir(bin);
  const lock = join(home, ".updating");
  acquire(lock, asset.version);
  let preserveOld = false;
  try {
    const previous = info(current) && readlinkSync(current);
    const target = join(root, asset.version);
    if (previous) {
      check(versions.test(previous) && !existsSync(join(current, "Contents")) && existsSync(join(current, "daemon/package.json")),
        "已有桌面 App 或其他运行环境，请在原安装方式中更新");
      const a = rank(previous), b = rank(asset.version);
      const index = a.findIndex((value, i) => value !== b[i]);
      check(index === -1 || a[index] < b[index], "已安装更高版本，保留原安装");
    }
    const existing = info(cli);
    const wrapper = existing?.isFile() && read(cli);
    check(!existing || wrapper && (wrapper.startsWith("#!/bin/sh\n" + marker + "\n") ||
      previous && wrapper.startsWith('#!/bin/sh\nexec "') && wrapper.includes('"' + current + '/daemon/dist/cli.js"')),
      "已有同名命令，未覆盖 " + cli);
    check(previous || !info(join(home, "run/daemon.sock")), "已有后台服务在使用此目录");
    if (info(target)) {
      check(info(target).isDirectory() && existsSync(join(target, "daemon/package.json")) &&
        JSON.parse(read(join(target, "daemon/package.json"))).version === asset.version &&
        !info(join(target, "Contents")), "版本目录已被占用");
    }
    const stage = join(lock, "runtime");
    mkdirSync(stage);
    try {
      run("tar", "-xzf", file, "-C", stage);
      const pkg = join(stage, "daemon");
      check(JSON.parse(read(join(pkg, "package.json"))).version === asset.version, "压缩包内版本不符");
      execFileSync(process.execPath, ["-e", 'require("node-datachannel")'], { cwd: pkg });
      check(existsSync(join(pkg, "dist/cli.js")), "缺少命令行入口");
      installNode(lock);
      const appCli = current + "/Contents/Resources/daemon/bin/tenon";
      const next = '#!/bin/sh\n' + marker + '\nexport TENON_HOME="' + home + '"\n' +
        'if [ -x "' + appCli + '" ]; then exec "' + appCli + '" "$@"; fi\n' +
        'exec "' + node + '" "' + current + '/daemon/dist/cli.js" "$@"\n';
      const writeCli = contents => {
        const path = join(lock, "tenon");
        writeFileSync(path, contents, { mode: 0o755, flag: "wx" });
        renameSync(path, cli);
      };
      const managed = process.platform === "darwin" || (() => {
        try { run("systemctl", "--user", "show", "--property=Version"); return true; }
        catch { return false; }
      })();
      const start = async id => {
        if (managed) tenon("service", "install");
        else tenon("daemon", "start", "--detach", "--shell-env", "--updating");
        for (let n = 0; n < 40; n++) {
          try {
            const state = tenon("daemon", "status");
            if (state.running && state.version === id) return;
          } catch { /* 等待用户服务启动 */ }
          await delay(500);
        }
        throw new Error("后台服务启动超时");
      };
      // 兼容旧命令已损坏的情况。切换前用新包查询和停止，不能借重装打断正在执行的任务。
      const probe = (...args) => JSON.parse(run(process.execPath, join(pkg, "dist/cli.js"), ...args));
      const service = managed && probe("service", "status");
      check(previous || !service.installed, "已有自启动服务，请从原安装方式更新");
      const state = probe("daemon", "status");
      if (state.running && state.version === asset.version && previous === asset.version && wrapper === next &&
          existsSync(join(current, "daemon/dist/cli.js")) && (!managed || service.running)) return;
      if (state.running) check(previous && !probe("daemon", "stop", "--if-idle").running, "还有任务运行，稍后再安装");
      let starting = false;
      try {
        if (info(target)) {
          renameSync(target, join(lock, "old"));
          preserveOld = true;
        }
        renameSync(stage, target);
        setCurrent(asset.version);
        writeCli(next);
        starting = true;
        await start(asset.version);
        preserveOld = false;
      } catch (error) {
        try {
          if (starting && managed) tenon("service", "uninstall");
          else if (starting) tenon("daemon", "stop", "--if-idle");
        } catch { /* 服务可能尚未注册 */ }
        if (!info(stage)) rmSync(target, { recursive: true, force: true });
        if (preserveOld) renameSync(join(lock, "old"), target);
        preserveOld = false;
        if (previous) setCurrent(previous);
        else if (info(current)?.isSymbolicLink()) rmSync(current);
        if (wrapper) writeCli(wrapper);
        else if (info(cli)?.isFile() && read(cli) === next) rmSync(cli);
        if (previous && wrapper && (state.running || service.installed)) await start(previous);
        throw error;
      }
    } finally { rmSync(stage, { recursive: true, force: true }); }
  } finally {
    if (preserveOld) console.error("恢复未完成，旧版本保留在 " + join(lock, "old"));
    else rmSync(lock, { recursive: true, force: true });
  }
}

// 安装脚本经管道运行，不能替用户改父 shell。只打印命令，由用户决定是否持久化。
export function cliUsage(file) {
  const dir = dirname(file);
  const standard = dir === join(homedir(), ".tenon/bin");
  const command = '"' + file + '"';
  // 快捷方式也可能抢占同名命令。创建前按 PATH 顺序查找，不执行找到的程序。
  const locate = () => run("/bin/sh", "-c", "command -v tenon || :");
  const found = locate();
  if (found && (!existsSync(found) || realpathSync(found) !== realpathSync(file))) {
    return { command, hint: "PATH 中已有其他 tenon，已保留。请使用下面的完整路径。" };
  }
  if (standard) {
    const local = join(homedir(), ".local/bin");
    try {
      const shortcut = join(local, "tenon");
      mkdirSync(local, { recursive: true });
      if (!info(shortcut)) symlinkSync(file, shortcut);
    } catch { /* 快捷方式不可用时仍可直接使用安装目录 */ }
  }
  if (found || (standard && locate())) return { command: "tenon" };
  const path = standard ? "$HOME/.tenon/bin" : dir;
  const shell = basename(process.env.SHELL ?? "");
  const intro = "PATH 中找不到 tenon。复制执行下一行即可在当前和新终端使用 tenon";
  if (shell === "fish") return { command, hint: intro + '。\nfish_add_path "' + path + '"' };
  let rc = shell === "zsh" ? 'rc="${ZDOTDIR:-$HOME}/.zshrc"' : "rc=~/.profile";
  if (shell === "bash") {
    // 由粘贴命令的 Bash 判断登录方式，沿用它会读取的第一个登录文件。
    const login = [".bash_profile", ".bash_login", ".profile"].find(profile => existsSync(join(homedir(), profile))) ?? ".bash_profile";
    rc = `rc=~/.bashrc; shopt -q login_shell && rc=~/${login}`;
  }
  const line = 'export PATH="' + path + ':$PATH"';
  const save = `(${rc}; line='${line.replaceAll("'", "'\\''")}'; grep -Fqx "$line" "$rc" 2>/dev/null || printf '\\n%s\\n' "$line" >> "$rc")`;
  return { command, hint: `${intro}（会写入 shell 启动文件）。\n${save} && ${line}` };
}

async function report() {
  const { command, hint } = cliUsage(cli);
  const status = tenon("daemon", "status");
  check(status.running, "后台服务没有运行");
  console.log("Tenon 已安装 · " + tenon("peer", "identity").name + " · " + status.version);
  if (process.platform === "darwin") console.log("后台服务已启动，将随用户登录自动启动。");
  else {
    let linger = false;
    try { linger = run("loginctl", "show-user", String(process.getuid()), "--property=Linger", "--value") === "yes"; }
    catch { /* 未启用 systemd 的环境 */ }
    try {
      if (!tenon("service", "status").installed) throw new Error();
      console.log(linger ? "已设置开机自启。" : "已注册用户服务。开机和退出 SSH 后仍需运行时，执行 loginctl enable-linger \"$USER\"");
    } catch { console.log("未找到用户级 systemd，已临时启动。重新启动请执行 " + command + " daemon start --detach"); }
  }
  const labels = { ready: "可用", "not-logged-in": "未登录", failed: "检测失败", discovering: "检测中", "not-installed": "未安装" };
  let agents = tenon("runtime", "list").runtimes;
  const deadline = Date.now() + 5_000;
  while (agents.some(agent => agent.discoveryStatus === "discovering") && Date.now() < deadline) {
    await delay(500);
    agents = tenon("runtime", "list").runtimes;
  }
  console.log("Agent · " + agents.map(r => r.harness + " " + (labels[r.discoveryStatus] ?? "")).join("、"));
  if (hint) console.log(hint);
  console.log("邀请设备请执行 " + command + " pair");
}

if (import.meta.main) {
  try { await install(); await report(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
