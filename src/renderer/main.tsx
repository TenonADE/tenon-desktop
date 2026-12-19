import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startClient } from "./state/actions";
import "./styles/index.css";

// ?mock=1（TENON_MOCK=1 或开发菜单）或不在桌面端内运行时，用模拟 daemon。
const mock = new URLSearchParams(window.location.search).get("mock") === "1" || !window.tenon;
startClient(mock);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
