// 用量页的插件进程那一侧。每台电脑各生成一份固定的请求记录，汇总和计价由网页自己做。
// plugins/usage/src/messages.ts 会带进 node:sqlite 的类型，这里另写用到的部分。
import pricing from "../../../../../plugins/usage/src/prices.json";
import { encodeBytes } from "../../lib/attachments";
import type { MockDaemon } from "../../lib/mock/mock-daemon";
import { useDemo } from "../demo";
import { absolute } from "./folder";
import type { OpenProcess } from "./host";

const DAY = 24 * 3_600_000;
const BATCH = 2000;

interface Row {
  key: string; harness: string; session: string; root: string | null; at: number; model: string | null; project: string | null;
  input: number; cacheRead: number; cacheWrite: number; cacheWriteLong: number; output: number; calls: number; cost: number | null; native: number; tenon: number;
}
interface Scan { running: boolean; done: number; total: number; failed: number; at?: number; stopped?: true }
type ToProcess = { type: "query"; id: number; since: number; refresh?: boolean } | { type: "prices" | "cancel" | "updatePrices" };

/** weight 是用得多不多。local-coder 是本地模型，没有价格。 */
const MODELS: { harness: string; model: string | null; weight: number }[] = [
  { harness: "claude", model: "claude-opus-5-6", weight: 34 }, { harness: "claude", model: "claude-sonnet-5-6", weight: 20 }, { harness: "claude", model: "claude-haiku-5-5", weight: 8 },
  { harness: "codex", model: "gpt-6.3-astra", weight: 18 }, { harness: "codex", model: "gpt-6.2-sol", weight: 7 }, { harness: "pi", model: "local-coder-30b", weight: 5 },
  { harness: "pi", model: "deepseek-v4-pro", weight: 3 }, { harness: "agy", model: "gemini-3.1-pro-preview", weight: 3 }, { harness: "grok", model: "grok-4.7", weight: 2 },
  { harness: "cursor", model: "claude-sonnet-5-6", weight: 9 },
];

/** 同一个种子每次给出同样的数。 */
function random(seed: number): () => number {
  return () => {
    seed = seed + 0x6d2b79f5 | 0;
    let value = Math.imul(seed ^ seed >>> 15, 1 | seed);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 2 ** 32;
  };
}

function rowsOf(daemon: MockDaemon): Row[] {
  const { name } = daemon["device"]!;
  const { mode } = useDemo.getState();
  if (mode === "fresh") return [];
  const [days, perDay] = mode === "started" ? [3, 8] : mode === "many" ? [365, 110] : [150, 40];
  const next = random([...name].reduce((sum, char) => sum * 31 + char.charCodeAt(0) | 0, 7));
  const models = mode === "started" ? MODELS.filter(({ harness }) => harness === "claude" || harness === "codex") : MODELS;
  const sum = models.reduce((total, { weight }) => total + weight, 0);
  // 不在 Tenon 里打开过的目录也会算进来。
  const projects = [...daemon.projects.map(({ path }) => absolute(path)), ...(mode === "started" ? [] : ["/Users/demo/Developer/scripts"])];
  const today = new Date().setHours(0, 0, 0, 0);
  const rows: Row[] = [];
  for (let day = 0; day < days; day++) {
    const weekend = [0, 6].includes(new Date(today - day * DAY).getDay());
    const count = Math.round(perDay * (weekend ? 0.25 : 0.6 + next() * 0.8));
    for (let i = 0; i < count; i++) {
      // 今天的记录铺在已经过去的时间里，什么时候打开都有数。
      const at = day ? today - day * DAY + (9 + next() ** 1.3 * 13) * 3_600_000 : today + Math.round((Date.now() - today) * i / count);
      let pick = next() * sum;
      const { harness, model } = models.find(({ weight }) => (pick -= weight) < 0)!;
      const session = `${name}-${day}-${Math.floor(i / 9)}-${harness}`;
      const size = 9_000 + next() ** 2 * 120_000;
      const cached = Math.round(size * (0.55 + next() * 0.42));
      const fresh = Math.round(size - cached);
      const claude = harness === "claude";
      const values = { input: claude ? 6 + Math.round(next() * 40) : fresh, cacheRead: cached, cacheWrite: claude ? fresh : 0, output: 120 + Math.round(next() ** 2 * 5_000) };
      const project = projects[Math.floor(next() ** 1.6 * projects.length)] ?? null;
      rows.push({ key: `${session}-${i}`, harness, session, root: null, at, model, project, ...values, cacheWriteLong: 0, calls: 1, cost: null, native: 1, tenon: Number(day < 90 && project !== projects.at(-1) && session.length % 3 !== 0 || mode === "started") });
    }
  }
  return rows;
}

/** 状态页用：扫描停在一半（有或没有总数）、价格一直在更新、有记录缺项目和模型。 */
export const usageDemo = new WeakMap<MockDaemon, "scanning" | "counting" | "updating" | "blank">();

interface Machine { rows: Row[]; scan: Scan; timer?: ReturnType<typeof setInterval> }
const machines = new WeakMap<MockDaemon, Machine>();
let prices = { updating: false, at: Date.parse(pricing.at), failed: false };

async function pack(rows: Row[]): Promise<string> {
  const stream = new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream("gzip"));
  return encodeBytes(new Uint8Array(await new Response(stream).arrayBuffer()));
}

export const openUsage: OpenProcess = ({ daemon }, push) => {
  let machine = machines.get(daemon);
  if (!machine) {
    const rows = rowsOf(daemon);
    if (usageDemo.get(daemon) === "blank") rows.forEach((row, i) => { if (i % 3 === 0) Object.assign(row, { project: null, model: null }); });
    machines.set(daemon, machine = { rows, scan: { running: false, done: 0, total: 0, failed: 0 } });
  }
  const own = machine;
  let current = 0;
  let closed = false;

  const send = async (id: number, since: number) => {
    const rows = own.rows.filter(({ at }) => at >= since);
    for (let at = 0; at < rows.length; at += BATCH) {
      await push({ type: "batch", id, data: await pack(rows.slice(at, at + BATCH)) });
      if (id !== current || closed) return;
    }
    await push({ type: "done", id });
  };
  const status = () => push({ type: "scan", ...own.scan });
  const stop = (scan: Partial<Scan>, then?: () => void) => {
    clearInterval(own.timer);
    own.scan = { ...own.scan, running: false, ...scan };
    void status();
    then?.();
  };
  let finish: (() => void) | undefined;
  const scan = () => {
    clearInterval(own.timer);
    const total = own.rows.length ? Math.max(12, Math.round(own.rows.length / 9)) : 0;
    const slow = daemon["device"]!.name === "MacBook";
    own.scan = { running: true, done: 0, total, failed: 0, at: own.scan.at };
    const held = usageDemo.get(daemon);
    if (held === "scanning" || held === "counting") own.scan = { ...own.scan, done: Math.round(total * 0.4), total: held === "counting" ? 0 : total };
    void status();
    if (held === "scanning" || held === "counting") return;
    let step = 0;
    own.timer = setInterval(() => {
      if (++step < (slow ? 24 : 12)) {
        own.scan = { ...own.scan, done: Math.round(total * step / (slow ? 24 : 12)) };
        return void status();
      }
      stop({ done: total, at: Date.now(), failed: slow && total ? 2 : 0 }, finish);
    }, 200);
  };
  const priceStatus = () => push({ type: "prices", updating: prices.updating, at: prices.at, prices: pricing.prices, ...(prices.failed && { failed: true }) });

  return {
    receive(payload) {
      const message = payload as unknown as ToProcess;
      switch (message.type) {
        case "prices": return void priceStatus();
        case "query": {
          current = message.id;
          finish = () => void send(message.id, message.since);
          if (message.refresh) return scan();
          void status();
          if (!own.scan.running) finish();
          return;
        }
        case "cancel": return own.scan.running ? stop({ stopped: true }, finish) : undefined;
        case "updatePrices":
          prices = { ...prices, updating: true, failed: false };
          void priceStatus();
          if (usageDemo.get(daemon) === "updating") return;
          setTimeout(() => {
            const { failing } = useDemo.getState();
            prices = { updating: false, failed: failing, at: failing ? prices.at : Date.now() };
            void priceStatus();
          }, 1800);
      }
    },
    close() {
      closed = true;
      clearInterval(own.timer);
      own.scan.running = false;
    },
  };
};
