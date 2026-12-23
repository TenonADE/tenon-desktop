import type { DisplayIcon } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { displayLocked, useApp } from "@/state/store";
import { FolderIcon, ProjectIcon } from "./ui/place-icons";

const html = (icon?: DisplayIcon) => renderToStaticMarkup(<ProjectIcon icon={icon} />);

it("不认识的内置图标显示默认图标，不认识的颜色不上色", () => {
  const folder = renderToStaticMarkup(<FolderIcon />);
  expect(html()).toBe(folder);
  for (const name of ["rocket", "constructor"]) expect(html({ type: "builtin", name })).toBe(folder);
  expect(html({ type: "builtin", name: "code" })).not.toBe(folder);
  expect(html({ type: "builtin", name: "code", color: "pink" })).toBe(html({ type: "builtin", name: "code" }));
  expect(html({ type: "emoji", emoji: "🦊" })).toContain("🦊");
});

it("旧版电脑在线也不能改", () => {
  const { local } = useApp.getInitialState().hosts;
  expect(displayLocked({ ...local, connection: { status: "open" } })).toBe("display.unsupported");
  expect(displayLocked({ ...local, connection: { status: "open" }, features: { ...local.features, displaySettings: true } })).toBeUndefined();
  expect(displayLocked({ ...local, connection: { status: "reconnecting" }, features: { ...local.features, displaySettings: true } })).toBe("display.offline");
});
