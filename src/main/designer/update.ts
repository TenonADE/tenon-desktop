// 设计版自己的更新。换包办法与正式版相同：在 App 旁边准备好新版，退出后由 launchd 任务替换，起不来就还原。
import { execFile } from "node:child_process";
import { constants, existsSync, realpathSync, writeFileSync } from "node:fs";
import { access, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import replaceScript from "../../../scripts/replace-app.sh?raw";
import type { DesignUpdate } from "../../shared/design";
import { t } from "../language";
import { downloadApp } from "../release";

interface Latest extends DesignUpdate { sha256: string; size: number }

const exec = promisify(execFile);
const bundle = "Tenon Design.app";
const stageName = /^\.tenon-[a-zA-Z0-9]{6}$/;
// 正式版启动时会清理只含它自己文件名的更新目录，用不同的名字，两边互不清理。
const zipName = "design.zip";
const installed = () => realpathSync(resolve(process.execPath, "../../.."));
const translocated = () => process.execPath.includes("/AppTranslocation/");
let available: Latest | undefined;
let installing = false;

// 标签与 replace-app.sh 一致。
const jobDomain = `gui/${process.getuid!()}`;
const jobLabel = (dir: string) => `ade.tenon.desktop.update.${dir.slice(-6)}`;
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const jobPlist = (dir: string, args: string[]) => `<plist version="1.0"><dict>
  <key>Label</key><string>${jobLabel(dir)}</string>
  <key>ProgramArguments</key><array>${args.map((arg) => `<string>${escape(arg)}</string>`).join("")}</array>
  <key>RunAtLoad</key><true/>
</dict></plist>
`;

// Electron 的 fs 把 app.asar 当成目录，删不掉含 App 的目录。
const remove = (dir: string) => exec("/bin/rm", ["-rf", dir]);

export async function checkUpdate(): Promise<DesignUpdate | null> {
  if (!__DESIGN_URL__) throw new Error("这个包没有配置更新地址");
  available = undefined;
  const response = await fetch(`${__DESIGN_URL__}/latest.json`, {
    headers: { Authorization: `Bearer ${__DESIGN_KEY__}` }, signal: AbortSignal.timeout(15_000),
  }).catch(() => { throw new Error("查不到新版，请检查网络后再试"); });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`查不到新版，服务器返回 ${response.status}`);
  const { build, sha256, size, notes } = await response.json() as Latest;
  if (!Number.isSafeInteger(build) || !Number.isSafeInteger(size) || size <= 0
    || !/^[a-f0-9]{64}$/.test(sha256) || typeof notes !== "string") throw new Error("更新信息有误，请稍后再试");
  if (build <= __DESIGN_BUILD__) return null;
  available = { build, sha256, size, notes };
  return { build, notes };
}

async function stageApp({ build, sha256, size }: Latest, dir: string, progress: (percent: number) => void) {
  const zip = join(dir, zipName);
  await downloadApp({ url: `${__DESIGN_URL__}/app/${build}.zip?key=${encodeURIComponent(__DESIGN_KEY__)}`, sha256, size }, zip, progress);
  await exec("/usr/bin/ditto", ["-x", "-k", zip, dir]);
  const path = join(dir, bundle);
  await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", path]).catch(() => { throw new Error(t("update.signature")); });
  const info = async (key: string) =>
    (await exec("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", join(path, "Contents/Info.plist")])).stdout.trim();
  if (await info("CFBundleIdentifier") !== "ade.tenon.design" || await info("CFBundleShortVersionString") !== `0.0.${build}`) {
    throw new Error("下载的安装包和更新信息对不上，已取消更新");
  }
}

/** 成功时 App 直接退出，不会返回。 */
export async function installUpdate(progress: (percent: number) => void): Promise<void> {
  if (!available) throw new Error(t("update.invalid"));
  if (installing) throw new Error(t("update.running"));
  installing = true;
  let dir: string | undefined;
  try {
    const target = installed();
    try {
      // 脚本只认这个包名，改过名的也要先放好。
      if (!app.isPackaged || translocated() || basename(target) !== bundle) throw new Error("Not installed");
      await access(target, constants.W_OK);
      dir = await mkdtemp(join(dirname(target), ".tenon-"));
    } catch { throw new Error("请先把 Tenon Design 拖进“应用程序”，再打开更新"); }
    await stageApp(available, dir, progress);
    const script = join(dir, "replace.sh");
    await writeFile(script, replaceScript.replaceAll("Tenon.app", bundle));
    const plist = join(dir, "job.plist");
    await writeFile(plist, jobPlist(dir, ["/bin/bash", script, String(process.pid), target]));
    // 子进程可能在 App 退出后被 macOS 一起结束，所以交给 launchd。
    await exec("/bin/launchctl", ["bootstrap", jobDomain, plist]);
  } catch (error) {
    if (dir) await remove(dir);
    throw error;
  } finally {
    installing = false;
  }
  app.exit();
}

/** 新版窗口就绪后告诉替换脚本，脚本才会删掉旧版。 */
export function confirmUpdate(): void {
  const stage = process.env.TENON_UPDATE_DIR;
  if (!app.isPackaged || !stage || dirname(stage) !== dirname(installed()) || !stageName.test(basename(stage))) return;
  delete process.env.TENON_UPDATE_DIR;
  writeFileSync(join(stage, "ready"), "", { flag: "wx" });
}

/** 清理上次中断留下的更新目录，替换任务还在运行的不动。 */
export async function cleanStages(): Promise<void> {
  if (!app.isPackaged || translocated()) return;
  const root = dirname(installed());
  for (const name of await readdir(root)) {
    const dir = join(root, name);
    if (!stageName.test(name) || !existsSync(join(dir, zipName))) continue;
    const job = `${jobDomain}/${jobLabel(dir)}`;
    const { stdout } = await exec("/bin/launchctl", ["print", job]).catch(() => ({ stdout: "" }));
    if (stdout && !/\bstate = not running\b/.test(stdout)) continue;
    await remove(dir);
    if (stdout) await exec("/bin/launchctl", ["bootout", job]);
  }
}
