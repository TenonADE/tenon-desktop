// 设计师自己的存储。看某个状态时 localStorage 换成了内存里的，见 boot.ts。
declare global {
  interface Window {
    ownStorage?: Storage;
  }
}

/** 正在看的状态，存在 sessionStorage，关掉窗口就结束。 */
export const STATE_KEY = "tenon:design:state";
/** 退出状态后要打开状态列表，值是刚看的那个。 */
export const LIST_KEY = "tenon:design:state-list";
export const SEEN_KEY = "tenon:design:seen";

export const ownStorage = (): Storage => window.ownStorage ?? localStorage;
