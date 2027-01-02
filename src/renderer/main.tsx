import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { loadLanguage, t } from "./i18n";
import { toastError } from "./components/ui/toast";
import { desktopLogs, logException } from "./lib/logging";
import { useApp, type AppState } from "./state/store";
import { loadOnboarding } from "./state/onboarding";
import { useShell } from "./state/shell";
import { loadPanelFile } from "./lib/panel-host";
import { loadArtifactFile } from "./lib/artifact-host";
import { clearPreviewImages } from "./lib/preview-image";
import { previews, useWindowVisible } from "./lib/preview-pool";
import { openSession, retryClients, startClients } from "./state/actions";
import { restoreWindow, watchClose } from "./state/window-sleep";
import { flushInputs } from "./state/outbox";
import { flushChats } from "./state/chat-cache";
import { startClock } from "./state/reminders";
import { loadTheme } from "./theme";
import "./styles/index.css";

// ?mock=1（TENON_MOCK=1 或开发菜单）或不在桌面端内运行时，用模拟 daemon。
const mock = new URLSearchParams(window.location.search).get("mock") === "1" || !window.tenon;
// 界面状态一有变化就会写入，赶在那之前看以前有没有用过。
const usedBefore = localStorage.getItem("tenon:shell") !== null;

window.addEventListener("error", event => logException(event.error ?? event.message, false));
window.addEventListener("unhandledrejection", event => logException(event.reason, true));
window.addEventListener("pagehide", flushInputs);
window.addEventListener("pagehide", flushChats);
window.addEventListener("blur", flushChats);
window.addEventListener("focus", retryClients);
window.addEventListener("online", retryClients);
let resumeThumbnails: (() => void) | undefined;
window.tenon?.onWindowVisibility(visible => {
  useWindowVisible.setState(visible);
  if (visible) {
    resumeThumbnails?.();
    resumeThumbnails = undefined;
  } else {
    resumeThumbnails ??= previews.pause();
    clearPreviewImages();
  }
});
if (!mock && window.tenon?.platform === "darwin") watchClose(window.tenon);
window.tenon?.servePanels(loadPanelFile);
window.tenon?.serveArtifacts(loadArtifactFile);
window.tenon?.onNotificationClick((id, hostId) => {
  if (useApp.getState().sessions[id]?.hostId === hostId) return openSession(id, hostId);
  // 关闭窗口后点旧通知，等新窗口载入对应电脑的对话。
  const stop = useApp.subscribe(({ sessions }) => {
    if (sessions[id]?.hostId !== hostId) return;
    stop();
    openSession(id, hostId);
  });
});

// 插件页面的路由含电脑公钥，页面名称只取类别。
const view = ({ page, selectedId }: AppState) => page?.startsWith("plugin:") ? "plugin" : page ?? (selectedId ? "session" : "draft");
useApp.subscribe((next, prev) => {
  const action = next.page !== prev.page ? "navigate" : next.selectedId !== prev.selectedId ? "selectSession"
    : next.draft.projectId !== prev.draft.projectId ? "selectProject" : undefined;
  if (action) window.tenon?.log({ kind: "action", action, sessionId: next.selectedId ?? undefined,
    projectId: next.selectedId ? undefined : next.draft.projectId ?? undefined, before: view(prev), after: view(next) });
});
useShell.subscribe((next, prev) => {
  const editing = next.editing ?? prev.editing;
  if (editing && next.editing !== prev.editing) {
    window.tenon?.log({ kind: "action", action: "editing", hostId: editing.hostId, projectId: editing.projectId,
      before: !!prev.editing, after: !!next.editing });
  }
  for (const action of ["open", "activity", "palette", "history", "addingHost", "overview"] as const) {
    if (next[action] !== prev[action]) window.tenon?.log({ kind: "action", action: action === "open" ? "toggleSidebar" : action, before: prev[action], after: next[action] });
  }
});

// 先取到界面语言、外观和要不要显示引导再渲染，避免先闪一下另一种。读不到时直接进主界面。
const onboarding = mock ? undefined : loadOnboarding(window.tenon!, usedBefore).catch((error) => logException(error, true));
const resuming = !mock && window.tenon?.platform === "darwin" ? window.tenon.resume() : undefined;
void Promise.all([loadLanguage(), loadTheme(), onboarding, resuming]).then(([, , , saved]) => {
  // 先挂载提示组件，避免启动时恢复草稿的提示早于订阅。
  const root = createRoot(document.getElementById("root")!);
  flushSync(() => root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  ));
  if (window.tenon) {
    const stopped = () => toastError(t("logs.stopped"));
    window.tenon.onLogStopped(stopped);
    void desktopLogs().then(status => { if (status.writeStopped) stopped(); });
  }
  startClock();
  startClients(mock);
  restoreWindow(saved);
});
