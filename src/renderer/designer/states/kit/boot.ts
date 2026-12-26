// 比 App 先运行，由 electron.vite.design.config.ts 插进页面。看某个状态时，界面存的东西只放在内存里：
// 每次载入都从头开始，设计师自己的草稿、侧栏和演示档位一点不动，退出就恢复。
import { STATE_KEY } from "./storage";

if (sessionStorage.getItem(STATE_KEY)) {
  const values = new Map<string, string>();
  const memory: Storage = {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, String(value)),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
  };
  window.ownStorage = localStorage;
  Object.defineProperty(window, "localStorage", { value: memory });
}
