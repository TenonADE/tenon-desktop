// 分组演示：“发布材料”跨两台电脑，里面有一个跨项目的对话分组，和一个只有一个成员的对话分组。
import type { Project, Session } from "@tenonade/protocol";
import type { MockDaemon } from "./mock-daemon";

const updatedAt = Date.now();
const materials = { id: "g-materials", name: "发布材料", updatedAt };

/** 两台电脑各自登记的项目，归在同一个项目分组里。 */
export const handbook: Project = { type: "Project", id: "p-handbook", deviceId: "dev-local", name: "handbook", path: "~/Developer/handbook", group: materials };
export const landing: Project = { type: "Project", id: "p-landing", deviceId: "MacBook", name: "landing", path: "/Users/demo/landing", group: materials };

export function seedGroups(local: MockDaemon, macbook: MockDaemon): void {
  const chat = (d: MockDaemon, projectId: string, runtimeId: string, title: string, group?: Session["group"]) => {
    const session = d.createSession(projectId, runtimeId, { title, group });
    d.startRun(session.id);
    d.endTurn(session.id, d.startTurn(session.id, title, undefined, false).turn.id, "completed");
  };
  const notes = { id: "g-notes", name: "1.0 发布说明", updatedAt };
  chat(local, handbook.id, "rt-claude", "核对手册里的截图");
  chat(local, handbook.id, "rt-codex", "翻译成英文", { id: "g-english", name: "英文版", updatedAt });
  chat(local, handbook.id, "rt-claude", "写新版安装说明", notes);
  chat(macbook, landing.id, "rt-codex", "改发布页首屏文案", notes);
}
