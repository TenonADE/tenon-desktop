import type { DisplayIcon, Project } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { emptySlice } from "@/state/session-reducer";
import { displayLocked, managedEntries, managedName, managedProjects, useApp } from "@/state/store";
import manifest from "@/assets/objects/manifest.json";
import { TaskAvatar } from "./project-avatar";
import { AvatarFace, ManagedProjectIcon, objectImage, ProjectIcon } from "./ui/place-icons";

const html = (icon?: DisplayIcon) => renderToStaticMarkup(<ProjectIcon project={icon && { icon }} />);

it("以前能选的图标都还能显示，存过颜色的照常显示，可选的图标都有图片", () => {
  const old = ["code", "terminal", "globe", "phone", "desktop", "server", "database", "cube", "cloud", "chart", "shield", "wrench", "book", "document",
    "palette", "camera", "music", "game", "shop", "flask", "lightbulb", "rocket", "heart", "house", "laptop", "mini-pc"];
  const listed = [...manifest.computers, ...manifest.projects.flatMap(({ items }) => items)].map(({ name }) => name);
  expect(manifest.computers).toHaveLength(23);
  expect(listed.filter(name => name.startsWith("stack-"))).toHaveLength(33);
  expect(listed.filter(name => !name.startsWith("stack-"))).toHaveLength(113);
  expect(new Set(listed).size).toBe(listed.length);
  expect(listed).toEqual(expect.arrayContaining(old));
  for (const name of listed) {
    expect(html({ type: "builtin", name, color: "blue" })).toContain(`src="${objectImage(name)!}"`);
    expect(renderToStaticMarkup(<AvatarFace name="官网" color="teal" icon={{ type: "builtin", name, color: "blue" }} size="40px" />)).toContain(objectImage(name)!);
  }
});

it("不认识的图标显示默认图标，文字和首字母使用小圆图", () => {
  const folder = renderToStaticMarkup(<ProjectIcon />);
  expect(html()).toBe(folder);
  expect(renderToStaticMarkup(<ProjectIcon project={{ name: "tenon-app", path: "/tenon", avatarSource: "initials" }} />)).toContain("Ap");
  for (const name of ["spaceship", "constructor"]) expect(html({ type: "builtin", name })).toBe(folder);
  expect(html({ type: "builtin", name: "code" })).not.toBe(folder);
  expect(html({ type: "emoji", emoji: "🦊" })).toContain("🦊");
  const letters = renderToStaticMarkup(<ProjectIcon project={{ avatar: { type: "text", text: "天" }, letterColor: "violet" }} />);
  expect(letters).toContain("天");
  expect(letters).toContain("--tn-avatar-violet-from");
});

it("固定的产品或技术栈来源丢失时单行暂用首字母，跟随推荐没有候选仍用文件夹", () => {
  const row = (avatarSource: string, icon?: DisplayIcon) =>
    renderToStaticMarkup(<ProjectIcon project={{ name: "tenon", avatarSource, icon }} />);
  expect(row("desktop/icon.png")).toContain(">Te<");
  expect(row("stack-python")).toContain(">Te<");
  expect(row("stack-python", { type: "builtin", name: "stack-python" })).toContain('data-object="stack-python"');
  expect(row("auto")).toBe(html());
});

it("Domo 和话题按绑定电脑和项目取图标，未配对不借用同名项目，面板只收到本机目录", ({ onTestFinished }) => {
  const state = useApp.getInitialState();
  const { hosts, sessions } = state;
  onTestFinished(() => { Object.assign(state, { hosts, sessions }); });
  const project = (name: string): Project => ({
    type: "Project", id: "p", deviceId: name, name: "tenon", path: "/tenon", icon: { type: "builtin", name },
  });
  state.hosts = {
    local: { ...hosts.local, projects: [project("document")], plugins: [{
      type: "PluginInfo", enabled: true, status: "running",
      manifest: { id: "super-agent", name: "Domo", version: "1", api: 1, entry: "main.mjs", contributes: { coordinator: true } },
    }] },
    other: { ...hosts.local, id: "other", projects: [project("cube")] },
  };
  const session = {
    type: "Session", id: "main", projectId: "scratch", runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {},
  } as const;
  state.sessions = {
    main: { ...emptySlice("main"), session: { ...session, plugins: [{
      pluginId: "super-agent", projectIds: ["p"],
      remoteProjects: [{ peerId: "other", projectId: "p", name: "tenon" }, { peerId: "missing", projectId: "p" }],
    }] } },
    topic: { ...emptySlice("topic"), session: { ...session, id: "topic", topicOf: "main" } },
  };
  const entries = managedEntries(state, "topic")!;
  expect(entries).toEqual(managedEntries(state, "main"));
  expect(entries.map(managedName)).toEqual(["tenon", "tenon", "p"]);
  expect(managedProjects(state, "topic")).toEqual([state.hosts.local.projects[0]]);
  const icons = entries.map((item) => renderToStaticMarkup(<ManagedProjectIcon project={item} />));
  expect(icons[0]).toContain('data-object="document"');
  expect(icons[1]).toContain('data-object="cube"');
  expect(icons[2]).toContain(objectImage("folder")!);
});

it("头像里不认识的图标和没选过一样显示字母", () => {
  const face = (icon?: DisplayIcon) => renderToStaticMarkup(<AvatarFace name="tenon" color="teal" icon={icon} size="40px" />);
  expect(face()).toContain("Te");
  expect(face({ type: "builtin", name: "spaceship" })).toBe(face());
});

it("旧版电脑在线也不能改", () => {
  const { local } = useApp.getInitialState().hosts;
  expect(displayLocked({ ...local, connection: { status: "open" } })).toBe("display.unsupported");
  expect(displayLocked({ ...local, connection: { status: "open" }, features: { ...local.features, displaySettings: true } })).toBeUndefined();
  expect(displayLocked({ ...local, connection: { status: "reconnecting" }, features: { ...local.features, displaySettings: true } })).toBe("display.offline");
});

it("图片衬底只在上传的头像上生效，自动识别的产品图标保留原图且不额外裁圆角", () => {
  const face = (product: boolean) => renderToStaticMarkup(<AvatarFace color="teal" size="30px" image="data:image/png;base64,AA=="
    avatar={{ type: "image", id: "img" }} product={product} imageBackground="dark" />);
  expect(face(false)).toContain("--tn-avatar-image-dark");
  expect(face(false)).toContain("rounded-full");
  expect(face(true)).not.toContain("--tn-avatar-image-dark");
  expect(face(true)).not.toContain("28%");
  expect(face(true)).not.toContain("rounded-full");
  expect(face(true)).toContain("object-contain");
});

it("形状只改变文字和内置图标的底，无背景仅对内置图标生效，上传图片、产品图标和旧表情沿用自己的外观", () => {
  const props = { name: "Tenon", color: "teal", size: "30px", avatarShape: "octagon" } as const;
  const icon = { type: "builtin", name: "folder" } as const;
  expect(renderToStaticMarkup(<AvatarFace {...props} icon={icon} />)).toContain("<polygon");
  expect(renderToStaticMarkup(<AvatarFace {...props} />)).toContain("clip-path:polygon");
  expect(renderToStaticMarkup(<AvatarFace {...props} avatar={{ type: "text", text: "田" }} />)).toContain("clip-path:polygon");
  const bareIcon = renderToStaticMarkup(<AvatarFace {...props} avatarShape="none" icon={icon} />);
  expect(bareIcon).not.toContain("<svg");
  expect(bareIcon).toContain("size-[88%]");
  expect(renderToStaticMarkup(<AvatarFace {...props} avatarShape="none" />))
    .toBe(renderToStaticMarkup(<AvatarFace {...props} avatarShape="circle" />));
  expect(renderToStaticMarkup(<AvatarFace {...props} avatarShape="none" avatar={{ type: "text", text: "田" }} />))
    .toBe(renderToStaticMarkup(<AvatarFace {...props} avatarShape="circle" avatar={{ type: "text", text: "田" }} />));
  for (const face of [
    { icon: { type: "emoji", emoji: "🦊" } },
    { avatar: { type: "image", id: "a" }, image: "data:image/png;base64,AA==" },
    { avatar: { type: "image", id: "a" }, image: "data:image/png;base64,AA==", product: true },
  ] as const) {
    expect(renderToStaticMarkup(<AvatarFace {...props} {...face} />))
      .toBe(renderToStaticMarkup(<AvatarFace {...props} {...face} avatarShape="circle" />));
  }
});

it("工作树合在一行时，对话头像仍用自己项目的形状", ({ onTestFinished }) => {
  const state = useApp.getInitialState();
  const { hosts, sessions } = state;
  onTestFinished(() => { Object.assign(state, { hosts, sessions }); });
  const projects: Project[] = ["main", "tree"].map((id) => ({
    type: "Project", id, deviceId: "d", name: id, path: `/${id}/app`,
    repository: { id: "repo", root: `/${id}`, worktree: id === "tree" },
    icon: { type: "builtin", name: "stack-python" }, avatarShape: id === "tree" ? "octagon" : "circle",
  }));
  state.hosts = { local: { ...hosts.local, projects } };
  const face = (projectId: string) => {
    state.sessions = { s: { ...emptySlice("s"), session: {
      type: "Session", id: "s", projectId, runtimeId: "r", kind: "main", readOnly: false, canDelegate: true, config: {},
    } } };
    return renderToStaticMarkup(<TaskAvatar id="s" />);
  };
  expect(face("main")).toContain("<circle");
  expect(face("tree")).toContain("<polygon");
});
