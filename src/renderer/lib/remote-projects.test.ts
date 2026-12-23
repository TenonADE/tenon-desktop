import type { RemoteComputer } from "@tenonade/protocol";
import { describe, expect, it } from "vitest";
import { computerNote, managesRemote, projectGroups, projectNote, toggleRemote } from "./remote-projects";

const online: RemoteComputer = { peerId: "b", name: "B", state: "online", projects: [{ id: "p", name: "app" }] };

describe("其他电脑上的项目", () => {
  it("同一路径在两台电脑上算两个项目", () => {
    const selected = toggleRemote([], { peerId: "b", projectId: "p" }, true);
    expect(managesRemote(selected, "b", "p")).toBe(true);
    expect(managesRemote(selected, "c", "p")).toBe(false);
    const both = toggleRemote(selected, { peerId: "c", projectId: "p" }, true);
    expect(toggleRemote(both, { peerId: "b", projectId: "p" }, false)).toEqual([{ peerId: "c", projectId: "p" }]);
  });

  it("已选的项目不在目录里也列出，并说明原因", () => {
    const gone = { peerId: "b", projectId: "old", name: "old", computer: "B" };
    const groups = projectGroups([online], [gone, { peerId: "c", projectId: "p", name: "web", computer: "C" }]);
    expect(groups.map((group) => [group.name, group.projects.map(projectNote)])).toEqual([
      ["B", [undefined, "已从那台电脑移除"]], ["C", ["离线"]],
    ]);
    expect(online.projects).toHaveLength(1);
  });

  it("在线但没有项目的电脑不列，离线、撤销和旧版本的说明不同", () => {
    const none = { ...online, projects: [] };
    expect(projectGroups([none, { ...none, state: "offline" }], [])).toHaveLength(1);
    expect(computerNote(online)).toBeUndefined();
    expect(computerNote({ ...none, state: "offline" })).toBe("离线");
    expect(computerNote({ ...none, state: "error", error: "RemoteDelegationDisabled" })).toBe("连接已关闭或撤销");
    expect(computerNote({ ...none, error: "PeerUnsupported" })).toBe("那台电脑的 Tenon 需要更新");
  });
});
