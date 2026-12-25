import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

/** 固定当前 daemon 进程读到的系统电脑名。 */
export function setComputerName(name) {
  const { spawnSync } = childProcess;
  childProcess.spawnSync = (file, ...rest) => file === "/usr/sbin/scutil" ? { status: 0, stdout: name } : spawnSync(file, ...rest);
  syncBuiltinESMExports();
}
