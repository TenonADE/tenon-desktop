// Windows 可执行文件的图标、版本和签名写入后再取摘要。卸载程序由 NSIS 在安装时生成。
import { createHash } from "node:crypto";
import { createReadStream, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

export default async function afterSign({ electronPlatformName, appOutDir }) {
  if (electronPlatformName !== "win32") return;
  const files = Object.create(null);
  for (const entry of readdirSync(appOutDir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const name = relative(appOutDir, path).replaceAll("\\", "/");
    if (entry.isDirectory()) files[name] = "";
    else {
      if (!entry.isFile()) throw new Error("Unexpected Windows installation entry: " + name);
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      files[name] = hash.digest("hex");
    }
  }
  writeFileSync(join(appOutDir, "resources/tenon-files.json"), JSON.stringify(files), { flag: "wx" });
}
