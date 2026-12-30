import type { ActivitySummary, Runtime } from "@tenonade/protocol";
import type { SessionSlice } from "../state/session-reducer";

export type PromptCache = "none" | "unknown" | { expiresAt: number; estimated: boolean };

/** 仅供侧栏估算。没有服务商信息的模型不猜保留时长。 */
function retentionSeconds(harness: string, model: string): number | undefined {
  if (harness === "pi") {
    const [provider, name] = model.split("/");
    if (!name) return;
    if (provider === "anthropic") return 300;
    if (provider === "openai" || provider === "openai-codex") return retentionSeconds("codex", name);
    if (provider?.startsWith("google") && name.startsWith("gemini-")) return 3600;
  }
  if (harness === "claude" || (harness === "agy" && model.startsWith("claude-"))) return 300;
  if (harness === "agy" && model.startsWith("gemini-")) return 3600;
  if (harness !== "codex") return;
  const version = /^gpt-(\d+)(?:\.(\d+))?/i.exec(model);
  if (!version) return;
  const major = Number(version[1]);
  return major > 5 || (major === 5 && Number(version[2]) >= 5) ? 1800 : 300;
}

export function promptCache(slice: SessionSlice, runtime?: Pick<Runtime, "harness" | "defaultModelId">, activityAt?: number, overview?: ActivitySummary): PromptCache {
  const { session, usage, latestTurn } = slice;
  if (!session) return "unknown";
  const summary = slice.stream !== "live" ? overview : undefined;
  if (slice.stream !== "live" && !summary) {
    const syncedAt = latestTurn ? slice.turnTimes[latestTurn.id]?.endedAt : session.createdAt;
    if (slice.stream !== "listed" || !slice.runStarted || (activityAt ?? session.updatedAt ?? 0) > (syncedAt ?? 0)) return "unknown";
  }
  // 原生分叉在自己开始对话前沿用截点的时间，回放与新话题没有这份记录。
  const inherited = !(summary ? summary.status : latestTurn) ? session.forkedFrom?.cache : undefined;
  const latest = summary ?? usage;
  const timing = latest?.lastRequestAt !== undefined ? latest : inherited;
  if (timing?.lastRequestAt === undefined) return "none";
  const model = session.config.modelId ?? latest?.requestModel ?? runtime?.defaultModelId ?? "";
  const ttl = timing.cacheTtlSeconds ?? retentionSeconds(runtime?.harness ?? "", model.toLowerCase());
  if (ttl === undefined) return "unknown";
  return { expiresAt: timing.lastRequestAt + ttl * 1000, estimated: timing === inherited || timing.cacheTtlSeconds === undefined };
}
