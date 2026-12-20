// protocol 仓库的会话事件样例（fixtures/events）。protocol 与本仓库并排检出，构建时内联。
import type { SessionEvent } from "@tenonade/protocol";

const files = import.meta.glob<string>("../../../../../protocol/fixtures/events/*.ndjson", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const FIXTURE_NAMES = Object.keys(files).map((path) => path.slice(path.lastIndexOf("/") + 1, -".ndjson".length));

/** 逐行解析一个样例，未做解码校验。 */
export function fixture(name: string): SessionEvent[] {
  const file = Object.entries(files).find(([path]) => path.endsWith(`/${name}.ndjson`))?.[1];
  if (!file) throw new Error(`缺少样例 ${name}`);
  return file.trim().split("\n").map((line) => JSON.parse(line) as SessionEvent);
}
