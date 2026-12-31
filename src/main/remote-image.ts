const limit = 20 * 1024 * 1024;

export async function loadExternalImage(value: unknown): Promise<Uint8Array | null> {
  if (typeof value !== "string" || value.length > 8192) return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password || !["https:", "http:"].includes(url.protocol)) return null;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Accept: "image/png,image/jpeg,image/gif,image/webp" },
    });
    if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > limit ||
      !/^image\/(?:png|jpeg|webp|gif)(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      return null;
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const bytes of response.body) {
      size += bytes.length;
      if (size > limit) return null;
      parts.push(bytes);
    }
    return Buffer.concat(parts, size);
  } catch {
    return null;
  }
}
