import { randomUUID } from "node:crypto";
import { chmodSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { join } from "node:path";
import type { HostRoutes } from "@tenonade/protocol";
import { ConnectionRejected, generateKeyPair, parseMdnsTxt, parsePairingLink, type PairingRelay } from "@tenonade/protocol/connection";
import Bonjour from "bonjour-service";
import type { HostInfo, OpenFailure, PendingPeer, Route } from "../shared/bridge";
import { t } from "./language";
import { clientIdOf, DialError, openRemote } from "./remote-link";

interface Host {
  deviceId: string;
  name: string;
  publicKey: string;
  /** 只能经 relay 连接时为空。 */
  addresses: string[];
  lastAddress?: string;
  /** 早期配对的没有，由电脑推送后补上。 */
  relay?: PairingRelay;
  pendingPeer?: { updateId: string; pairedClientId?: string };
  /** 上次登记时本机 daemon 能保存 relay。旧 daemon 只收到地址，升级后要补一次。 */
  peerRelay?: boolean;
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

// 上次连通的排在最前，不累积过期的 mDNS 记录。
function knownAddresses({ lastAddress, addresses }: Host): string[] {
  return [...new Set(lastAddress ? [lastAddress, ...addresses] : addresses)];
}

/** 把对方明确拒绝的原因写成给用户看的说明。 */
function explain(error: unknown): never {
  if (!(error instanceof ConnectionRejected)) throw error;
  const reasons = {
    unknown_client: t("main.unknownClient"),
    pairing_expired: t("main.pairingExpired"),
    pairing_used: t("main.pairingUsed"),
    version: t("main.versionIncompatible"),
  };
  throw new Error(reasons[error.reason], { cause: error });
}

/** 连不上的原因，决定渲染层怎么重试。 */
export function failureOf(error: unknown): OpenFailure | undefined {
  if (error instanceof DialError) return error.failure;
  if (error instanceof Error && error.cause instanceof ConnectionRejected) return error.cause.reason === "version" ? "incompatible" : "rejected";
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
  private readonly freshInvites = new Set<string>();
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

  deviceId(id: string): string {
    return this.lookup(id).deviceId;
  }

  list(): HostInfo[] {
    return this.hosts.map(info);
  }

  remove(id: string) {
    const host = this.lookup(id);
    this.save(this.hosts.filter((item) => item !== host));
    this.freshInvites.delete(id);
  }

  async pair(link: string, signal: AbortSignal): Promise<HostInfo> {
    let parsed;
    try {
      parsed = parsePairingLink(link.trim());
    } catch {
      throw new Error(t("main.invalidLink"));
    }
    const connection = await openRemote(parsed, this.identity(), { pairingLink: link.trim() }, signal).catch(explain);
    connection.link.close();
    signal.throwIfAborted();
    const { deviceId, name, publicKey } = connection.host;
    const host = {
      deviceId, name, publicKey: Buffer.from(publicKey).toString("base64url"),
      addresses: [...new Set(connection.address ? [connection.address, ...parsed.addresses] : parsed.addresses)],
      relay: parsed.relay,
      pendingPeer: { updateId: randomUUID() },
    };
    this.save([...this.hosts.filter((item) => item.publicKey !== host.publicKey), host]);
    this.freshInvites.add(host.publicKey);
    return info(host);
  }

  /** peerRelay 表示本机 daemon 能保存其他电脑的 relay。 */
  takePendingPeer(id: string, peerRelay: boolean): PendingPeer | undefined {
    const saved = this.lookup(id);
    if (peerRelay && saved.relay && !saved.peerRelay && !saved.pendingPeer) this.move(saved, {});
    const host = this.lookup(id);
    if (!host.pendingPeer) return;
    const addresses = knownAddresses(host);
    // 只持久化待关联的事实。重试和重启后绝不重放用户接受邀请时的开启动作。
    // 旧 daemon 登记不了没有地址的电脑，开启动作留到能登记时。
    return { ...info(host), ...host.pendingPeer, deviceId: host.deviceId, addresses, relay: host.relay,
      restoreOutbound: (peerRelay || addresses.length > 0) && this.freshInvites.delete(id) };
  }

  finishPeer(id: string, updateId: string, peerRelay: boolean) {
    const host = this.hosts.find(item => item.publicKey === id);
    // 旧请求的回执不能清掉后来的邀请或地址变化。
    if (host?.pendingPeer?.updateId !== updateId) return;
    this.save(this.hosts.map(item => item === host ? { ...host, pendingPeer: undefined, peerRelay } : item));
  }

  /** 用一条途径连接，没有这条途径时返回 undefined。 */
  async connect(id: string, route: Route, signal: AbortSignal) {
    const host = this.lookup(id);
    const trustedHost = { deviceId: host.deviceId, publicKey: Buffer.from(host.publicKey, "base64url") };
    if (route === "relay") {
      if (!host.relay) return;
      return (await openRemote({ addresses: [], relay: host.relay }, this.identity(), { trustedHost }, signal, "relay").catch(explain)).link;
    }
    const found = advertisedHosts(this.browser.services)
      .filter((h) => h.deviceId === host.deviceId && h.publicKey === host.publicKey);
    const addresses = [...knownAddresses(host), ...found.flatMap((h) => h.addresses)];
    if (!addresses.length && !host.relay) return;
    let connection;
    try {
      connection = await openRemote({ addresses, relay: host.relay }, this.identity(), { trustedHost }, signal, "direct").catch(explain);
    } catch (error) {
      // bonjour-service 对仅 A 记录变化的服务会保留旧地址。重试前重新查询。
      if (!signal.aborted) {
        this.browser.stop();
        this.browser = this.bonjour.find({ type: "tenon", protocol: "tcp" });
      }
      throw error;
    }
    const { address, link } = connection;
    const current = this.hosts.find(item => item.publicKey === id);
    if (current && address && !signal.aborted && address !== knownAddresses(current)[0]) {
      try {
        // 仅采纳通过固定公钥握手的实际地址。
        this.move(current, { lastAddress: address });
      } catch (error) {
        link.close();
        throw error;
      }
    }
    return link;
  }

  /** 保存新的地址和 relay，并留下待办，让本机 daemon 的出站登记跟着更新。 */
  private move(host: Host, change: Partial<Host>) {
    // 配对尚未完成时仍需先绑定。
    const pairedClientId = host.pendingPeer ? host.pendingPeer.pairedClientId : clientIdOf(this.identity());
    const next = { ...host, ...change, pendingPeer: { updateId: randomUUID(), pairedClientId } };
    this.save(this.hosts.map(item => item === host ? next : item));
  }

  /**
   * 用电脑推送的地址整体替换，规则见 `../protocol/docs/connection.md` 的“更新主机地址”。返回地址或 relay 有没有变。
   * 新地址只是拨号的候选，用配对时固定的公钥握手成功才算连上这台电脑。
   */
  saveRoutes(id: string, { addresses, relay }: HostRoutes, direct: boolean): boolean {
    const host = this.hosts.find(item => item.publicKey === id);
    if (!host || (!addresses.length && !relay)) return false;
    const before = knownAddresses(host);
    // 正在用的地址电脑不一定知道，例如经过端口转发。直连成功时它已排在最前。
    const next = [...new Set(direct && before.length ? [before[0]!, ...addresses] : addresses)];
    const change = { addresses: next, relay, lastAddress: next.find(address => address === host.lastAddress) };
    const changed = next.length !== before.length || next.some(address => !before.includes(address)) ||
      relay?.url !== host.relay?.url || relay?.routeId !== host.relay?.routeId || relay?.stunAddress !== (host.relay as HostRoutes["relay"])?.stunAddress;
    if (changed) this.move(host, change);
    return changed;
  }

  close() {
    this.browser.stop();
    this.bonjour.destroy();
  }
}
