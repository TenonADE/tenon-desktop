// 设计版的接口：收反馈、给更新文件。APP_KEY 打进设计版 App，ADMIN_KEY 只在开发电脑上。

const MAX_BYTES = 15 * 1024 * 1024;
const ID = "[a-z0-9-]{8,64}";
const FEEDBACK_FILE = new RegExp(`^/feedback/(${ID})/(feedback\\.json|[1-9]\\.(?:png|jpg))$`);
const APP_FILE = /^\/app\/[1-9]\d*\.zip$/;

const reply = (status, text) => new Response(text, { status });

/** 先取摘要再逐字节比较，耗时与密钥内容和长度无关。 */
async function sameKey(given, expected) {
  if (!given || !expected) return false;
  const digest = async (value) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

async function upload(request, bucket, key) {
  const length = request.headers.get("content-length");
  if (!/^\d+$/.test(length ?? "")) return reply(411, "length required");
  if (Number(length) > MAX_BYTES) return reply(413, "too large");
  // 条件写入：对象已存在时 put 返回 null，不覆盖
  const stored = await bucket.put(key, request.body, {
    onlyIf: new Headers({ "if-none-match": "*" }),
  });
  return stored ? reply(201, "created") : reply(409, "exists");
}

async function download(bucket, key, type) {
  const object = await bucket.get(key);
  if (!object) return reply(404, "not found");
  return new Response(object.body, {
    headers: {
      "content-type": type,
      "content-length": String(object.size),
      // no-transform：避免边缘压缩后丢掉 Content-Length
      "cache-control": "no-store, no-transform",
    },
  });
}

/** 只列出 feedback.json 已传上来的反馈。 */
async function listFeedback(bucket) {
  const items = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix: "feedback/", cursor });
    for (const { key, uploaded } of page.objects) {
      const [, id, file] = key.split("/");
      if (file === "feedback.json") items.push({ id, createdAt: uploaded.toISOString() });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return Response.json({ items });
}

/** 按方法和路径找到允许的密钥和处理函数。 */
function route(request, path, env) {
  const { method } = request;
  const feedback = FEEDBACK_FILE.exec(path);
  if (feedback) {
    const [, id, file] = feedback;
    const key = `feedback/${id}/${file}`;
    if (method === "PUT") return [env.APP_KEY, () => upload(request, env.BUCKET, key)];
    const type = file.endsWith(".json") ? "application/json" : file.endsWith(".png") ? "image/png" : "image/jpeg";
    if (method === "GET") return [env.ADMIN_KEY, () => download(env.BUCKET, key, type)];
  }
  if (method !== "GET") return null;
  if (path === "/feedback") return [env.ADMIN_KEY, () => listFeedback(env.BUCKET)];
  if (path === "/latest.json") return [env.APP_KEY, () => download(env.BUCKET, "latest.json", "application/json")];
  if (APP_FILE.test(path)) return [env.APP_KEY, () => download(env.BUCKET, path.slice(1), "application/zip")];
  return null;
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const found = route(request, url.pathname, env);
      if (!found) return reply(404, "not found");
      const [expected, handle] = found;
      let given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      if (!given && url.pathname.startsWith("/app/")) given = url.searchParams.get("key");
      if (!(await sameKey(given, expected))) return reply(401, "unauthorized");
      return await handle();
    } catch (error) {
      console.error(error);
      return reply(500, "internal error");
    }
  },
};
