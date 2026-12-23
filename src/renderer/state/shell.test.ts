// 勾选显示哪些电脑。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chooseHost, forgetHost, showHost, shownHostIds, startHostId, useShell } from "./shell";
import { createHost, useApp } from "./store";

const initial = useApp.getState();
const online = { status: "open" as const };
const add = (...ids: string[]) => useApp.setState(({ hosts }) => ({
  hosts: { ...hosts, ...Object.fromEntries(ids.map((id) => [id, { ...createHost({ id, name: id }), connection: online }])) },
}));
const remove = (id: string) => {
  const { [id]: _, ...hosts } = useApp.getState().hosts;
  useApp.setState({ hosts: hosts as typeof initial.hosts });
  forgetHost(id);
};
const shown = () => shownHostIds(useApp.getState().hosts);

beforeEach(() => add("a", "b"));
afterEach(() => {
  useApp.setState(initial, true);
  useShell.setState({ hiddenHosts: [] });
});

describe("勾选显示的电脑", () => {
  it("默认都显示，可以取消和恢复，最后一台不能取消", () => {
    expect(shown()).toEqual(["local", "a", "b"]);
    showHost("a", false);
    showHost("local", false);
    expect(shown()).toEqual(["b"]);
    showHost("b", false);
    expect(shown()).toEqual(["b"]);
    showHost("a", true);
    expect(shown()).toEqual(["a", "b"]);
  });

  it("新添加的默认显示；移除后忘掉勾选，再添加时也显示", () => {
    showHost("a", false);
    add("c");
    expect(shown()).toEqual(["local", "b", "c"]);
    remove("a");
    add("a");
    expect(shown()).toContain("a");
  });

  it("只剩没勾选的电脑时改为勾选本机，之后添加电脑也不会丢", () => {
    showHost("local", false);
    showHost("a", false);
    remove("b");
    expect(shown()).toEqual(["local"]);
    add("c");
    expect(shown()).toEqual(["local", "c"]);
  });

  it("还没读到的电脑保留原来的勾选", () => {
    useShell.setState({ hiddenHosts: ["later"] });
    showHost("a", false);
    add("later");
    expect(shown()).toEqual(["local", "b"]);
  });

  it("新任务放在当前这台；它没勾选时换成勾选了的，先选在线的", () => {
    expect(startHostId(useApp.getState())).toBe("local");
    showHost("local", false);
    useApp.setState(({ hosts }) => ({ hosts: { ...hosts, a: { ...hosts.a!, connection: { status: "reconnecting" } } } }));
    expect(startHostId(useApp.getState())).toBe("b");
    expect(chooseHost(useApp.getState().hosts, ["a"], "local")).toBe("a");
    expect(chooseHost(useApp.getState().hosts, [], "local")).toBeUndefined();
  });
});
