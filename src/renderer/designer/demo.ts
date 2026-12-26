// 设计版的状态：演示数据的档位和叠加情况，以及查到的设计版更新。
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DemoMode, DemoSettings, DesignUpdate } from "../../shared/design";
import { ownStorage, SEEN_KEY, STATE_KEY } from "./states/kit/storage";

const KEY = "tenon:design";

// PURE 标注让正式构建能整个去掉这个模块。
export const useDemo = /* @__PURE__ */ (/* @__PURE__ */ create<DemoSettings>())(/* @__PURE__ */ persist(
  (): DemoSettings => ({ mode: "daily", offline: false, loggedOut: false, slow: false, failing: false }),
  { name: KEY },
));

/** 换一档演示数据：清掉界面存下的草稿、已读位置等，重新载入。主题和语言存在主进程，不受影响。 */
export function setMode(mode: DemoMode): void {
  const storage = ownStorage();
  if (sessionStorage.getItem(STATE_KEY)) {
    // 在某个状态里换档位等于退出它。这时 useDemo 里是状态要的设置，设计师自己的从原处读。
    sessionStorage.removeItem(STATE_KEY);
    void window.tenonDesign!.prepare({ replies: [] });
    storage.setItem(KEY, JSON.stringify({ version: 0, state: { ...JSON.parse(storage.getItem(KEY) ?? "{}").state, mode } }));
  } else useDemo.setState({ mode });
  // main.tsx 在 pagehide 时把草稿写回，这里后注册，排在它后面清。
  window.addEventListener("pagehide", () => {
    for (const key of Object.keys(storage)) if (![KEY, SEEN_KEY, "tenon:shell"].includes(key)) storage.removeItem(key);
  }, { once: true });
  location.reload();
}

export const useDesignUpdate = /* @__PURE__ */ create<{ update: DesignUpdate | null }>(() => ({ update: null }));
