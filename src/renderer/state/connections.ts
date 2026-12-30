import type { ActivityNotice, GetPluginView } from "@tenonade/protocol";
import type { ChatCache } from "./chat-cache";
import { t } from "../i18n";
import type { ProtocolClient } from "../lib/client";
import type { MockDaemon } from "../lib/mock/mock-daemon";

/** 一个原生视图。同一个视图在不同任务或项目里内容不同。 */
export type ViewRef = Pick<GetPluginView, "pluginId" | "viewId" | "sessionId" | "projectId">;

export const viewKey = ({ pluginId, viewId, sessionId, projectId }: ViewRef) => JSON.stringify([pluginId, viewId, sessionId, projectId]);

export interface Connection {
  client: ProtocolClient;
  cache: ChatCache;
  notices: Map<string, ActivityNotice[]>;
  readers: Map<string, number>;
  /** 正在等结果的发送和头像读取，用消息或图片的 ID。 */
  inFlight: Set<string>;
  /** 正在显示的视图和显示它的地方有几处。 */
  views: Map<string, { ref: ViewRef; count: number }>;
  projects(): Promise<void>;
  sessions(): Promise<void>;
  remoteRuntimes(): Promise<void>;
  syncPeer(): Promise<void>;
  demo?: MockDaemon;
}

export const connections = new Map<string, Connection>();

export function clientFor(hostId: string): ProtocolClient {
  const client = connections.get(hostId)?.client;
  if (!client) throw new Error(t("error.noClient"));
  return client;
}
