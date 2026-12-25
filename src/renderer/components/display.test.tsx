import type { DisplayIcon } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { displayLocked, useApp } from "@/state/store";
import { ProjectIcon } from "./ui/place-icons";

const html = (icon?: DisplayIcon) => renderToStaticMarkup(<ProjectIcon project={icon && { icon }} />);

it("不认识的内置图标显示默认图标，图标自带的颜色不用，文字头像显示文件夹", () => {
  const folder = renderToStaticMarkup(<ProjectIcon />);
  expect(html()).toBe(folder);
  for (const name of ["spaceship", "constructor"]) expect(html({ type: "builtin", name })).toBe(folder);
  expect(html({ type: "builtin", name: "code" })).not.toBe(folder);
  expect(html({ type: "builtin", name: "code", color: "blue" })).toBe(html({ type: "builtin", name: "code" }));
  expect(html({ type: "emoji", emoji: "🦊" })).toContain("🦊");
  expect(renderToStaticMarkup(<ProjectIcon project={{ icon: { type: "emoji", emoji: "🦊" }, avatar: { type: "text", text: "天" } }} />)).toBe(folder);
});

it("旧版电脑在线也不能改", () => {
  const { local } = useApp.getInitialState().hosts;
  expect(displayLocked({ ...local, connection: { status: "open" } })).toBe("display.unsupported");
  expect(displayLocked({ ...local, connection: { status: "open" }, features: { ...local.features, displaySettings: true } })).toBeUndefined();
  expect(displayLocked({ ...local, connection: { status: "reconnecting" }, features: { ...local.features, displaySettings: true } })).toBe("display.offline");
});
