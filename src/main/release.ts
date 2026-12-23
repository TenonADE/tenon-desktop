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
interface ManifestAsset { name: string; sha256: string }
export interface Release { version: string; app: Asset; daemon: Asset }

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300000) }).catch(() => { throw new Error(t("update.download")); });
  if (!response.ok) throw new Error(t("update.download"));
  return response;
}

export async function latest(base = releases): Promise<Release> {
  const response = await download(base + "/latest/download/manifest.json");
  const { version, app, daemon } = await response.json() as {
    version: string; app: ManifestAsset; daemon: ManifestAsset;
  };
  if (!buildNumber(version)) throw new Error(t("update.invalid"));
  // 地址只由固定仓库、版本和已知文件名生成，清单不能指定其他下载主机。
  function asset(pkg: ManifestAsset, name: string) {
    if (pkg.name !== name || !/^[a-f0-9]{64}$/.test(pkg.sha256)) throw new Error(t("update.invalid"));
    return { url: base + "/download/v" + encodeURIComponent(version) + "/" + name, sha256: pkg.sha256 };
  }
  return { version, app: asset(app, "Tenon-arm64.zip"), daemon: asset(daemon, "daemon-arm64.tgz") };
}

export async function stageApp(release: Release, dir: string) {
  const zip = join(dir, "app.zip");
  const response = await download(release.app.url);
  if (!response.body) throw new Error(t("update.download"));
  const hash = createHash("sha256");
  const source = Readable.fromWeb(response.body);
  source.on("data", chunk => hash.update(chunk));
  await pipeline(source, createWriteStream(zip));
  if (hash.digest("hex") !== release.app.sha256) throw new Error(t("update.checksum"));
  const path = join(dir, "Tenon.app");
  await exec("/usr/bin/ditto", ["-x", "-k", zip, dir]);
  await exec("/usr/bin/codesign", ["--verify", "--deep", "--strict", path]).catch(() => { throw new Error(t("update.signature")); });
  const pkg = JSON.parse(await readFile(join(path, "Contents/Resources/daemon/package.json"), "utf8"));
  if (pkg.version !== release.version) throw new Error(t("update.invalid"));
}
