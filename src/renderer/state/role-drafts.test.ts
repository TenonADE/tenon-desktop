import { afterEach, describe, expect, it } from "vitest";
import { leaveRoleDraft, roleChanged, roleValue, setRoleDraft, useRoleDrafts } from "./role-drafts";

afterEach(() => setRoleDraft("s"));

describe("角色说明的本机修改", () => {
  it("原文保存，不裁剪首尾空白；纯空白按清空处理", () => {
    expect(roleValue("  你负责发布\n")).toBe("  你负责发布\n");
    expect(roleValue(" \n\t")).toBeNull();
    expect(roleValue("")).toBeNull();
  });

  it("只有要保存的值不同才算改过", () => {
    expect(roleChanged(undefined, "旧")).toBe(false);
    expect(roleChanged("旧", "旧")).toBe(false);
    expect(roleChanged("旧\n", "旧")).toBe(true);
    expect(roleChanged("", "旧")).toBe(true);
    expect(roleChanged(" ", undefined)).toBe(false);
  });

  it("离开时留下没保存的内容，没有实际修改的不留", () => {
    setRoleDraft("s", "没写完");
    expect(leaveRoleDraft("s")).toBe(true);
    expect(useRoleDrafts.getState()).toEqual({ s: "没写完" });
    setRoleDraft("s", " ");
    expect(leaveRoleDraft("s")).toBe(false);
    expect(useRoleDrafts.getState()).toEqual({});
  });
});
