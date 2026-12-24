import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LogStatus } from "@tenonade/protocol";
import type { RendererLog } from "../../shared/logging";
import type { UpdateChannel } from "../../shared/version";
import { freeBytes, LogFiles, minFree, prepare, type Category } from "./files";
import { exception, rendererRecord } from "./redact";

const hour = 3_600_000;
const maxQueue = 1_000_000;

export class Logs {
  private dir: string;
  private state: string;
  private daily: LogFiles;
  private test: LogFiles;
  // 0 为关闭，内测版打开时为 Infinity。
  private expires = 0;
  private dirty = false;
  private stopped = false;
  private closed = false;
  private nextScan = 0;
  private timer?: NodeJS.Timeout;
  private work = Promise.resolve();
  private scheduled = false;
  private queue = { daily: [] as string[], test: [] as string[] };
  private bytes = 0;
  private dropped = { daily: 0, test: 0 };
  constructor(root: string, private level: UpdateChannel, private space = freeBytes, private onStop?: () => void) {
    this.dir = join(root, "logs");
    this.state = join(root, "test-logging-until");
    this.daily = new LogFiles(this.dir, "daily");
    this.test = new LogFiles(this.dir, "test");
  }

  async start() {
    process.on("uncaughtExceptionMonitor", this.crash);
    await this.maintain();
    if (!this.closed) this.timer = setInterval(() => void this.maintain(), 60_000).unref();
    return this;
  }

  // monitor 同时收到默认会终止进程的 rejection，不接管 Node 的退出行为。
  private crash = (err: Error, origin: NodeJS.UncaughtExceptionOrigin) => {
    if (this.stopped) return;
    try {
      const row = { time: Date.now(), msg: "Main exception", origin, ...exception(err) };
      this.daily.crash(JSON.stringify(row) + "\n");
    } catch { /* 日志失败不能覆盖原始异常。 */ }
  };

  private serial(action: () => Promise<void>) {
    return this.work = this.work.then(action).catch(() => this.stop());
  }

  private stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.onStop?.();
  }

  private async checkSpace() {
    const free = await this.space(this.dir);
    if (free < minFree) this.stop();
    return free >= minFree;
  }

  // 内测版只在用户关掉时留下 0，测试版只在打开时留下到期时间。
  private async persist() {
    if (this.level === "alpha" ? this.expires : this.expires <= Date.now()) {
      await rm(this.state, { force: true });
    } else {
      const temp = this.state + "." + randomUUID();
      try {
        await writeFile(temp, String(this.expires), { mode: 0o600, flag: "wx" });
        await rename(temp, this.state);
      } catch (err) {
        await rm(temp, { force: true });
        throw err;
      }
    }
    this.dirty = false;
  }

  maintain() {
    return this.serial(async () => {
      if (this.stopped || Date.now() >= this.nextScan) {
        await prepare(this.dir);
        await this.daily.scan();
        await this.test.scan();
        if (!this.dirty && this.level !== "stable") {
          const handle = await open(this.state, constants.O_RDONLY | constants.O_NOFOLLOW).catch(err => {
            if (err.code !== "ENOENT") throw err;
          });
          try {
            const until = handle && Number(await handle.readFile("utf8"));
            if (this.level === "alpha") this.expires = until === 0 ? 0 : Infinity;
            else this.expires = until && Number.isSafeInteger(until) && until <= Date.now() + 2 * hour ? until : 0;
          } finally {
            await handle?.close();
          }
        }
        this.nextScan = Date.now() + hour;
      }
      if (!await this.checkSpace()) return;
      if (this.dirty) await this.persist();
      if (this.stopped) {
        await this.daily.append([JSON.stringify({ time: Date.now(), msg: "Logging resumed" }) + "\n"]);
        this.stopped = false;
      }
    });
  }

  // 主进程只传固定事件和已选出的元数据。渲染层的记录另过白名单。
  dailyEvent(msg: string, fields: object = {}) {
    this.enqueue("daily", JSON.stringify({ time: Date.now(), msg, ...fields }) + "\n");
  }

  renderer(event: RendererLog) {
    if (this.stopped || this.closed) return;
    const testing = this.expires > Date.now();
    const row = rendererRecord(event, testing);
    if (!row) return;
    if (row.daily) this.dailyEvent(row.daily, row.fields);
    if (testing && row.detail) this.enqueue("test", JSON.stringify({ time: Date.now(), msg: row.detail, ...row.fields, ...row.extra }) + "\n");
  }

  private enqueue(kind: Category, line: string) {
    if (this.closed || this.stopped) return;
    const size = Buffer.byteLength(line);
    if (kind === "daily") {
      while (this.bytes + size > maxQueue && this.queue.test.length) {
        this.bytes -= Buffer.byteLength(this.queue.test.pop()!);
        this.dropped.test++;
      }
    }
    if (this.bytes + size > maxQueue) this.dropped[kind]++;
    else {
      this.queue[kind].push(line);
      this.bytes += size;
    }
    if (this.scheduled) return;
    this.scheduled = true;
    void this.serial(async () => {
      this.scheduled = false;
      const { daily, test } = this.queue;
      this.queue = { daily: [], test: [] };
      this.bytes = 0;
      if (this.dropped.daily || this.dropped.test) {
        daily.push(JSON.stringify({ time: Date.now(), msg: "Log records dropped", ...this.dropped }) + "\n");
        this.dropped = { daily: 0, test: 0 };
      }
      if (this.stopped || !await this.checkSpace()) return;
      await this.daily.append(daily);
      await this.test.append(test);
    });
  }

  async status(action?: "clear" | boolean): Promise<LogStatus> {
    await this.serial(async () => {
      if (action === "clear") {
        await prepare(this.dir);
        await this.daily.scan(true);
        await this.test.scan(true);
      } else if (typeof action === "boolean" && this.level !== "stable") {
        this.expires = !action ? 0 : this.level === "alpha" ? Infinity : Date.now() + 2 * hour;
        this.dirty = true;
        if (!action || await this.checkSpace()) await this.persist();
      }
    });
    const testEnabled = this.expires > Date.now();
    // 协议要求打开时必有到期时间，内测版每次查询都往后顺延。
    return { type: "LogStatus", testEnabled, ...(testEnabled && { testExpiresAt: Math.min(this.expires, Date.now() + 2 * hour) }),
      sizeBytes: this.daily.size + this.test.size, writeStopped: this.stopped };
  }

  async close() {
    process.off("uncaughtExceptionMonitor", this.crash);
    clearInterval(this.timer);
    this.closed = true;
    await this.work;
  }
}
