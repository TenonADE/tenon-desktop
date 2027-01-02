import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LOCAL_HOST, type CacheRequest } from "../shared/bridge";

const key = (id: string) => createHash("sha256").update(id).digest("hex");
const body = (id: string) => key(id) + ".chat";

type Request = CacheRequest | { hostId: string; deleted: string[] };

/** 应用私有、可随时丢弃。所有操作串行，移除电脑和裁剪一定在已提交的写入之后。 */
export class ContentCache {
  private pending?: Promise<string | undefined>;
  private bodies?: Map<string, number>;

  constructor(private readonly root: string, private readonly home: string, private readonly limit = 1024 ** 3) {}

  /** 窗口卸载后等最后一次原子替换完成。 */
  get draining() {
    return this.pending;
  }

  async access(request: Request) {
    const run = (this.pending ?? Promise.resolve()).then(() => this.apply(request)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") console.warn("Content cache unavailable", error.code);
      return undefined;
    });
    this.pending = run;
    const value = await run;
    if (this.pending === run) this.pending = undefined;
    return value;
  }

  private async index() {
    if (this.bodies) return this.bodies;
    const entries: { path: string; size: number; at: number }[] = [];
    // 一次启动只扫描一次文件属性，不读取历史正文。
    for (const host of await readdir(this.root, { withFileTypes: true })) {
      if (!host.isDirectory()) continue;
      const dir = join(this.root, host.name);
      for (const name of await readdir(dir)) {
        if (!name.endsWith(".chat")) continue;
        const path = join(dir, name);
        const { size, mtimeMs } = await stat(path);
        entries.push({ path, size, at: mtimeMs });
      }
    }
    return this.bodies = new Map(entries.sort((a, b) => a.at - b.at).map(({ path, size }) => [path, size]));
  }

  private async apply(request: Request): Promise<string | undefined> {
    const { hostId } = request;
    const dir = join(this.root, key(hostId === LOCAL_HOST ? "local:" + this.home : hostId));
    if ("forget" in request) {
      await rm(dir, { recursive: true, force: true });
      this.bodies = undefined;
      return;
    }
    // 关窗期间收到永久删除。只清掉对应对话，其余会话的离线副本和阅读位置保留。
    if ("deleted" in request) {
      const deleted = new Set(request.deleted);
      for (const id of deleted) {
        const path = join(dir, body(id));
        await rm(path, { force: true });
        this.bodies?.delete(path);
      }
      const text = await this.apply({ hostId, entry: "list" });
      if (!text) return;
      const list = JSON.parse(text);
      list.sessions = list.sessions.filter(({ id }: { id: string }) => !deleted.has(id));
      list.agents = list.agents.filter((id: string) => !deleted.has(id));
      for (const id of deleted) {
        delete list.positions[id];
        delete list.activities?.[id];
      }
      return this.apply({ hostId, entry: "list", write: JSON.stringify(list) });
    }
    if ("keep" in request) {
      const keep = new Set(request.keep.map(body));
      for (const name of await readdir(dir)) {
        if (!name.endsWith(".chat") || keep.has(name)) continue;
        const path = join(dir, name);
        await rm(path, { force: true });
        this.bodies?.delete(path);
      }
      return;
    }
    const { entry, write } = request;
    const chat = typeof entry === "object";
    const path = join(dir, chat ? body(entry.sessionId) : entry === "list" ? "list.json" : "usage.json");
    if (write === undefined) {
      const text = await readFile(path, "utf8");
      if (chat) {
        const now = new Date();
        await utimes(path, now, now);
        const records = await this.index();
        records.delete(path);
        records.set(path, Buffer.byteLength(text));
      }
      return text;
    }
    const size = Buffer.byteLength(write);
    if (chat && size > this.limit) return;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(path + ".tmp", write, { mode: 0o600 });
    await rename(path + ".tmp", path);
    if (!chat) return;
    const records = await this.index();
    records.delete(path);
    records.set(path, size);
    let total = 0;
    for (const bytes of records.values()) total += bytes;
    if (total <= this.limit) return;
    for (const [old, bytes] of records) {
      await rm(old, { force: true });
      records.delete(old);
      total -= bytes;
      if (total <= this.limit) return;
    }
  }
}
