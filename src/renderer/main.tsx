import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startClient } from "./state/actions";
import { useApp } from "./state/store";
import "./styles/index.css";

// ?mock=1（TENON_MOCK=1 或开发菜单）或不在桌面端内运行时，用模拟 daemon。
const mock = new URLSearchParams(window.location.search).get("mock") === "1" || !window.tenon;
if (mock) startClient(true, null);
else {
  void window.tenon!.listHosts().then(
    ({ current }) => startClient(false, current),
    () => useApp.setState({ connection: { status: "closed", detail: "无法读取已配对主机" } }),
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
