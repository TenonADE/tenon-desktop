import { createHmac, randomBytes } from "node:crypto";
import { commandResultTypes } from "@tenonade/protocol";
import { errorInfo, type RendererLog } from "../../shared/logging";

const key = randomBytes(32);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const alias = (prefix: string, value?: string) => typeof value === "string"
  ? prefix + "#" + createHmac("sha256", key).update(value).digest("hex").slice(0, 12) : undefined;
const id = (value?: string) => typeof value === "string" && uuid.test(value) ? value : alias("id", value);
const number = (value?: number) => Number.isSafeInteger(value) ? value : undefined;
const results = new Set(Object.values(commandResultTypes));
const actions = ["navigate", "selectSession", "selectProject", "toggleSidebar", "allTasks", "palette", "history", "addingHost", "editing", "taskSettings", "overview"];
const pages = ["settings", "superAgent", "plugins", "plugin", "session", "draft"];
const state = (value: unknown) => typeof value === "boolean" || (typeof value === "string" && pages.includes(value)) ? value : undefined;

function stackFrames({ messageLength, frames }: ReturnType<typeof errorInfo>) {
  const stack = [];
  for (const line of Array.isArray(frames) ? frames.slice(0, 10) : []) {
    if (typeof line !== "string") continue;
    const frame = /^\s+at (?:async )?(?:(?:new )?([\w.$#]{1,128})(?: \[as [\w$]+\])? \((.+)\)|(\S+))$/.exec(line);
    if (!frame) continue;
    const location = /(?:^|[/\\]|node:)([\w.-]{1,128}):(\d{1,9}):(\d{1,9})$/.exec(frame[2] ?? frame[3]!);
    if (!location) continue;
    stack.push({ function: frame[1] ?? "<anonymous>", file: location[1], line: Number(location[2]), column: Number(location[3]) });
  }
  return { messageLength: number(messageLength), stack };
}

export const exception = (error: unknown) => stackFrames(errorInfo(error));

type RecordParts = { daily?: string; detail?: string; fields: object; extra?: object };

// 不展开 IPC 参数。电脑 ID 是公钥，项目 ID 可能是路径，两者只留进程内可比对的代号。
export function rendererRecord(event: RendererLog, testing: boolean): RecordParts | undefined {
  switch (event?.kind) {
    case "exception":
      return { daily: "Renderer exception", fields: { rejection: event.rejection === true, ...stackFrames(event) } };
    case "action":
      if (!actions.includes(event.action)) return;
      return { daily: "Action", fields: { action: event.action, host: host(event.hostId), sessionId: id(event.sessionId), projectId: alias("path", event.projectId) },
        detail: "UI state", extra: { before: state(event.before), after: state(event.after) } };
    case "connection":
      if (!["connecting", "open", "reconnecting", "rejected", "closed"].includes(event.status)) return;
      return { daily: "Connection", fields: { host: host(event.hostId), status: event.status } };
    case "protocol": {
      const { type, requestId, commandType, resultType, code } = event;
      const daily = type === "Request" ? "Request" : type === "Response" || type === "Error" ? "Result" : undefined;
      if (!daily && !testing) return;
      if (typeof type !== "string" || !/^[A-Z][A-Za-z]{1,40}$/.test(type)) return;
      return {
        daily, detail: "Protocol",
        fields: { host: host(event.hostId), requestId: id(requestId), sessionId: id(event.sessionId), projectId: alias("path", event.projectId),
          commandType: typeof commandType === "string" && Object.hasOwn(commandResultTypes, commandType) ? commandType : undefined,
          code: typeof code === "string" && /^[A-Z][A-Za-z0-9_]{1,60}$/.test(code) ? code : undefined, durationMs: number(event.durationMs) },
        extra: { direction: event.direction === "send" ? "send" : "receive", type, length: number(event.length),
          streamId: id(event.streamId), resultType: resultType && results.has(resultType) ? resultType : undefined },
      };
    }
  }
}

const host = (hostId?: string) => hostId === "local" ? "local" : alias("host", hostId);
