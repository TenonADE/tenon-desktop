// electron-builder 还不能直接输出 ULMO。校验通过后才原子替换，发布清单读取最终文件。
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

export default function artifactBuildCompleted({ file }) {
  if (!file.endsWith(".dmg")) return;
  const work = mkdtempSync(join(dirname(file), ".ulmo-"));
  const image = join(work, "image.dmg");
  try {
    execFileSync("/usr/bin/hdiutil", ["convert", file, "-format", "ULMO", "-o", image, "-quiet"]);
    execFileSync("/usr/bin/hdiutil", ["verify", image, "-quiet"]);
    renameSync(image, file);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
