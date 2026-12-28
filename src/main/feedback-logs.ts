// 反馈附带的本机日志。直接读文件，后台服务起不来时也能带上。
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { FEEDBACK_MAX_FILE_BYTES } from "@tenonade/protocol/feedback";
import type { LocalLogs } from "../shared/bridge";

const compress = promisify(gzip);
const day = 86_400_000;

/** 压缩后不超过 limit，超出时丢掉较早的整行。没有内容时返回 undefined。 */
export async function packLines(lines: string[], limit: number = FEEDBACK_MAX_FILE_BYTES.log): Promise<Uint8Array | undefined> {
  let rest = lines;
  while (rest.length) {
    const data = await compress(rest.join("\n") + "\n");
    if (data.length <= limit) return data;
    // 按这次的压缩率估算能留多少行，每次至少丢一成，几次就能收敛。
    rest = rest.slice(Math.ceil(rest.length * (1 - 0.9 * limit / data.length)));
  }
}

/** 日常和测试日志最近 24 小时的记录，按时间合在一起。 */
export async function recentLines(dir: string, now = Date.now()): Promise<string[]> {
  const since = now - day;
  const rows: { time: number; line: string }[] = [];
  const names = await readdir(dir).catch(() => []);
  for (const name of names) {
    if (!/^(daily|test)-\d+-[a-f0-9-]+\.jsonl$/.test(name)) continue;
    const path = join(dir, name);
    try {
      if ((await stat(path)).mtimeMs < since) continue;
      for (const line of (await readFile(path, "utf8")).split("\n")) {
        const time = Number(/"time":(\d+)/.exec(line)?.[1]);
        // 正在写的半行不要。
        if (time >= since && line.endsWith("}")) rows.push({ time, line });
      }
    } catch {
      // 读的同时可能被轮转删掉。
    }
  }
  return rows.sort((a, b) => a.time - b.time).map(({ line }) => line);
}

const read = async (root: string) => packLines(await recentLines(join(root, "logs")));

export async function localLogs(userData: string, daemon: boolean): Promise<LocalLogs> {
  return {
    desktop: await read(userData),
    daemon: daemon ? await read(process.env.TENON_HOME || join(homedir(), ".tenon")) : undefined,
  };
}
