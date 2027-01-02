import { mountArtifact, readArtifactEntry, unmountArtifact, type Artifact } from "./artifact-host";

type Snapshot = Extract<Artifact, { source: "artifact" }>;

// 只保留压缩后的图片。窗口隐藏时一并释放，不把产物截图写到磁盘。
const images = new Map<string, Blob>();
const budget = 8 * 1024 * 1024;
let bytes = 0;
let queue = Promise.resolve();

export function clearPreviewImages() {
  images.clear();
  bytes = 0;
}

function cached(key: string) {
  const hit = images.get(key);
  if (hit) {
    images.delete(key);
    images.set(key, hit);
  }
  return hit;
}

/** 对同一版本和视口只制图一次。串行处理，最多临时启动一个离屏渲染进程。 */
export async function previewImage(source: Snapshot, width: number, height: number, signal: AbortSignal): Promise<Blob | null> {
  const key = JSON.stringify([source.hostId, source.artifactId, source.artifactVersion, source.entryPath, source.css, width, height]);
  const hit = cached(key);
  if (hit) return hit;
  // 命中时立即展示。只给需要制图的页面留 100 ms，跳过快速平移和调整列宽。
  await new Promise(resolve => setTimeout(resolve, 100));
  if (signal.aborted) return null;
  const result = queue.then(async () => {
    if (signal.aborted || !window.tenon) return null;
    const existing = cached(key);
    if (existing) return existing;
    const { openId, url } = mountArtifact(source);
    // 远端入口可能迟迟不返回。即使同一文件还有其他视图在读，也要让出队列。
    const lifetime = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const stopped = Promise.withResolvers<null>();
    const cancel = () => {
      stopped.resolve(null);
      window.tenon?.cancelPreview(url);
    };
    lifetime.addEventListener("abort", cancel, { once: true });
    try {
      // 入口读取失败时不要把空白页当成有效预览。读取走现有的分片和权限校验。
      const entry = await Promise.race([readArtifactEntry(openId, source.entryPath), stopped.promise]);
      if (!entry || lifetime.aborted) return null;
      const png = await Promise.race([window.tenon.capturePreview(url, width, height), stopped.promise]);
      if (!png || lifetime.aborted) return null;
      const image = new Blob([png], { type: "image/png" });
      images.set(key, image);
      bytes += image.size;
      while (images.size > 16 || bytes > budget) {
        const oldest = images.keys().next().value!;
        bytes -= images.get(oldest)!.size;
        images.delete(oldest);
      }
      return image;
    } finally {
      lifetime.removeEventListener("abort", cancel);
      unmountArtifact(openId);
    }
  }).catch(() => null);
  queue = result.then(() => {});
  return result;
}
