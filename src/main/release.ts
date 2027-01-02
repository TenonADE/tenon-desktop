import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { session } from "electron";
import { channels, newerThan, parseVersion, type UpdateChannel } from "../shared/version";
import { t } from "./language";

const exec = promisify(execFile);
const releases = "https://github.com/TenonADE/tenon-releases/releases";
const api = "https://api.github.com/repos/TenonADE/tenon-releases/releases";
interface Asset { url: string; sha256: string }
interface ManifestAsset { name: string; sha256: string; size: number }
interface DaemonAsset extends Asset { version: string }
export interface Release { version: string; incremental?: unknown; app: Asset & { size: number }; daemon: DaemonAsset; linuxDaemon?: DaemonAsset; windowsRuntime?: string }

async function download(url: string, signal: AbortSignal) {
  // 默认会话为隔离插件禁用了联网。更新使用跟随系统代理的独立内存会话。
  const updates = session.fromPartition("tenon-updates", { cache: false });
  const response = await updates.fetch(url, { signal, credentials: "omit" }).catch(() => { throw new Error(t("update.download")); });
  if (!response.ok) throw new Error(t("update.download"));
  return response;
}

interface Entry { tag_name: string; draft: boolean; prerelease: boolean; assets?: { name: string }[] }
const windowsInstaller = "Tenon-windows-x64.exe";

export async function latest(channel: UpdateChannel, base = releases, index = api, windows = process.platform === "win32"): Promise<Release | undefined> {
  const signal = AbortSignal.timeout(15_000);
  let version: string | undefined;
  // GitHub 按发布时间分页，旧分支的正式版也可能比新分支的内测版发布得晚。
  for (let page = 1; ; page++) {
    const response = await download(index + "?per_page=100&page=" + page, signal);
    const entries = await response.json() as Entry[];
    if (!Array.isArray(entries)) throw new Error(t("update.invalid"));
    for (const { tag_name, draft, prerelease, assets } of entries) {
      if (draft || !tag_name.startsWith("v")) continue;
      if (windows && !assets?.some(file => file.name === windowsInstaller)) continue;
      const candidate = tag_name.slice(1);
      const parsed = parseVersion(candidate);
      if (!parsed || parsed.digest || prerelease !== (parsed.channel !== "stable")) continue;
      if (channels.indexOf(parsed.channel) > channels.indexOf(channel)) continue;
      if (!version || newerThan(candidate, version)) version = candidate;
    }
    if (entries.length < 100) break;
  }
  if (!version) return;
  const prefix = base + "/download/v" + version + "/";
  const response = await download(prefix + "manifest.json", signal);
  const manifest = await response.json() as {
    version: string; app: ManifestAsset; daemon: ManifestAsset & { version: string }; linuxDaemon?: ManifestAsset & { version: string };
    windows?: ManifestAsset & { runtime: string }; incremental?: unknown;
  };
  const { daemon, linuxDaemon } = manifest;
  if (linuxDaemon && (!parseVersion(linuxDaemon.version)?.digest || !linuxDaemon.version.startsWith(version + "+"))) throw new Error(t("update.invalid"));
  const app = windows ? manifest.windows : manifest.app;
  const runtime = manifest.windows?.runtime;
  if (windows && (!runtime || !parseVersion(runtime)?.digest || !runtime.startsWith(version + "+"))) throw new Error(t("update.invalid"));
  if (manifest.version !== version || !app || !Number.isSafeInteger(app.size) || app.size <= 0 ||
    !parseVersion(daemon?.version)?.digest || !daemon.version.startsWith(version + "+")) throw new Error(t("update.invalid"));
  // 地址只由固定仓库、版本和已知文件名生成，清单不能指定其他下载主机。
  function asset(pkg: ManifestAsset, name: string) {
    if (pkg.name !== name || !/^[a-f0-9]{64}$/.test(pkg.sha256)) throw new Error(t("update.invalid"));
    return { url: prefix + name, sha256: pkg.sha256 };
  }
  return {
    version, app: { ...asset(app, windows ? windowsInstaller : "Tenon-arm64.zip"), size: app.size },
    ...(!windows && manifest.incremental ? { incremental: manifest.incremental } : {}),
    ...(windows && runtime && { windowsRuntime: runtime }),
    daemon: { ...asset(daemon, "daemon-arm64.tgz"), version: daemon.version },
    ...(linuxDaemon && { linuxDaemon: { ...asset(linuxDaemon, "daemon-linux-x64.tgz"), version: linuxDaemon.version } }),
  };
}

/** 只限制连续无数据的时间，慢速连接每收到一块就重新计时。 */
export async function downloadApp(asset: Release["app"], file: string, progress: (percent: number) => void, idleMs = 30_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), idleMs);
  const hash = createHash("sha256");
  let received = 0;
  let percent = 0;
  try {
    progress(0);
    const response = await download(asset.url, controller.signal);
    if (!response.body) throw new Error(t("update.download"));
    const source = Readable.fromWeb(response.body);
    source.on("data", (chunk: Buffer) => {
      timer.refresh();
      hash.update(chunk);
      received += chunk.length;
      if (received > asset.size) return source.destroy(new Error(t("update.checksum")));
      const next = Math.min(100, Math.floor(received * 100 / asset.size));
      if (next !== percent) progress(next);
      percent = next;
    });
    await pipeline(source, createWriteStream(file));
  } catch (error) {
    if (controller.signal.aborted) throw new Error(t("update.stalled"), { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (received !== asset.size || hash.digest("hex") !== asset.sha256) throw new Error(t("update.checksum"));
}

async function verifyApp(path: string, version: string) {
  await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", path]).catch(() => { throw new Error(t("update.signature")); });
  const pkg = JSON.parse(await readFile(join(path, "Contents/Resources/daemon/package.json"), "utf8"));
  if (pkg.version !== version) throw new Error(t("update.invalid"));
}

interface Updater {
  stageIncremental(
    value: unknown, installed: string, dir: string,
    download: (asset: ManifestAsset, file: string, offset: number, total: number) => Promise<void>,
    verify: (path: string) => Promise<void>,
  ): Promise<boolean>;
}

export async function stageApp(release: Release, dir: string, progress: (percent: number) => void, idleMs?: number, installed?: string) {
  const verify = (path: string) => verifyApp(path, release.daemon.version);
  if (installed && release.incremental) {
    // 只加载当前 App 随包的模块，组件里的任何代码均不执行。旧版只有全量更新。
    const helper = process.resourcesPath
      ? pathToFileURL(join(process.resourcesPath, "daemon/dist/update/mac-incremental.js"))
      : new URL("../../../daemon/dist/update/mac-incremental.js", import.meta.url);
    const updater: Updater | undefined = await import(/* @vite-ignore */ helper.href).catch(() => undefined);
    if (await updater?.stageIncremental(release.incremental, installed, dir, (asset, file, offset, total) => {
      const url = new URL(asset.name, release.app.url).href;
      return downloadApp({ url, size: asset.size, sha256: asset.sha256 }, file,
        percent => progress(Math.floor((offset * 100 + asset.size * percent) / total)), idleMs);
    }, verify)) return;
  }
  const zip = join(dir, "app.zip");
  await downloadApp(release.app, zip, progress, idleMs);
  await exec("/usr/bin/ditto", ["-x", "-k", zip, dir]);
  await verify(join(dir, "Tenon.app"));
}
