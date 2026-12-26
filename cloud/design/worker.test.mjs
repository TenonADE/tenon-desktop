import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./worker.js";

/** R2 的内存假实现：支持 If-None-Match: * 条件写入和 list 分页。 */
function fakeBucket(pageSize = 2) {
  const objects = new Map();
  return {
    objects,
    async put(key, body, options) {
      const data = new Uint8Array(await new Response(body).arrayBuffer());
      if (options?.onlyIf?.get("if-none-match") === "*" && objects.has(key)) return null;
      objects.set(key, { data, uploaded: new Date() });
      return { key };
    },
    async get(key) {
      const found = objects.get(key);
      return found && { body: new Response(found.data).body, size: found.data.length };
    },
    async list({ prefix, cursor }) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = Number(cursor ?? 0);
      const end = start + pageSize;
      return {
        objects: keys.slice(start, end).map((key) => ({ key, uploaded: objects.get(key).uploaded })),
        truncated: end < keys.length,
        cursor: end < keys.length ? String(end) : undefined,
      };
    },
  };
}

const APP = "app-key";
const ADMIN = "admin-key";
const setup = () => ({ APP_KEY: APP, ADMIN_KEY: ADMIN, BUCKET: fakeBucket() });

function call(env, method, path, { key, body, length } = {}) {
  const headers = {};
  if (key) headers.authorization = `Bearer ${key}`;
  // Node 的 Request 不会自动带 Content-Length
  if (body !== undefined && length !== null) headers["content-length"] = String(length ?? body.length);
  return worker.fetch(new Request(`https://x.test${path}`, { method, headers, body }), env);
}
const status = async (...args) => (await call(...args)).status;
const file = "/feedback/abcd1234/feedback.json";

test("两种密钥的权限边界", async () => {
  const env = setup();
  await env.BUCKET.put("latest.json", "{}");
  await env.BUCKET.put("app/1.zip", "zip");
  assert.equal(await status(env, "PUT", file, { key: APP, body: "{}" }), 201);
  assert.equal(await status(env, "GET", file, { key: APP }), 401);
  assert.equal(await status(env, "GET", "/feedback", { key: APP }), 401);
  assert.equal(await status(env, "PUT", "/feedback/abcd1234/1.png", { key: ADMIN, body: "x" }), 401);
  assert.equal(await status(env, "GET", "/latest.json", { key: ADMIN }), 401);
  assert.equal(await status(env, "GET", "/app/1.zip", { key: ADMIN }), 401);
  for (const key of [APP, ADMIN]) {
    assert.equal(await status(env, "PUT", "/latest.json", { key, body: "x" }), 404);
    assert.equal(await status(env, "PUT", "/app/1.zip", { key, body: "x" }), 404);
  }
  assert.equal(await (await call(env, "GET", file, { key: ADMIN })).text(), "{}");
});

test("错误密钥、缺密钥、密钥未设置", async () => {
  const env = setup();
  for (const key of [undefined, "wrong", `${APP}x`]) {
    assert.equal(await status(env, "PUT", file, { key, body: "{}" }), 401);
    assert.equal(await status(env, "GET", "/latest.json", { key }), 401);
  }
  assert.equal(await status(env, "GET", `/latest.json?key=${APP}`), 401);
  assert.equal(await status(env, "GET", `/app/1.zip?key=wrong`), 401);
  assert.equal(await status({ BUCKET: env.BUCKET }, "GET", "/feedback", { key: "undefined" }), 401);
  assert.equal(env.BUCKET.objects.size, 0);
});

test("非法路径和文件名", async () => {
  const env = setup();
  const bad = [
    "/feedback/short/1.png",
    "/feedback/ABCD1234/1.png",
    `/feedback/${"a".repeat(65)}/1.png`,
    "/feedback/abcd1234/0.png",
    "/feedback/abcd1234/10.png",
    "/feedback/abcd1234/1.gif",
    "/feedback/abcd1234/other.json",
    "/feedback/abcd1234/sub/1.png",
    "/feedback/abcd1234/..%2F1.png",
  ];
  for (const path of bad) assert.equal(await status(env, "PUT", path, { key: APP, body: "x" }), 404, path);
  for (const path of ["/", "/app/0.zip", "/app/a.zip", "/feedback/"]) {
    assert.equal(await status(env, "GET", path, { key: APP }), 404, path);
  }
  assert.equal(env.BUCKET.objects.size, 0);
});

test("超限和没有 Content-Length", async () => {
  const env = setup();
  const max = 15 * 1024 * 1024;
  assert.equal(await status(env, "PUT", file, { key: APP, body: "x", length: max + 1 }), 413);
  assert.equal(await status(env, "PUT", file, { key: APP, body: "x", length: null }), 411);
  assert.equal(env.BUCKET.objects.size, 0);
  assert.equal(await status(env, "PUT", file, { key: APP, body: "x", length: max }), 201);
});

test("重复上传返回 409 且不覆盖", async () => {
  const env = setup();
  assert.equal(await status(env, "PUT", file, { key: APP, body: "first" }), 201);
  assert.equal(await status(env, "PUT", file, { key: APP, body: "second" }), 409);
  assert.equal(await (await call(env, "GET", file, { key: ADMIN })).text(), "first");
});

test("读取更新文件", async () => {
  const env = setup();
  assert.equal(await status(env, "GET", "/latest.json", { key: APP }), 404);
  await env.BUCKET.put("latest.json", '{"build":2}');
  await env.BUCKET.put("app/2.zip", "zipdata");
  const latest = await call(env, "GET", "/latest.json", { key: APP });
  assert.deepEqual(await latest.json(), { build: 2 });
  const zip = await call(env, "GET", `/app/2.zip?key=${APP}`);
  assert.equal(zip.headers.get("content-length"), "7");
  assert.equal(await zip.text(), "zipdata");
  assert.equal(await status(env, "GET", "/app/3.zip", { key: APP }), 404);
});

test("列表翻页，只含有 feedback.json 的", async () => {
  const env = setup();
  for (const id of ["aaaaaaaa", "bbbbbbbb", "cccccccc"]) {
    await env.BUCKET.put(`feedback/${id}/1.png`, "x");
    await env.BUCKET.put(`feedback/${id}/feedback.json`, "{}");
  }
  await env.BUCKET.put("feedback/dddddddd/1.png", "x");
  const { items } = await (await call(env, "GET", "/feedback", { key: ADMIN })).json();
  assert.deepEqual(items.map((item) => item.id), ["aaaaaaaa", "bbbbbbbb", "cccccccc"]);
  assert.ok(items.every((item) => !Number.isNaN(Date.parse(item.createdAt))));
});
