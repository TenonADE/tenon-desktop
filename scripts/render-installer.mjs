import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseVersion } from "../src/shared/version.ts";

export function renderInstaller(build, output, version) {
  const parsed = parseVersion(version);
  if (!parsed || parsed.digest) throw new Error("安装版本无效");
  const read = file => readFileSync(join(build, "scripts", file), "utf8");
  const script = read("install.sh").replace("@TENON_VERSION@", version)
    .replace("# @TENON_SETUP@", () => read("install-service.mjs"));
  writeFileSync(join(output, "install.sh"), script, { mode: 0o755, flag: "wx" });
}
