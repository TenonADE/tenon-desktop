import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { loadLanguage, t } from "./i18n";
import { startClient } from "./state/actions";
import { flushInputs } from "./state/outbox";
import { useApp } from "./state/store";
import { loadTheme } from "./theme";
import "./styles/index.css";

// ?mock=1（TENON_MOCK=1 或开发菜单）或不在桌面端内运行时，用模拟 daemon。
const mock = new URLSearchParams(window.location.search).get("mock") === "1" || !window.tenon;

window.addEventListener("pagehide", flushInputs);

// 先取到界面语言和外观再渲染，避免先闪一下另一种。
void Promise.all([loadLanguage(), loadTheme()]).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  if (mock) startClient(true, null);
  else {
    void window.tenon!.listHosts().then(
      ({ current }) => startClient(false, current),
      () => useApp.setState({ connection: { status: "closed", detail: t("connection.hostsFailed") } }),
    );
  }
});
