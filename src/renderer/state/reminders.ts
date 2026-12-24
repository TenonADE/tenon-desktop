// 稍后提醒：到时间后重新归类，用户看过到期的对话并切走后清除。daemon 到期时不发消息。
import { snooze } from "./actions";
import { reminderOf, sessionOnline, useApp, type AppState } from "./store";

/** 每到整分钟更新 now，归类和相对时间随之更新。电脑睡眠时定时器暂停，醒来后最多晚一分钟。 */
export function startClock(): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    const now = Date.now();
    useApp.setState({ now });
    timer = setTimeout(tick, 60_000 - now % 60_000);
  };
  tick();
  return () => clearTimeout(timer);
}

const viewing = ({ selectedId, page }: AppState) => page ? null : selectedId;

useApp.subscribe((state, before) => {
  const left = viewing(before);
  if (left && left !== viewing(state) && reminderOf(state, left) === "due" && sessionOnline(state, left)) void snooze([left], null);
});
