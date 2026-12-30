import type { JsonValue, PanelHost, PanelToPage } from "@tenonade/protocol/panel";
import { readCache, writeCache } from "@/lib/content-cache";
import { useApp } from "@/state/store";
import { PanelHosts } from "./panel-hosts";

type Payload = Record<string, JsonValue>;
type Post = (message: PanelToPage) => void;
const object = (value: unknown): value is Payload => !!value && typeof value === "object" && !Array.isArray(value);

/** 各 UTC 日的压缩记录。旧插件发来的一批全量记录放在 full，不参与摘要比较。 */
interface SavedUsage {
  since: number;
  at: number;
  days: Record<string, string>;
  blocks: Record<string, string[]>;
}

interface Load {
  id: number;
  since: number;
  blocks: SavedUsage["blocks"];
  revision?: number;
}

function complete({ days, blocks }: SavedUsage) {
  return object(days) && object(blocks) &&
    Object.keys(days).every(day => Array.isArray(blocks[day]) && blocks[day].length) &&
    Object.entries(blocks).every(([day, chunks]) => (day === "full" || typeof days[day] === "string") &&
      Array.isArray(chunks) && chunks.every(chunk => typeof chunk === "string"));
}

/** 一个数据通道。渲染页和插件各有一套请求 ID，页面关掉时允许插件传完这一批。 */
class UsageSource {
  channel?: number;
  saved?: SavedUsage;
  load?: Load;
  private revision?: number;
  private scan?: Payload;
  private viewer?: number;
  private shown?: SavedUsage;
  private queue: Payload[] = [];
  private credit = 4;

  constructor(public host: PanelHost, private readonly owner: UsageChannels) {}

  async start() {
    const saved = await readCache<SavedUsage>(this.host.id, "usage");
    if (saved?.at && Number.isFinite(saved.since) && complete(saved)) this.saved = saved;
    if (!this.owner.current(this)) return;
    if (this.saved || this.host.channel !== undefined) this.channel = this.owner.next++;
    this.owner.publish();
  }

  /** 重连只换插件连接。页面还在显示上次收齐的记录，保留它的通道和基准。 */
  rebind(host: PanelHost) {
    this.host = { ...host };
    this.load = undefined;
    this.revision = undefined;
    this.scan = undefined;
    if (this.viewer !== undefined && this.saved) {
      const id = this.viewer;
      this.viewer = undefined;
      this.queue = [];
      this.show(id, this.saved, this.shown === this.saved ? [] : undefined, true);
    }
  }

  detach() {
    this.viewer = undefined;
    this.shown = undefined;
    this.queue = [];
    this.credit = 4;
  }

  drain(count = 0) {
    this.credit += count;
    while (this.queue.length && this.credit > 0 && this.owner.post) {
      this.credit--;
      this.owner.post({ type: "message", payload: this.queue.shift()!, channel: this.channel });
    }
  }

  private show(id: number, saved: SavedUsage, replaceDays?: number[], local = false) {
    this.shown = saved;
    this.queue.push(!local && this.scan ? this.scan :
      { type: "scan", done: 0, total: 0, failed: 0, running: false, at: saved.at, since: saved.since });
    const changed = replaceDays && new Set(replaceDays);
    const days = Object.keys(saved.blocks).sort((a, b) => Number(a) - Number(b));
    for (const day of days) {
      if (changed && !changed.has(Number(day))) continue;
      for (const data of saved.blocks[day]!) this.queue.push({ type: "batch", id, data });
    }
    this.queue.push({ type: "done", id, ...(replaceDays && { replaceDays }) });
    this.drain();
  }

  async send(message: JsonValue) {
    const { saved, host } = this;
    const stream = host.channel === undefined ? undefined : this.owner.live.stream(host.channel);
    if (!object(message)) throw new Error("Invalid usage query");
    if (message.type === "cancel") return stream?.send({ type: "cancel" });
    const { type, id, since, refresh } = message;
    if (type !== "query" || typeof id !== "number" || typeof since !== "number") throw new Error("Invalid usage query");
    this.queue = [];
    this.viewer = undefined;
    if (saved && (!stream || (refresh === undefined && saved.since <= since))) {
      return this.show(id, saved, undefined, true);
    }
    if (!stream) throw new Error("Usage unavailable");
    this.viewer = id;
    if (!refresh) this.shown = undefined;
    // 保留看过的最宽范围。否则在「全部」切回「最近」后重开，离线时会丢掉老记录。
    const start = Math.min(since, saved?.since ?? since);
    if (this.load?.since === start) return;
    const revision = start === saved?.since ? this.revision : undefined;
    const load = this.load = { id: this.owner.next++, since: start, blocks: {}, revision };
    try {
      await stream.send({ type: "query", id: load.id, since: start, days: saved?.days ?? {},
        ...(revision !== undefined && { revision }), ...(typeof refresh === "boolean" && { refresh }) });
    } catch {
      if (this.load === load) this.finish();
    }
  }

  receive(message: JsonValue) {
    if (!object(message)) return;
    if (message.type === "scan") {
      this.scan = message;
      if (this.viewer !== undefined) {
        this.queue.push(message);
        this.drain();
      }
      return;
    }
    const { load, saved } = this;
    if (!load || message.id !== load.id) return;
    if (message.type === "blocks" && Array.isArray(message.blocks)) {
      for (const block of message.blocks) {
        if (!object(block) || typeof block.day !== "number" || typeof block.data !== "string") return this.finish();
        (load.blocks[block.day] ??= []).push(block.data);
      }
      return;
    }
    if (message.type === "batch" && typeof message.data === "string") {
      (load.blocks.full ??= []).push(message.data);
      return;
    }
    if (message.type !== "done") return this.finish();
    const at = typeof this.scan?.at === "number" ? this.scan.at : 0;
    if (!at && saved) return this.finish();
    const unchanged = saved && load.revision !== undefined && message.revision === load.revision;
    const days = unchanged ? saved.days : object(message.days) ? message.days as Record<string, string> : {};
    const next = { since: load.since, at, days, blocks: load.blocks };
    let replace: number[] | undefined;
    if ((unchanged || message.days) && saved && !saved.blocks.full) {
      replace = [];
      for (const day of new Set([...Object.keys(saved.days), ...Object.keys(days)])) {
        if (saved.days[day] === days[day]) next.blocks[day] = saved.blocks[day]!;
        else replace.push(Number(day));
      }
    }
    if (!complete(next)) return this.finish();
    this.revision = (unchanged || message.days) && typeof message.revision === "number" ? message.revision : undefined;
    if (at) {
      this.saved = next;
      if (replace?.length !== 0 || saved?.since !== next.since) void writeCache(this.host.id, "usage", next);
    }
    this.finish(next, this.shown === saved && saved?.since === load.since ? replace : undefined);
  }

  private finish(snapshot?: SavedUsage, replace?: number[]) {
    this.load = undefined;
    const id = this.viewer;
    this.viewer = undefined;
    if (id !== undefined) {
      if (snapshot) this.show(id, snapshot, replace);
      else {
        this.queue.push({ type: "error", id });
        this.drain();
      }
    }
    this.owner.closeIdle();
  }
}

/** 只接管内置用量页的数据通道，页面、价格和更新价格仍走本机主通道。 */
export class UsageChannels {
  next = 1;
  post?: Post;
  private sources = new Map<string, UsageSource>();
  private unwatch?: () => void;
  private first = false;
  readonly live = new PanelHosts(message => {
    if (message.type === "hosts") {
      const sources = new Map<string, UsageSource>();
      for (const host of message.hosts) {
        const old = this.sources.get(host.id);
        const available = host.status === "ready" || host.status === "offline" || host.status === "opening";
        if (old && old.host.channel === host.channel && old.host.status === host.status) {
          old.host = { ...host };
          sources.set(host.id, old);
        } else if (available && old?.saved) {
          old.rebind(host);
          sources.set(host.id, old);
        } else {
          const source = new UsageSource({ ...host }, this);
          sources.set(host.id, source);
          if (available) void source.start();
        }
      }
      this.sources = sources;
      this.publish();
      this.closeIdle();
    } else if (message.type === "message" && message.channel !== undefined) {
      const source = [...this.sources.values()].find(item => item.host.channel === message.channel);
      this.live.stream(message.channel)?.credit(1);
      source?.receive(message.payload);
    }
  });

  attach(post: Post) {
    this.unwatch?.();
    this.post = post;
    this.first = true;
    return this;
  }

  current(source: UsageSource) {
    return this.sources.get(source.host.id) === source;
  }

  publish() {
    this.first = false;
    // 读本机缓存时，底层连接可能已就绪。等页面真的能查询再宣布 ready。
    this.post?.({ type: "hosts", hosts: [...this.sources.values()].map(({ host, channel }) => ({
      ...host, channel, status: host.status === "ready" && channel === undefined ? "opening" : host.status,
    })) });
  }

  sync(...args: Parameters<PanelHosts["sync"]>) {
    this.live.sync(...args);
    if (this.first) this.publish();
  }

  stream(channel: number) {
    const source = [...this.sources.values()].find(item => item.channel === channel);
    if (source) return { send: (payload: JsonValue) => source.send(payload), credit: (count: number) => source.drain(count) };
  }

  close() {
    this.post = undefined;
    for (const source of this.sources.values()) source.detach();
    // 页面关闭后不再有 HostChannels 转发断线或设备移除。
    this.unwatch = useApp.subscribe(({ hosts }) => {
      for (const [id, source] of this.sources) {
        if (hosts[id]?.connection.status !== "open" && source.load) this.sources.delete(id);
      }
      this.closeIdle();
    });
    this.closeIdle();
  }

  closeIdle() {
    if (this.post || [...this.sources.values()].some(item => item.load)) return;
    this.unwatch?.();
    this.live.close();
    this.sources.clear();
  }
}

export const usageChannels = new UsageChannels();
