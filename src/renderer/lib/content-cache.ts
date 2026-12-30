import type { CacheEntry, CacheRequest } from "../../shared/bridge";

/** 主进程只保管文件。读写失败不影响在线使用，也不把文件内容写进日志。 */
export const cacheFile = async (request: CacheRequest) => {
  try {
    return await globalThis.window?.tenon?.cache?.(request);
  } catch {
    return undefined;
  }
};

export async function readCache<T>(hostId: string, entry: CacheEntry): Promise<T | undefined> {
  const text = await cacheFile({ hostId, entry });
  if (!text) return;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

export const writeCache = (hostId: string, entry: CacheEntry, value: unknown) =>
  cacheFile({ hostId, entry, write: JSON.stringify(value) });
