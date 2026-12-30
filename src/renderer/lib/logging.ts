import type { Message } from "@tenonade/protocol";
import { errorInfo } from "../../shared/logging";

let expires = 0;

export async function desktopLogs(action?: boolean | "clear") {
  const status = await window.tenon!.logStatus(action);
  expires = status.testExpiresAt ?? 0;
  return status;
}

export function logException(error: unknown, rejection: boolean) {
  window.tenon?.log({ kind: "exception", rejection, ...errorInfo(error) });
}

// 协议已经在客户端解码，主进程不再解析原文。日常模式下增量帧不产生额外 IPC。
export function logProtocol(hostId: string, direction: "send" | "receive", message: Message, length: number, started?: number) {
  const { type } = message;
  // 心跳不写日志。
  if (type === "Pong") return;
  // 内测版的到期时间会顺延，到点后再问一次主进程。
  if (expires && Date.now() >= expires) {
    expires = 0;
    void desktopLogs();
  }
  if (type !== "Request" && type !== "Response" && type !== "Error" && Date.now() >= expires) return;
  const command = type === "Request" ? message.command : undefined;
  const error = type === "Error" ? message.error : undefined;
  globalThis.window?.tenon?.log?.({
    kind: "protocol", type, hostId, direction, length,
    requestId: "requestId" in message ? message.requestId : undefined,
    streamId: "streamId" in message ? message.streamId : undefined,
    commandType: command?.type, resultType: type === "Response" ? message.result.type : undefined,
    sessionId: command && "sessionId" in command ? command.sessionId : undefined,
    projectId: command && "projectId" in command ? command.projectId ?? undefined : undefined,
    code: error?.type === "CommandError" ? error.code : error?.type,
    durationMs: started === undefined ? undefined : Math.round(performance.now() - started),
  });
}
