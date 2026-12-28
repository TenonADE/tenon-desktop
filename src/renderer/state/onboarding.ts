// 新手引导是否在显示。走没走过由主进程存在 settings.json 的 onboarded。
import { create } from "zustand";
import type { DesktopBridge } from "../../shared/bridge";

export const useOnboarding = create<{
  /** first 是首次引导，功能预先打开；again 是从设置重开，显示现状。没有时不显示。 */
  mode?: "first" | "again";
}>(() => ({}));

/** 启动时判断要不要显示。没有记录时，用过旧版本的算走过，没用过的记下来，中途退出后下次还会出现。 */
export async function loadOnboarding(bridge: Pick<DesktopBridge, "getOnboarded" | "setOnboarded">, usedBefore: boolean): Promise<void> {
  let done = await bridge.getOnboarded();
  if (done === undefined) {
    done = usedBefore;
    await bridge.setOnboarded(done);
  }
  if (!done) useOnboarding.setState({ mode: "first" });
}

export const reopenOnboarding = () => useOnboarding.setState({ mode: "again" });

export function closeOnboarding(): void {
  useOnboarding.setState({ mode: undefined });
  void window.tenon?.setOnboarded(true);
}
