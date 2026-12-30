// 用真实的 WebSocket 服务代替电脑和 relay，检查分步拨号的先后和各种失败原因。
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createTcp, type AddressInfo, type Server } from "node:net";
import { ConnectionRejected, generateKeyPair, PairingOffer, SecureChannel } from "@tenonade/protocol/connection";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { DialError, openRemote } from "./remote-link";

const routeId = "rt-botitheiydra4nmbie6j2ao3hutvqcanqyics3kivqxe6by7k4eq";
const host = generateKeyPair();
const { secretKey } = generateKeyPair();
const trustedHost = { deviceId: "mac", publicKey: host.publicKey };

afterEach(() => { vi.useRealTimers(); });

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => { server.close(); });
  return "127.0.0.1:" + (server.address() as AddressInfo).port;
}

/** 起一个 WebSocket 服务，电脑和 relay 都用它。ready 完成后才回应升级请求。 */
async function serve(accept: (ws: WebSocket) => void, ready: Promise<void> = Promise.resolve(), signal = false) {
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });
  const protocols: (string | undefined)[] = [];
  server.on("upgrade", (request, socket, head) => {
    if (request.url === "/signal" && !signal) {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    protocols.push(request.headers["sec-websocket-protocol"]);
    socket.on("error", () => {});
    void ready.then(() => wss.handleUpgrade(request, socket, head, accept));
  });
  onTestFinished(() => { for (const ws of wss.clients) ws.terminate(); });
  return { address: await listen(server), protocols };
}

/** 完成握手的电脑。frames 是解密后收到的内容。 */
function computer(offer?: PairingOffer, trusted = true) {
  const frames: string[] = [];
  let handshakes = 0;
  function accept(ws: WebSocket) {
    const channel = new SecureChannel({
      send: (bytes) => ws.send(bytes),
      onMessage(receive) {
        ws.on("message", (data: Buffer) => { handshakes++; receive(data); });
        return () => {};
      },
    }, {
      role: "host", staticSecretKey: host.secretKey, name: "Mac", deviceId: "mac", isTrusted: () => trusted,
      pairing: { current: () => offer, remember: () => true },
      onReady() {}, onFrame: (frame) => frames.push(Buffer.from(frame).toString()), onError: () => ws.close(),
    });
    channel.start();
  }
  return { accept, frames, handshakes: () => handshakes };
}

const closedAddress = async () => {
  const server = createTcp();
  const address = await listen(server);
  server.close();
  return address;
};
const open = (target: Parameters<typeof openRemote>[0], as: Parameters<typeof openRemote>[2] = { trustedHost }) =>
  openRemote(target, secretKey, as, new AbortController().signal);
const relayAt = (address: string) => ({ url: "ws://" + address, routeId });

it("旧中继不支持信令时，直连可用就不打开中继业务通道", async () => {
  const offer = new PairingOffer({ deviceId: "mac", publicKey: host.publicKey, addresses: ["127.0.0.1:1"] });
  const mac = computer(offer);
  const direct = await serve(mac.accept);
  const relay = await serve(mac.accept);
  const { link, host: peer } = await open({ addresses: [direct.address], relay: relayAt(relay.address) }, { pairingLink: offer.link });
  onTestFinished(link.close);
  expect(peer).toMatchObject({ deviceId: "mac", name: "Mac" });
  expect(mac.handshakes()).toBe(1);
  expect(relay.protocols).toEqual([]);
  // 邀请已经用掉，再配对时说明原因，不当成网络故障。
  await expect(open({ addresses: [direct.address] }, { pairingLink: offer.link })).rejects.toEqual(new ConnectionRejected("pairing_used"));
});

it("配对时局域网地址无响应，中继信令先握手，整份邀请只提交一次", async () => {
  const offer = new PairingOffer({ deviceId: "mac", publicKey: host.publicKey, addresses: ["127.0.0.1:1"] });
  const mac = computer(offer);
  const pending = await serve(mac.accept, new Promise<void>(() => {}));
  const relay = await serve(mac.accept, Promise.resolve(), true);
  const { link, host: peer } = await open({ addresses: [pending.address], relay: relayAt(relay.address) }, { pairingLink: offer.link });
  link.close();
  expect(peer.deviceId).toBe("mac");
  expect(mac.handshakes()).toBe(1);
}, 3000);

it("auto 模式等已知地址超时后再试中继，多个已知地址按打开顺序握手", async () => {
  const never = new Promise<void>(() => {});
  const mac = computer();
  const fast = await serve(mac.accept);
  const slow = await serve(mac.accept, never);
  const viaDirect = await open({ addresses: [fast.address], relay: relayAt(slow.address) });
  expect(viaDirect.address).toBe(fast.address);
  viaDirect.link.close();
  const viaRelay = await open({ addresses: [slow.address], relay: relayAt(fast.address) });
  expect(viaRelay.address).toBeUndefined();
  viaRelay.link.close();

  const opened = Promise.withResolvers<void>();
  const broken = await serve((ws) => { ws.close(); opened.resolve(); });
  const later = await serve(mac.accept, opened.promise);
  const next = await open({ addresses: [broken.address, later.address] });
  expect(next.address).toBe(later.address);
  next.link.close();
}, 10_000);

it.each([
  [4404, "offline"], [4408, "offline"], [4406, "relayUnsupported"], [4430, "relayLimited"], [1011, "handshake"],
] as const)("relay 用 %i 关闭时原因是 %s，直连也失败时以它为准", async (code, failure) => {
  const relay = await serve((ws) => ws.close(code));
  await expect(open({ addresses: [await closedAddress()], relay: relayAt(relay.address) })).rejects.toMatchObject({ failure });
});

it("连不上、被限流和被拒绝分别给出原因，中止后立即结束", async () => {
  const closed = await closedAddress();
  await expect(open({ addresses: [closed] })).rejects.toEqual(new DialError("unreachable"));
  await expect(open({ addresses: [closed], relay: relayAt(closed) })).rejects.toThrow("连不上中继");
  const limited = createServer();
  limited.on("upgrade", (_request, socket) => socket.end("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
  await expect(open({ addresses: [], relay: relayAt(await listen(limited)) })).rejects.toThrow("要隔 1 分钟再试");
  const stranger = await serve(computer(undefined, false).accept);
  await expect(open({ addresses: [stranger.address] })).rejects.toEqual(new ConnectionRejected("unknown_client"));

  const silent = await serve(() => {}, new Promise(() => {}));
  const abort = new AbortController();
  const pending = openRemote({ addresses: [silent.address] }, secretKey, { trustedHost }, abort.signal);
  abort.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});

it("协商到心跳后每 15 秒发 Ping，45 秒没收到任何消息就断开", async () => {
  const mac = computer();
  const { address } = await serve(mac.accept);
  const { link } = await open({ addresses: [address] });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const closed = Promise.withResolvers<string>();
  link.start(() => {}, closed.resolve);
  link.heartbeat!();
  vi.advanceTimersByTime(44_000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(mac.frames).toEqual(['{"type":"Ping"}', '{"type":"Ping"}']));
  link.close();
  expect(await closed.promise).toBe("远端连接已断开");

  const second = await open({ addresses: [address] });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const lost = Promise.withResolvers<string>();
  second.link.start(() => {}, lost.resolve);
  second.link.heartbeat!();
  vi.advanceTimersByTime(45_000);
  vi.useRealTimers();
  expect(await lost.promise).toBe("远端连接已断开");
});
