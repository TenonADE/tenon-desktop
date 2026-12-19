import { chmodSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { generateKeyPair, parseMdnsTxt, parsePairingLink } from "@tenonade/protocol/connection";
import Bonjour from "bonjour-service";
import type { HostInfo, Hosts } from "../shared/bridge";
import { openRemote } from "./remote-link";

interface Host {
  deviceId: string;
  name: string;
  publicKey: string;
  addresses: string[];
}

interface Saved {
  selected: string | null;
  hosts: Host[];
}

function readPrivate(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new Error("主机数据文件无效");
  chmodSync(file, 0o600);
  return readFileSync(file);
}

function info(host: Host): HostInfo {
  return { id: host.publicKey, name: host.name };
}

// TXT 只用来找地址。即使广播与已配对主机同名，也不能更改本地信任或选中目标。
function discoveredHosts(services: Bonjour.Service[], localPort?: number): Host[] {
  const local = new Set(Object.values(networkInterfaces()).flatMap((items) => items?.map((i) => i.address) ?? []));
  return services.flatMap(({ txt, addresses, referer, port }) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return [];
    const candidates = new Set(addresses);
    if (referer) candidates.add(referer.address);
    const ips = [...candidates].filter((ip) => isIPv4(ip) && !ip.startsWith("127."));
    if (!ips.length || (port === localPort && ips.some((ip) => local.has(ip)))) return [];
    try {
      const { deviceId, name, advertisedPublicKey } = parseMdnsTxt(txt);
      return [{
        deviceId, name, publicKey: Buffer.from(advertisedPublicKey).toString("base64url"),
        addresses: ips.map((ip) => ip + ":" + port),
      }];
    } catch {
      return [];
    }
  });
}

export class HostDirectory {
  private readonly keyFile: string;
  private readonly hostsFile: string;
  private saved: Saved;
  private readonly bonjour: Bonjour;
  private browser: Bonjour.Browser;

  constructor(directory: string) {
    this.keyFile = join(directory, "client.key");
    this.hostsFile = join(directory, "paired-hosts.json");
    const file = readPrivate(this.hostsFile);
    this.saved = file ? JSON.parse(file.toString("utf8")) : { selected: null, hosts: [] };
    this.bonjour = new Bonjour({}, () => console.warn("mDNS 发现暂不可用"));
    this.browser = this.bonjour.find({ type: "tenon", protocol: "tcp" });
  }

  private identity() {
    const saved = readPrivate(this.keyFile);
    if (saved) {
      if (saved.length !== 32) throw new Error("客户端密钥无效");
      return saved;
    }
    const { secretKey } = generateKeyPair();
    writeFileSync(this.keyFile, secretKey, { mode: 0o600, flag: "wx" });
    return secretKey;
  }

  private save(next: Saved) {
    const temporary = this.hostsFile + "." + process.pid + ".tmp";
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: "wx" });
    renameSync(temporary, this.hostsFile);
    this.saved = next;
  }

  private lookup(id: string) {
    const host = this.saved.hosts.find((item) => item.publicKey === id);
    if (!host) throw new Error("请先配对这台主机");
    return host;
  }

  get selected() {
    return this.saved.selected;
  }

  list(localPort?: number): Hosts {
    this.browser.expire();
    this.browser.update();
    const discovered = discoveredHosts(this.browser.services, localPort);
    return {
      current: this.selected === null ? null : info(this.lookup(this.selected)),
      paired: this.saved.hosts.map(info),
      discovered: discovered.filter((host) => !this.saved.hosts.some((h) => h.publicKey === host.publicKey)).map(info),
    };
  }

  select(id: string | null) {
    const current = id === null ? null : info(this.lookup(id));
    this.save({ ...this.saved, selected: id });
    return current;
  }

  async pair(link: string, signal: AbortSignal) {
    let parsed;
    try {
      parsed = parsePairingLink(link.trim());
    } catch {
      throw new Error("配对链接格式无效");
    }
    const connection = await openRemote(parsed.addresses, this.identity(), { pairingLink: link.trim() }, signal);
    connection.link.close();
    signal.throwIfAborted();
    const { deviceId, name, publicKey } = connection.host;
    const host = {
      deviceId, name, publicKey: Buffer.from(publicKey).toString("base64url"), addresses: parsed.addresses,
    };
    const hosts = this.saved.hosts.filter((item) => item.publicKey !== host.publicKey);
    this.save({ selected: host.publicKey, hosts: [...hosts, host] });
    return info(host);
  }

  async connect(id: string, signal: AbortSignal) {
    const host = this.lookup(id);
    const found = discoveredHosts(this.browser.services)
      .filter((h) => h.deviceId === host.deviceId && h.publicKey === host.publicKey);
    const addresses = [...host.addresses, ...found.flatMap((h) => h.addresses)];
    const trustedHost = { deviceId: host.deviceId, publicKey: Buffer.from(host.publicKey, "base64url") };
    try {
      const { link } = await openRemote(addresses, this.identity(), { trustedHost }, signal);
      return link;
    } catch (error) {
      // bonjour-service 对仅 A 记录变化的服务会保留旧地址。重试前重新查询。
      if (!signal.aborted) {
        this.browser.stop();
        this.browser = this.bonjour.find({ type: "tenon", protocol: "tcp" });
      }
      throw error;
    }
  }

  close() {
    this.browser.stop();
    this.bonjour.destroy();
  }
}
