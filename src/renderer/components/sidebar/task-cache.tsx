import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "@/i18n";
import { promptCache } from "@/lib/prompt-cache";
import type { RowStatus } from "@/lib/row-status";
import { elapsedText } from "@/lib/steps";
import { sessionRuntime, useApp } from "@/state/store";

/** 列表只在到期时刷新，悬停预览才逐秒更新。 */
function useCache(id: string, preview = false) {
  const cache = useApp(useShallow((state) => {
    const slice = state.sessions[id];
    if (!slice?.session) return "unknown";
    const activity = state.hosts[slice.hostId]?.activities?.[id];
    return promptCache(slice, sessionRuntime(state, slice.session), activity?.updatedAt, state.hosts[slice.hostId]?.features.sessionOverview ? activity : undefined);
  }));
  const [now, setNow] = useState(() => Date.now());
  const expiresAt = typeof cache === "object" ? cache.expiresAt : undefined;
  // 电脑睡眠期间计时器会暂停，醒来后也由侧栏的整分钟时钟校正。
  const elapsed = useApp((state) => expiresAt !== undefined && state.now >= expiresAt);
  const left = expiresAt === undefined || elapsed ? 0 : expiresAt - now;
  useEffect(() => {
    if (elapsed || expiresAt === undefined || expiresAt <= now) return;
    const delay = expiresAt - Date.now();
    const timer = setTimeout(() => setNow(Date.now()), preview ? Math.min(delay, 1000) : delay);
    return () => clearTimeout(timer);
  }, [elapsed, expiresAt, now, preview]);
  return { cache, left };
}

export function useCacheDimmed(id: string, status: RowStatus) {
  const { cache, left } = useCache(id);
  if (status === "running" || status === "starting" || status === "waiting") return false;
  return cache === "none" || (typeof cache === "object" && left <= 0);
}

export function CacheInfo({ id }: { id: string }) {
  const t = useT();
  const { cache, left } = useCache(id, true);
  if (cache === "none") return t("sidebar.cacheNone");
  if (cache === "unknown") return t("sidebar.cacheUnknown");
  if (left <= 0) return t(cache.estimated ? "sidebar.cacheLikelyExpired" : "sidebar.cacheExpired");
  return t(cache.estimated ? "sidebar.cacheEstimate" : "sidebar.cacheLeft", { time: elapsedText(Math.ceil(left / 1000) * 1000) });
}
