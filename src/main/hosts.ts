import { chmodSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { join } from "node:path";
import { generateKeyPair, parseMdnsTxt, parsePairingLink } from "@tenonade/protocol/connection";
import Bonjour from "bonjour-service";
import type { HostInfo, PairedHost } from "../shared/bridge";
import { t } from "./language";
import { openRemote } from "./remote-link";

interface Host {
  deviceId: string;
  name: string;
  publicKey: string;
  addresses: string[];
}

function readPrivate(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new Error(t("main.invalidHostFile"));
  chmodSync(file, 0o600);
  return readFileSync(file);
}

function info(host: Host): HostInfo {
  return { id: host.publicKey, name: host.name };
}

// TXT 只用来找地址。即使广播与已配对主机同名，也不能更改本地信任。
function advertisedHosts(services: Bonjour.Service[]): Host[] {
  return services.flatMap(({ txt, addresses, referer, port }) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return [];
    const candidates = new Set(addresses);
    if (referer) candidates.add(referer.address);
    const ips = [...candidates].filter((ip) => isIPv4(ip) && !ip.startsWith("127."));
    if (!ips.length) return [];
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
  private hosts: Host[];
  private readonly bonjour: Bonjour;
  private browser: Bonjour.Browser;

  constructor(directory: string) {
    this.keyFile = join(directory, "client.key");
    this.hostsFile = join(directory, "paired-hosts.json");
    const file = readPrivate(this.hostsFile);
    this.hosts = file ? JSON.parse(file.toString("utf8")).hosts : [];
    this.bonjour = new Bonjour({}, () => console.warn("mDNS 发现暂不可用"));
    this.browser = this.bonjour.find({ type: "tenon", protocol: "tcp" });
  }

  private identity() {
    const saved = readPrivate(this.keyFile);
    if (saved) {
      if (saved.length !== 32) throw new Error(t("main.invalidKey"));
      return saved;
    }
    const { secretKey } = generateKeyPair();
    writeFileSync(this.keyFile, secretKey, { mode: 0o600, flag: "wx" });
    return secretKey;
  }

  private save(hosts: Host[]) {
    const temporary = this.hostsFile + "." + process.pid + ".tmp";
    writeFileSync(temporary, JSON.stringify({ hosts }), { mode: 0o600, flag: "wx" });
    renameSync(temporary, this.hostsFile);
    this.hosts = hosts;
  }

  private lookup(id: string) {
    const host = this.hosts.find((item) => item.publicKey === id);
    if (!host) throw new Error(t("main.pairFirst"));
    return host;
  }

  list(): HostInfo[] {
    return this.hosts.map(info);
  }

  remove(id: string) {
    const host = this.lookup(id);
    this.save(this.hosts.filter((item) => item !== host));
  }

  async pair(link: string, signal: AbortSignal): Promise<PairedHost> {
    let parsed;
    try {
      parsed = parsePairingLink(link.trim());
    } catch {
      throw new Error(t("main.invalidLink"));
    }
    const connection = await openRemote(parsed.addresses, this.identity(), { pairingLink: link.trim() }, signal);
    connection.link.close();
    signal.throwIfAborted();
    const { deviceId, name, publicKey } = connection.host;
    const host = {
      deviceId, name, publicKey: Buffer.from(publicKey).toString("base64url"), addresses: [...new Set(parsed.addresses)],
    };
    this.save([...this.hosts.filter((item) => item.publicKey !== host.publicKey), host]);
    return { ...info(host), deviceId, addresses: host.addresses as PairedHost["addresses"] };
  }

  async connect(id: string, signal: AbortSignal) {
    const host = this.lookup(id);
    const found = advertisedHosts(this.browser.services)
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
