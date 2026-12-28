import { randomUUID } from "node:crypto";
import { constants, lstatSync, readdirSync, statfsSync, unlinkSync, writeFileSync, type Stats } from "node:fs";
import { lstat, mkdir, open, readdir, statfs, unlink } from "node:fs/promises";
import { join } from "node:path";

const day = 86_400_000;
export const minFree = 256 * 1024 ** 2;
const limits = { daily: 10_000_000, test: 20_000_000 };
export type Category = keyof typeof limits;
type File = { path: string; size: number; time: number };

export async function freeBytes(dir: string) {
  checkDirectory(await lstat(dir));
  const { bavail, bsize } = await statfs(dir);
  return bavail * bsize;
}

export async function prepare(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform === "win32") return checkDirectory(await lstat(dir));
  const handle = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    checkDirectory(await handle.stat());
    await handle.chmod(0o700);
  } finally {
    await handle.close();
  }
}

function checkDirectory(stat: Stats) {
  if (!stat.isDirectory() || (process.platform !== "win32" && stat.uid !== process.getuid?.())) throw new Error("Unsafe log directory");
}

function fileInfo(path: string, time: string, stat: Stats) {
  if (!stat.isFile() || stat.nlink !== 1 || (process.platform !== "win32" && stat.uid !== process.getuid?.())) throw new Error("Unsafe log file");
  return { path, size: stat.size, time: Math.min(Number(time), stat.mtimeMs) };
}

// 常规写入经过异步队列。重启和写入失败后另起一份，避免把新记录接在半行后面。
export class LogFiles {
  private files: File[] = [];
  private active?: File;
  private writing?: File;
  private match: RegExp;
  constructor(private dir: string, private kind: Category) {
    this.match = new RegExp("^" + kind + "-(\\d+)-[a-f0-9-]+\\.jsonl$");
  }

  get size() { return this.files.reduce((total, file) => total + file.size, 0); }

  async scan(clear = false) {
    const found: File[] = [];
    for (const name of await readdir(this.dir)) {
      const time = this.match.exec(name)?.[1];
      if (!time) continue;
      const path = join(this.dir, name);
      const stat = await lstat(path);
      found.push(fileInfo(path, time, stat));
      if (process.platform !== "win32" && (stat.mode & 0o077)) {
        const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
        try { await handle.chmod(0o600); } finally { await handle.close(); }
      }
    }
    this.files = found.sort((a, b) => a.time - b.time);
    this.active = undefined;
    await this.trim(0, clear);
  }

  // 进程即将退出，不能等异步队列。另建文件，避免和正在写的半行拼接。
  crash(line: string) {
    const dir = lstatSync(this.dir);
    checkDirectory(dir);
    if (process.platform !== "win32" && (dir.mode & 0o077)) return;
    const { bavail, bsize } = statfsSync(this.dir);
    if (bavail * bsize < minFree) return;
    const files: File[] = [];
    let total = Buffer.byteLength(line);
    if (total > limits[this.kind]) return;
    for (const name of readdirSync(this.dir)) {
      const time = this.match.exec(name)?.[1];
      if (!time) continue;
      const path = join(this.dir, name);
      const file = fileInfo(path, time, lstatSync(path));
      // 已交给文件系统的批次可能还没有反映在 stat 中。
      if (this.writing?.path === path) file.size = Math.max(file.size, this.writing.size);
      files.push(file);
      total += file.size;
    }
    for (const file of files.sort((a, b) => a.time - b.time)) {
      if (total <= limits[this.kind]) break;
      unlinkSync(file.path);
      total -= file.size;
    }
    const path = join(this.dir, this.kind + "-" + Date.now() + "-" + randomUUID() + ".jsonl");
    writeFileSync(path, line, { mode: 0o600, flag: "wx" });
  }

  private async trim(extra: number, clear = false) {
    const cutoff = Date.now() - (this.kind === "daily" ? 7 : 3) * day;
    let total = this.size + extra;
    while (this.files.length) {
      const first = this.files[0]!;
      if (!clear && total <= limits[this.kind] && first.time > cutoff) break;
      await unlink(first.path);
      total -= first.size;
      this.files.shift();
      if (this.active === first) this.active = undefined;
    }
  }

  async append(lines: string[]) {
    if (!lines.length) return;
    const data = lines.join("");
    const bytes = Buffer.byteLength(data);
    if (bytes > limits[this.kind]) throw new Error("Log batch exceeds budget");
    if (this.active && this.active.size + bytes > 2_000_000) await this.scan();
    await this.trim(bytes);
    const time = Date.now();
    const file = this.active ?? { path: join(this.dir, this.kind + "-" + time + "-" + randomUUID() + ".jsonl"), time, size: 0 };
    const flags = constants.O_WRONLY | constants.O_NOFOLLOW | (this.active ? constants.O_APPEND : constants.O_CREAT | constants.O_EXCL);
    const handle = await open(file.path, flags, 0o600);
    this.writing = { ...file, size: file.size + bytes };
    try {
      if (this.active) fileInfo(file.path, String(time), await handle.stat());
      await handle.writeFile(data);
    } finally {
      this.writing = undefined;
      await handle.close();
    }
    if (!this.active) this.files.push(file);
    this.active = file;
    file.size += bytes;
  }
}
