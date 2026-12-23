import type { Command, CommandResult, Message } from "@tenonade/protocol";

export type RendererLog =
  | { kind: "connection"; hostId: string; status: string }
  | { kind: "action"; action: string; hostId?: string; sessionId?: string; projectId?: string; before?: string | boolean; after?: string | boolean }
  | { kind: "protocol"; hostId: string; direction: "send" | "receive"; type: Message["type"]; length: number;
      commandType?: Command["type"]; resultType?: CommandResult["type"]; requestId?: string; streamId?: string;
      sessionId?: string; projectId?: string; durationMs?: number; code?: string }
  | { kind: "exception"; rejection: boolean; messageLength: number; frames: string[] };

// 跳过整个 message，包含跨行消息中伪造的 at 行。非 Error 的 rejection 也只留长度。
export function errorInfo(error: unknown) {
  const message = typeof error === "string" ? error : error instanceof Error && typeof error.message === "string" ? error.message : "";
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : "";
  const start = stack.indexOf(message);
  return { messageLength: message.length, frames: start < 0 ? [] : stack.slice(start + message.length).split("\n", 11).slice(1) };
}
