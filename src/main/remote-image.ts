// 用户点过的外部图片才进入这里。独立请求，不带登录态和来源页，每一跳都固定为校验过的公网地址。
import { lookup } from "node:dns/promises";
import { get as httpGet, type IncomingMessage } from "node:http";
import { get as httpsGet } from "node:https";
import { BlockList } from "node:net";

const limit = 20 * 1024 * 1024;
const privateV4 = new BlockList();
for (const [ip, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) privateV4.addSubnet(ip, prefix);
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");

export function publicImageAddress(address: string, family: number) {
  return family === 4 ? !privateV4.check(address) : family === 6 && publicV6.check(address, "ipv6") && !/^2002:|^2001:(?:0*:|db8:)/i.test(address);
}

export async function loadExternalImage(value: unknown): Promise<Uint8Array | null> {
  if (typeof value !== "string" || value.length > 8192) return null;
  const signal = AbortSignal.timeout(15_000);
  try {
    let url = new URL(value);
    for (let hop = 0; hop < 4; hop++) {
      if (url.username || url.password || url.port || !["https:", "http:"].includes(url.protocol)) return null;
      const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true });
      const target = addresses.find(a => publicImageAddress(a.address, a.family));
      if (!target || signal.aborted) return null;
      const get = url.protocol === "https:" ? httpsGet : httpGet;
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        get(url, { signal, agent: false, family: target.family, headers: { Accept: "image/png,image/jpeg,image/gif,image/webp" },
          lookup: (_host, _options, done) => done(null, target.address, target.family),
        }, resolve).once("error", reject);
      });
      try {
        const { statusCode, headers } = response;
        if (statusCode && [301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
          const next = new URL(headers.location, url);
          if (url.protocol === "https:" && next.protocol !== "https:") return null;
          url = next;
          continue;
        }
        if (statusCode !== 200 || Number(headers["content-length"]) > limit ||
          !/^image\/(?:png|jpeg|webp|gif)(?:;|$)/i.test(headers["content-type"] ?? "")) return null;
        const parts: Buffer[] = [];
        let size = 0;
        for await (const bytes of response) {
          size += bytes.length;
          if (size > limit) return null;
          parts.push(bytes);
        }
        return Buffer.concat(parts);
      } finally { response.destroy(); }
    }
  } catch { /* 失败时保留原链接供用户打开。 */ }
  return null;
}
