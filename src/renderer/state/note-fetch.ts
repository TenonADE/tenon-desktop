import type { NoteFetchMethod, NotePreview } from "@tenonade/protocol";
import { errorCode, errorText } from "./actions";
import { t } from "../i18n";
import { clientFor } from "./connections";

export function fetchFailure(error: unknown) {
  switch (errorCode(error)) {
    case "NoteLoginRequired": return t("notes.login");
    case "NoteNoContent": return t("notes.noContent");
    case "NoteUnreachable": return t("notes.unreachable");
    case "FirecrawlNotConfigured": return t("notes.noFirecrawl");
    default: return errorText(error);
  }
}

// 取消时响应可能已到达客户端，回调仍在微任务队列里。
export function fetchPreview(hostId: string, url: string, method: NoteFetchMethod | undefined, signal: AbortSignal,
  receive: (result: NotePreview | Error) => void) {
  return clientFor(hostId).request({ type: "FetchNote", url, method }, undefined, signal).then(
    result => { if (!signal.aborted) receive(result); },
    error => { if (!signal.aborted) receive(error); },
  );
}
