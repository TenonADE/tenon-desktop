import { once } from "node:events";
import { createServer } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadExternalImage } from "./remote-image";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const server = createServer((req, res) => {
  if (req.url === "/redirect") {
    res.writeHead(302, { Location: "/image", "Set-Cookie": "session=test" }).end();
    return;
  }
  if (req.headers.authorization || req.headers.cookie || req.headers.referer) {
    res.writeHead(403).end();
    return;
  }
  res.setHeader("Content-Type", req.url === "/html" ? "text/html" : "image/png");
  if (req.url === "/large") res.write(Buffer.alloc(20 * 1024 * 1024));
  res.end(png);
});

let base: string;
beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(() => { server.close(); });

it("本机非默认端口的图片可以直接加载或跳转加载，不带凭据和来源页", async () => {
  expect(await loadExternalImage(base + "/image")).toEqual(png);
  expect(await loadExternalImage(base + "/redirect")).toEqual(png);
});

it("拒绝非图片、分块超过 20 MiB、非 HTTP(S) 和带凭据的地址", async () => {
  for (const url of [base + "/html", base + "/large", "file:///tmp/a.png", base.replace("://", "://a:b@") + "/image"]) {
    expect(await loadExternalImage(url)).toBeNull();
  }
});
