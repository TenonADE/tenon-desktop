// 按接口约定的去重规则做一个本地假服务，核对重试不会多出一条。
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendFeedback, sendFeedbackFile, type Put } from "./feedback";

vi.mock("electron", () => ({ app: {}, net: {}, session: {} }));

const id = "5e0f3a52-3b0b-4a57-9d6c-0d1d2f6a7b81";
const fileId = "0a4c1f7e-86a5-4c0e-8a5e-6f0b7d2c9e13";
const submission = { text: "打不开设置", client: { platform: "macos", version: "0.2.0", os: "macOS 27" }, files: [{ id: fileId, kind: "log", name: "a.gz", size: 3 }] };

let server: Server;
const stored = new Map<string, string>();
/** 依次决定每个请求怎么回应：drop 是存下后断开，数字是直接返回这个状态码。 */
let plan: ("drop" | number)[] = [];
let requests = 0;

beforeEach(async () => {
  stored.clear();
  plan = [];
  requests = 0;
  server = createServer(async (request, response) => {
    requests++;
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const step = plan.shift();
    if (typeof step === "number") return response.writeHead(step).end("{}");
    const known = stored.has(request.url!);
    if (!known) stored.set(request.url!, Buffer.concat(chunks).toString());
    if (step === "drop") return request.socket.destroy();
    response.writeHead(known ? 200 : 201).end("{}");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  vi.stubEnv("TENON_FEEDBACK_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  server.close();
});

const put: Put = async (url, body) => (await fetch(url, { method: "PUT", body: new Uint8Array(body) })).status;
const text = (value: unknown = submission) => sendFeedback(id, value, put, [0, 0]);
const file = () => sendFeedbackFile(id, fileId, new Uint8Array([1, 2, 3]), undefined, put, [0, 0]);

it("存下后没等到回应，用同一个地址重试，只有一条", async () => {
  plan = ["drop", 503];
  expect(await text()).toEqual({ ok: true });
  expect(requests).toBe(3);
  expect([...stored.keys()]).toEqual([`/v1/feedback/${id}`]);
  expect(JSON.parse([...stored.values()][0]!)).toEqual(submission);
  // 之后再由用户重试也一样。
  expect(await text()).toEqual({ ok: true });
  expect(stored.size).toBe(1);

  plan = ["drop"];
  expect(await file()).toEqual({ ok: true });
  expect([...stored.keys()]).toEqual([`/v1/feedback/${id}`, `/v1/feedback/${id}/files/${fileId}`]);
});

it("服务明确拒绝时不重试，连不上时试完才放弃", async () => {
  for (const [status, reason] of [[400, "failed"], [413, "failed"], [429, "busy"], [507, "full"]] as const) {
    requests = 0;
    plan = [status];
    expect(await file()).toEqual({ ok: false, reason });
    expect(requests).toBe(1);
  }
  requests = 0;
  plan = [500, 500, 500];
  expect(await text()).toEqual({ ok: false, reason: "failed" });
  expect(requests).toBe(3);
  vi.stubEnv("TENON_FEEDBACK_URL", "http://127.0.0.1:1");
  expect(await text()).toEqual({ ok: false, reason: "network" });
});

it("不符合约定的内容不发出去", () => {
  expect(() => text({ ...submission, text: "" })).toThrow(TypeError);
  expect(requests).toBe(0);
});
