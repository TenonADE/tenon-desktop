import { t } from "../i18n";
import type { ProtocolClient } from "../lib/client";
import type { MockDaemon } from "../lib/mock/mock-daemon";

export interface Connection {
  client: ProtocolClient;
  inFlight: Set<string>;
  views: Set<string>;
  projects(): Promise<void>;
  sessions(): Promise<void>;
  syncPeer(): Promise<void>;
  demo?: MockDaemon;
}

export const connections = new Map<string, Connection>();

export function clientFor(hostId: string): ProtocolClient {
  const client = connections.get(hostId)?.client;
  if (!client) throw new Error(t("error.noClient"));
  return client;
}
