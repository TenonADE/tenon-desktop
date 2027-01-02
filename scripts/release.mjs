import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseVersion } from "../src/shared/version.ts";
import { scanRelease } from "./scan-release.mjs";
import { renderInstaller } from "./render-installer.mjs";

const desktop = resolve(import.meta.dirname, "..");
const dist = join(desktop, "dist");
const pending = join(dist, "pending-release.json");
const read = file => readFileSync(file, "utf8");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const run = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, stdio: "inherit" });
const core = ["desktop", "protocol", "daemon"];
const zip = "Tenon-arm64.zip";
const patch = "Tenon-arm64-incremental.tgz";
const modules = "Tenon-arm64-modules.tgz";
const dmg = "Tenon-arm64.dmg";
const exe = "Tenon-windows-x64.exe";
const tgz = "daemon-arm64.tgz";
const linuxTgz = "daemon-linux-x64.tgz";
const installer = "install.sh";
const apk = "Tenon-arm64.apk";
const releases = "TenonADE/tenon-releases";
const args = process.argv.slice(2);
const [action, input, base, root, dir] = args;
const dry = args.at(-1) === "--dry-run";
const promote = action === "beta" || action === "stable";
const from = parseVersion(promote ? input?.slice(1) : base);
if (!(action === "pack" && args.length === 5 && root && dir && !dry && input === "alpha" && from?.channel === "stable" && !from.digest
  || action === "android" && args.length === 3 && input && base && !dry
  || (action === "windows" || action === "linux") && input && !dry && (args.length === 2 || args.length === 3 && /^[1-9]\d*$/.test(base))
  || action === "android-code" && args.length === 1
  || action === "publish" && args.length === 2 && input && !dry
  || promote && args.length === (dry ? 3 : 2) && input?.startsWith("v") && from && !from.digest
    && (from.channel === "alpha" || action === "stable" && from.channel === "beta"))) {
  throw new Error("用法：pnpm release pack alpha 0.2.0 <检出根目录> <输出目录> | windows/linux <输出目录> [运行编号] | android-code | android <输出目录> <已签名APK> | publish <输出目录> | beta v0.2.0-alpha.1 | stable v0.2.0-beta.1 [--dry-run]");
}

const command = "pnpm release " + args.join(" ");
let step = "检查发版参数";

function pluginNames(script) {
  const list = script.match(/for\s*\(const id of (\[[^\]]+\])\)/)?.[1];
  if (!list) throw new Error("无法读取 daemon/build-plugins.mjs 的插件名单");
  const ids = JSON.parse(list);
  if (!ids.length || !ids.every(id => /^[a-z0-9-]+$/.test(id))) throw new Error("插件名单无效");
  return ids.map(id => "plugins/" + id);
}

function checkRepo(cwd) {
  if (git(cwd, "rev-parse", "--show-toplevel") !== cwd) throw new Error("不是独立仓库");
  if (action !== "publish" && git(cwd, "status", "--porcelain")) throw new Error("工作区不干净");
}

function nextVersion(cwd, channel) {
  const tags = git(cwd, "ls-remote", "--tags", "--refs", "origin", "v" + from.base + "*")
    .split("\n").map(line => line.split("refs/tags/v")[1]);
  if (tags.includes(from.base)) throw new Error(from.base + " 已发正式版");
  if (channel === "stable") return from.base;
  const prefix = from.base + "-" + channel + ".";
  const max = Math.max(0, ...tags.filter(tag => tag?.startsWith(prefix)).map(tag => Number(parseVersion(tag)?.number ?? 0)));
  return prefix + (max + 1);
}

async function asset(output, name) {
  const path = join(output, name);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { name, size: statSync(path).size, sha256: hash.digest("hex") };
}

async function pack(build, output, version, commits) {
  const app = join(output, "Tenon.app");
  mkdirSync(output, { recursive: true });
  for (const name of ["manifest.json", "verified.json", zip, patch, modules, dmg, exe, tgz, linuxTgz, installer, apk, "Tenon.app"]) {
    if (existsSync(join(output, name))) throw new Error("输出目录已有 " + name);
  }
  step = "打包 daemon";
  run(build, "node", "scripts/pack-daemon.mjs", version, ...(promote ? [] : ["--prebuilt"]));
  const runtime = JSON.parse(read(join(build, "dist/daemon/package.json"))).version;
  if (!parseVersion(runtime)?.digest || !runtime.startsWith(version + "+")) throw new Error("daemon 版本不匹配");
  step = "打包 App";
  if (promote) run(build, "pnpm", "build");
  // DMG 和更新 ZIP 都来自这一次构建的同一个 .app。
  run(build, "pnpm", "exec", "electron-builder", "--config", "electron-builder.yml", "--mac", "dmg", "--arm64",
    "--publish", "never", "-c.dmg.artifactName=" + dmg, "-c.extraMetadata.version=" + version);
  copyFileSync(join(build, "dist", dmg), join(output, dmg), constants.COPYFILE_EXCL);
  run(build, "ditto", "dist/mac-arm64/Tenon.app", app);
  step = "校验签名";
  run(build, "codesign", "--verify", "--deep", "--strict", app);
  step = "压缩和扫描产物";
  run(output, "ditto", "-c", "-k", "--keepParent", "Tenon.app", zip);
  run(build, "tar", "-czf", join(output, tgz), "-C", "dist", "daemon");
  const manifest = { version, commits, app: await asset(output, zip), dmg: await asset(output, dmg),
    daemon: { ...await asset(output, tgz), version: runtime } };
  // 旧 tag 没有组件打包器，仍只生成完整 ZIP。
  const helper = join(build, "dist/daemon/dist/update/mac-incremental.js");
  if (existsSync(helper)) {
    step = "生成 macOS 增量更新包";
    const { packIncremental } = await import(pathToFileURL(helper).href);
    manifest.incremental = await packIncremental(output);
  }
  // 晋级时使用选中 tag 自带的脚本，兼容尚无独立安装器的旧版。
  if (!promote || existsSync(join(build, "scripts/install.sh"))) {
    renderInstaller(build, output, version);
    run(output, "sh", "-n", installer);
    scanRelease(join(output, installer), build, []);
    manifest.installer = await asset(output, installer);
  }
  writeFileSync(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  scanRelease(join(output, "manifest.json"), build);
  await smoke(app, version);
  console.log(output, manifest);
}

async function smoke(app, version) {
  step = "启动并核对 App 版本";
  const { withPackaged } = await import("../e2e/gallery/packaged.ts");
  const home = mkdtempSync("/tmp/tenon-smoke-");
  try {
    await withPackaged(app, home, async (_page, actual) => {
      if (actual !== version) throw new Error(`App 版本应为 ${version}，实际为 ${actual}`);
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

async function packAlpha() {
  const work = realpathSync(root);
  const plugins = pluginNames(read(join(work, "daemon/build-plugins.mjs")));
  const commits = {};
  for (const name of [...core, ...plugins]) {
    step = "检查 " + name;
    const cwd = join(work, name);
    checkRepo(cwd);
    commits[name] = git(cwd, "rev-parse", "HEAD");
  }
  step = "核对已构建的内置插件";
  const built = readdirSync(join(work, "daemon/dist/builtins")).map(id => "plugins/" + id);
  if (built.length !== plugins.length || plugins.some(name => !built.includes(name))) throw new Error("请先构建全部内置插件");
  step = "读取远端版本";
  const build = join(work, "desktop");
  await pack(build, resolve(dir), nextVersion(build, "alpha"), commits);
}

function validCode(code) {
  return Number.isInteger(code) && code >= 8 && code <= 2100000000;
}

// 三个通道共用一条递增序列，按发布时间取最后一次有 APK 的发布，跳过纯 macOS 版。
function nextAndroidCode() {
  const api = (...params) => execFileSync("gh", ["api", ...params], { encoding: "utf8" }).trim();
  const rows = api(`repos/${releases}/releases?per_page=100`, "--paginate", "--jq",
    `.[] | select(.draft == false and any(.assets[]; .name == "${apk}")) |
    [.published_at, .tag_name, ([.assets[] | select(.name == "manifest.json") | .id][0] // 0)] | @tsv`);
  // alpha.20 的 APK 是补传的，清单里还没有 android。
  const [, tag, id] = rows.split("\n").sort().at(-1).split("\t");
  if (tag === "v0.2.0-alpha.20") return 8;
  if (!tag || !/^[1-9]\d*$/.test(id)) throw new Error("无法确定上次 Android 版本");
  const previous = JSON.parse(api(`repos/${releases}/releases/assets/${id}`, "-H", "Accept: application/octet-stream"));
  if ("v" + previous.version !== tag || previous.android?.name !== apk || !validCode(previous.android.versionCode)) {
    throw new Error("上次 Android 清单无效");
  }
  return previous.android.versionCode + 1;
}

async function verified(output) {
  step = "核对验收记录";
  const bytes = readFileSync(join(output, "manifest.json"));
  const sha = createHash("sha256").update(bytes).digest("hex");
  const record = JSON.parse(read(join(output, "verified.json")));
  if (record.manifestSha256 !== sha) throw new Error("verified.json 与 manifest.json 不一致");
  const manifest = JSON.parse(bytes);
  const parsed = parseVersion(manifest.version);
  if (!parsed || parsed.digest) throw new Error("版本号无效");
  if (parsed.channel !== "alpha") {
    const source = parseVersion(record.sourceTag?.slice(1));
    if (!record.sourceTag?.startsWith("v") || !source || source.digest || source.base !== parsed.base ||
        !(source.channel === "alpha" || parsed.channel === "stable" && source.channel === "beta")) {
      throw new Error("晋级来源 tag 无效");
    }
  }
  const assets = [[zip, manifest.app], [dmg, manifest.dmg], [tgz, manifest.daemon]];
  if ("incremental" in manifest) {
    const part = manifest.incremental;
    if (![part?.appSha256, part?.frameworksSha256, part?.modulesSha256].every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))) {
      throw new Error("macOS 增量清单无效");
    }
    assets.push([patch, part.patch], [modules, part.modules]);
  } else if ([patch, modules].some(file => existsSync(join(output, file)))) throw new Error("macOS 增量包尚未登记");
  if ("installer" in manifest) assets.push([installer, manifest.installer]);
  else if (existsSync(join(output, installer))) throw new Error(installer + " 尚未登记");
  if ("linuxDaemon" in manifest) {
    const runtime = manifest.linuxDaemon?.version;
    if (!manifest.installer || !parseVersion(runtime)?.digest || !runtime.startsWith(manifest.version + "+")) throw new Error("Linux 清单无效");
    assets.push([linuxTgz, manifest.linuxDaemon]);
  } else if (existsSync(join(output, linuxTgz))) throw new Error(linuxTgz + " 尚未登记");
  if ("windows" in manifest) {
    const runtime = manifest.windows?.runtime;
    if (!parseVersion(runtime)?.digest || !runtime.startsWith(manifest.version + "+")) throw new Error("Windows 清单无效");
    assets.push([exe, manifest.windows]);
  } else if (existsSync(join(output, exe))) throw new Error(exe + " 尚未登记");
  if ("android" in manifest) {
    if (!validCode(manifest.android?.versionCode) || !manifest.commits.mobile || manifest.android.size <= 0) {
      throw new Error("Android 清单无效");
    }
    assets.push([apk, manifest.android]);
  } else if (existsSync(join(output, apk))) throw new Error(apk + " 尚未登记");
  for (const [name, expected] of assets) {
    const file = await asset(output, name);
    if (!file.size || expected?.name !== name || expected.size !== file.size || expected.sha256 !== file.sha256) {
      throw new Error(name + " 与 manifest.json 的大小或 SHA-256 不一致");
    }
  }
  return { manifest, sha, record };
}

function saveManifest(output, manifest, record) {
  const bytes = JSON.stringify(manifest, null, 2) + "\n";
  record.manifestSha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(output, "manifest.json"), bytes);
  writeFileSync(join(output, "verified.json"), JSON.stringify(record) + "\n");
}

// Windows、Linux 和 Mac 使用同一组提交，Android 登记的 mobile 不参与构建。
async function registerBuild(output, runId) {
  if (existsSync(pending)) throw new Error("请先完成上一次发布");
  const checked = await verified(output);
  const { version, commits } = checked.manifest;
  const linux = action === "linux";
  const platform = linux ? "Linux" : "Windows";
  const workflow = linux ? "daemon-linux.yml" : "windows.yml";
  const key = linux ? "linuxDaemon" : "windows";
  const file = linux ? linuxTgz : exe;
  if (checked.manifest[key]) throw new Error("已登记 " + platform);
  if (linux && !checked.manifest.installer) throw new Error("此版本缺少独立安装器");
  const sources = Object.fromEntries(Object.entries(commits).filter(([name]) => name !== "mobile"));
  const repo = "TenonADE/tenon-desktop";
  const gh = (...params) => execFileSync("gh", params, { encoding: "utf8" }).trim();
  if (!runId) {
    step = "启动 " + platform + " 构建";
    const url = gh("workflow", "run", workflow, "-R", repo, "--ref", "main",
      "-f", "version=" + version, "-f", "commits=" + JSON.stringify(sources));
    console.log(url);
    runId = url.match(/\/actions\/runs\/([1-9]\d*)/)?.[1];
    if (!runId) throw new Error("到 Actions 确认运行编号，再用 " + action + " <输出目录> <运行编号> 继续");
  }
  step = "验收 " + platform + " 构建 " + runId;
  console.log("可用以下命令继续：pnpm release", action, JSON.stringify(output), runId);
  const info = () => JSON.parse(gh("api", "repos/" + repo + "/actions/runs/" + runId));
  const job = info();
  if (job.event !== "workflow_dispatch" || job.head_branch !== "main" || job.path !== ".github/workflows/" + workflow ||
      job.head_repository?.full_name !== repo) throw new Error("只接受 desktop 主线手动构建的 " + platform + " 产物");
  if (job.status !== "completed") {
    execFileSync("gh", ["run", "watch", runId, "-R", repo, "--exit-status", "--compact", "--interval", "10"],
      { stdio: "inherit", timeout: 50 * 60_000 });
  } else if (job.conclusion !== "success") throw new Error(platform + " 构建或安装验证失败");
  const staging = mkdtempSync(join(tmpdir(), "tenon-" + action + "-"));
  try {
    const name = "Tenon-" + version + "-" + action + "-x64";
    run(staging, "gh", "run", "download", runId, "-R", repo, "-n", name);
    const build = JSON.parse(read(join(staging, action + ".json")));
    if (build.version !== version || !parseVersion(build.runtime)?.digest || !build.runtime.startsWith(version + "+") ||
        Object.keys(build.commits).length !== Object.keys(sources).length ||
        Object.entries(sources).some(([repoName, commit]) => build.commits[repoName] !== commit)) {
      throw new Error(platform + " 版本或仓库提交与桌面清单不一致");
    }
    // 等待构建期间可能有人登记了安卓或开始发布，不能覆盖对方的验收记录。
    const { manifest, record, sha } = await verified(output);
    if (existsSync(pending) || sha !== checked.sha) throw new Error("构建期间验收记录发生变化");
    const dest = join(output, file);
    copyFileSync(join(staging, linux ? file : name + ".exe"), dest, constants.COPYFILE_EXCL);
    try {
      const actual = await asset(output, file);
      if (!actual.size || actual.size !== build.size || actual.sha256 !== build.sha256) {
        throw new Error(file + " 与 " + platform + " 构建记录的大小或 SHA-256 不一致");
      }
      manifest[key] = { ...actual, [linux ? "version" : "runtime"]: build.runtime };
      saveManifest(output, manifest, { ...record, [action + "Run"]: runId });
      console.log(manifest[key]);
    } catch (error) {
      rmSync(dest);
      throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function registerAndroid(output, file) {
  if (existsSync(pending)) throw new Error("请先完成上一次发布");
  const { manifest, record } = await verified(output);
  step = "登记 Android";
  if (manifest.android) throw new Error("已登记 APK");
  // 签名机从 aapt 回读版本，Mac mini 不依赖 Android SDK。
  const info = JSON.parse(read(file + ".json"));
  if (info.version !== manifest.version || !validCode(info.versionCode) ||
      info.protocol !== manifest.commits.protocol || !/^[0-9a-f]{40}$/.test(info.mobile)) {
    throw new Error("APK 版本、versionCode 或仓库提交不匹配");
  }
  const next = nextAndroidCode();
  if (info.versionCode !== next) throw new Error("Android versionCode 应为 " + next);
  const dest = join(output, apk);
  copyFileSync(file, dest, constants.COPYFILE_EXCL);
  try {
    const actual = await asset(output, apk);
    if (!actual.size || actual.size !== info.size || actual.sha256 !== info.sha256) {
      throw new Error("APK 与签名机记录的大小或 SHA-256 不一致");
    }
    manifest.commits.mobile = info.mobile;
    manifest.android = { ...actual, versionCode: info.versionCode };
    saveManifest(output, manifest, record);
    console.log(manifest.android);
  } catch (error) {
    rmSync(dest);
    throw error;
  }
}

// 在临时仓库核对远端历史和 tag，不改现有工作区的引用。插件名单始终取本次发版的 daemon。
function prepare(work, manifest, retry, sourceTag) {
  const commits = {};
  function checkout(name) {
    step = "检查 " + name;
    const local = resolve(desktop, "..", name);
    checkRepo(local);
    const cwd = join(work, name);
    git(local, "clone", "-q", "--no-checkout", "--single-branch", "--branch", "main", "--no-tags", "--",
      git(local, "remote", "get-url", "origin"), cwd);
    git(cwd, "fetch", "-q", "origin", "refs/tags/v*:refs/tags/v*");
    const commit = promote ? git(cwd, "rev-parse", "--verify", `refs/tags/${input}^{commit}`) : manifest.commits[name];
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("清单提交无效");
    if (sourceTag && git(cwd, "rev-parse", "--verify", `refs/tags/${sourceTag}^{commit}`) !== commit) {
      throw new Error(name + " 与晋级来源 tag 不一致");
    }
    if (retry && retry.commits[name] !== commit) throw new Error("与上次发版提交不一致");
    if (promote && git(local, "tag", "-l", input) && git(local, "rev-parse", `refs/tags/${input}^{commit}`) !== commit) {
      throw new Error(input + " 与远端不一致");
    }
    git(cwd, "merge-base", "--is-ancestor", commit, "origin/main");
    if (promote) git(cwd, "checkout", "-q", "--detach", commit);
    commits[name] = commit;
  }
  for (const name of core) checkout(name);
  if (manifest?.android) checkout("mobile");
  const plugins = pluginNames(git(join(work, "daemon"), "show", commits.daemon + ":build-plugins.mjs"));
  for (const name of plugins) checkout(name);
  if (manifest && Object.keys(manifest.commits).length !== Object.keys(commits).length) throw new Error("清单仓库名单不一致");
  return { commits, plugins };
}

async function promoteBuild(work, plugins, commits, version, output) {
  for (const name of ["protocol", ...plugins, "daemon", "desktop"]) {
    step = "安装依赖 " + name;
    run(join(work, name), "pnpm", "install", "--frozen-lockfile");
    const script = name === "protocol" ? "build" : "typecheck";
    step = `${name} 的 pnpm ${script}`;
    run(join(work, name), "pnpm", script);
  }
  await pack(join(work, "desktop"), output, version, commits);
}

async function release(work) {
  const retry = !dry && existsSync(pending) ? JSON.parse(read(pending)) : undefined;
  if (retry && retry.command !== command) throw new Error("请先完成 " + retry.command);
  const checked = promote ? undefined : await verified(resolve(input));
  if (retry && checked && retry.manifestSha256 !== checked.sha) throw new Error("与上次发版清单不一致");
  if (checked?.manifest.android) {
    step = "核对 Android versionCode";
    const next = nextAndroidCode();
    if (checked.manifest.android.versionCode !== next) throw new Error("Android versionCode 应为 " + next);
  }
  const { commits, plugins } = prepare(work, checked?.manifest, retry, checked?.record.sourceTag);
  step = "核对目标 tag";
  const version = checked?.manifest.version ?? retry?.version ?? nextVersion(join(work, "desktop"), action);
  const parsed = parseVersion(version);
  if (promote && (parsed?.channel !== action || parsed.base !== from.base || parsed.digest)) throw new Error("目标版本无效");
  if (checked && parsed.channel !== "stable" && git(join(work, "desktop"), "tag", "-l", "v" + parsed.base)) throw new Error(parsed.base + " 已发正式版");
  const tag = "v" + version;
  const push = [];
  for (const [name, commit] of Object.entries(commits)) {
    const cwd = join(work, name);
    const local = resolve(desktop, "..", name);
    if (git(local, "tag", "-l", tag) && git(local, "rev-parse", `refs/tags/${tag}^{commit}`) !== commit) {
      throw new Error(name + " 本地已有冲突的 " + tag);
    }
    if (git(cwd, "tag", "-l", tag)) {
      if (!retry || git(cwd, "rev-parse", `refs/tags/${tag}^{commit}`) !== commit) throw new Error(name + " 已有 " + tag);
    } else push.push(name);
  }
  mkdirSync(dist, { recursive: true });
  const output = promote ? mkdtempSync(join(dist, version + "-")) : resolve(input);
  if (promote) await promoteBuild(work, plugins, commits, version, output);
  if (dry) {
    const manifestSha256 = (await asset(output, "manifest.json")).sha256;
    writeFileSync(join(output, "verified.json"), JSON.stringify({ manifestSha256, tested: false, sourceTag: input }) + "\n");
    return;
  }

  // 跨仓不能原子推送。中断后固定版本、提交和验收清单，只补缺失的 tag。
  if (!retry) writeFileSync(pending, JSON.stringify({ command, version, commits, manifestSha256: checked?.sha }), { flag: "wx" });
  for (const name of push) {
    step = `推送 ${name} ${tag}`;
    run(join(work, name), "git", "push", "origin", commits[name] + ":refs/tags/" + tag);
  }
  // 跨仓操作耗时较长，上传前再次确认输出目录仍是验收过的那一份。
  if (checked && (await verified(output)).sha !== checked.sha) throw new Error("发布期间清单有变化");
  step = "上传并发布 " + tag;
  const manifest = checked?.manifest ?? JSON.parse(read(join(output, "manifest.json")));
  const { android, windows, linuxDaemon } = manifest;
  const platforms = ["macOS arm64", ...(windows ? ["Windows x64"] : []), ...(android ? ["Android arm64"] : []), ...(linuxDaemon ? ["Linux x64 daemon"] : [])];
  run(output, "gh", "release", "create", tag, "--repo", releases, "--title", version,
    "--notes", platforms.join(", "), ...(parsed.channel === "stable" ? ["--latest"] : ["--prerelease", "--latest=false"]),
    "manifest.json", dmg, zip, tgz, ...(manifest.incremental ? [patch, modules] : []), ...(windows ? [exe] : []), ...(android ? [apk] : []),
    ...(manifest.installer ? [installer] : []), ...(linuxDaemon ? [linuxTgz] : []));
  rmSync(pending);
}

const work = promote || action === "publish" ? mkdtempSync(join(tmpdir(), "tenon-release-")) : undefined;
try {
  if (work) await release(work);
  else if (action === "android-code") {
    step = "查询上一次 Android 发布";
    console.log(nextAndroidCode());
  }
  else if (action === "windows" || action === "linux") await registerBuild(resolve(input), base);
  else if (action === "android") await registerAndroid(resolve(input), resolve(base));
  else await packAlpha();
} catch (error) {
  console.error(`${step}失败：${error.message}`);
  if (work && !dry && existsSync(pending)) console.error("请先核对 GitHub Release，如有未发布的同名草稿，清理草稿后再重试。进度保存在 " + pending);
  console.error(`修复后重试：${command}`);
  process.exitCode = 1;
} finally {
  if (work) rmSync(work, { recursive: true, force: true });
}
