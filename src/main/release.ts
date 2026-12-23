import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { t } from "./language";

const exec = promisify(execFile);
const releases = "https://github.com/TenonADE/tenon-releases/releases";
const pattern = /^\d+\.\d+\.\d+-(\d{17})\+[a-f0-9]{12}$/;
export const buildNumber = (version: string) => pattern.exec(version)?.[1] ?? "";
interface Asset { url: string; sha256: string }
interface ManifestAsset { name: string; sha256: string; size: number }
export interface Release { version: string; app: Asset & { size: number }; daemon: Asset }

async function download(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal }).catch(() => { throw new Error(t("update.download")); });
  if (!response.ok) throw new Error(t("update.download"));
  return response;
}

export async function latest(base = releases): Promise<Release> {
  const response = await download(base + "/latest/download/manifest.json", AbortSignal.timeout(15_000));
  const { version, app, daemon } = await response.json() as {
    version: string; app: ManifestAsset; daemon: ManifestAsset;
  };
  if (!buildNumber(version) || !Number.isSafeInteger(app.size) || app.size <= 0) throw new Error(t("update.invalid"));
  // 地址只由固定仓库、版本和已知文件名生成，清单不能指定其他下载主机。
  function asset(pkg: ManifestAsset, name: string) {
    if (pkg.name !== name || !/^[a-f0-9]{64}$/.test(pkg.sha256)) throw new Error(t("update.invalid"));
    return { url: base + "/download/v" + encodeURIComponent(version) + "/" + name, sha256: pkg.sha256 };
  }
  return { version, app: { ...asset(app, "Tenon-arm64.zip"), size: app.size }, daemon: asset(daemon, "daemon-arm64.tgz") };
}

/** 只限制连续无数据的时间，慢速连接每收到一块就重新计时。 */
export async function downloadApp(asset: Release["app"], zip: string, progress: (percent: number) => void, idleMs = 30_000) {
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
      const next = Math.min(100, Math.floor(received * 100 / asset.size));
      if (next !== percent) progress(next);
      percent = next;
    });
    await pipeline(source, createWriteStream(zip));
  } catch (error) {
    if (controller.signal.aborted) throw new Error(t("update.stalled"), { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (hash.digest("hex") !== asset.sha256) throw new Error(t("update.checksum"));
}

export async function stageApp(release: Release, dir: string, progress: (percent: number) => void, idleMs?: number) {
  const zip = join(dir, "app.zip");
  await downloadApp(release.app, zip, progress, idleMs);
  const path = join(dir, "Tenon.app");
  await exec("/usr/bin/ditto", ["-x", "-k", zip, dir]);
  await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", path]).catch(() => { throw new Error(t("update.signature")); });
  const pkg = JSON.parse(await readFile(join(path, "Contents/Resources/daemon/package.json"), "utf8"));
  if (pkg.version !== release.version) throw new Error(t("update.invalid"));
}
