// 设计版的状态：演示数据的档位和叠加情况，以及查到的设计版更新。
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DemoMode, DemoSettings, DesignUpdate } from "../../shared/design";

const KEY = "tenon:design";

// PURE 标注让正式构建能整个去掉这个模块。
export const useDemo = /* @__PURE__ */ (/* @__PURE__ */ create<DemoSettings>())(/* @__PURE__ */ persist(
  (): DemoSettings => ({ mode: "daily", offline: false, loggedOut: false, slow: false, failing: false }),
  { name: KEY },
));

/** 换一档演示数据：清掉界面存下的草稿、已读位置等，重新载入。主题和语言存在主进程，不受影响。 */
export function setMode(mode: DemoMode): void {
  useDemo.setState({ mode });
  // main.tsx 在 pagehide 时把草稿写回，这里后注册，排在它后面清。
  window.addEventListener("pagehide", () => {
    for (const key of Object.keys(localStorage)) if (key !== KEY && key !== "tenon:shell") localStorage.removeItem(key);
  }, { once: true });
  location.reload();
}

export const useDesignUpdate = /* @__PURE__ */ create<{ update: DesignUpdate | null }>(() => ({ update: null }));
