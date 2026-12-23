// 后退、前进和浏览记录共用的一份位置记录，像浏览器一样，只在本次运行有效。
import { create } from "zustand";
import { openSession, openSuperAgentSettings, selectSession, setPage } from "./actions";
import { shownHostIds } from "./shell";
import { isSuperAgent, parsePage, useApp, type AppState } from "./store";

const LIMIT = 50;

/** 去过的一个位置。page 和 sessionId 都没有时是首页，总管的设置页两个都有。 */
export interface Visit {
  page?: AppState["page"];
  sessionId?: string;
  /** 到达的时间。 */
  at: number;
}

/** visits 从旧到新，index 指向当前位置。 */
interface Navigation {
  visits: Visit[];
  index: number;
}

const locate = ({ page, selectedId }: AppState): Visit => ({ at: Date.now(), ...(page && { page }), ...(selectedId && (!page || page === "superAgent") && { sessionId: selectedId }) });
const same = (a: Visit, b: Visit) => a.page === b.page && a.sessionId === b.sessionId;

export const useNavigation = create<Navigation>(() => ({ visits: [locate(useApp.getState())], index: 0 }));

useApp.subscribe((state, before) => {
  if (state.selectedId === before.selectedId && state.page === before.page) return;
  const { visits, index } = useNavigation.getState();
  const visit = locate(state);
  // 后退、前进时先移动 index 再打开，走到这里位置已经一致。
  if (same(visit, visits[index]!)) return;
  const next = [...visits.slice(0, index + 1), visit].slice(-LIMIT);
  useNavigation.setState({ visits: next, index: next.length - 1 });
});

/** 还能去的位置在 visits 里的序号，从旧到新。已经不存在的任务、不再是总管的设置页，以及没勾选显示的电脑上的，都跳过。跳过后相邻的相同位置只留一个。 */
export function reachable({ visits, index }: Navigation, state: AppState, shown: string[]): number[] {
  const kept: number[] = [];
  visits.forEach((visit, i) => {
    const slice = visit.sessionId ? state.sessions[visit.sessionId] : undefined;
    const hostId = slice?.hostId ?? parsePage(visit.page)?.hostId;
    if (i !== index && ((visit.sessionId && !slice?.session) || (visit.page === "superAgent" && !isSuperAgent(state, visit.sessionId!)) || (hostId && !shown.includes(hostId)))) return;
    const last = kept.at(-1);
    if (last === undefined || !same(visits[last]!, visit)) kept.push(i);
    else if (i === index) kept[kept.length - 1] = i;
  });
  return kept;
}

/** 后退（-1）或前进（1）会到的序号，没有时为 undefined。 */
export function neighbor(navigation: Navigation, state: AppState, shown: string[], step: -1 | 1): number | undefined {
  const kept = reachable(navigation, state, shown);
  return kept[kept.indexOf(navigation.index) + step];
}

/** 去记录里的某一条，前后的记录不变。 */
export function visitAt(index: number): void {
  const { page, sessionId } = useNavigation.getState().visits[index]!;
  useNavigation.setState({ index });
  if (page === "superAgent") openSuperAgentSettings(sessionId!);
  else if (page) setPage(page);
  else if (sessionId) openSession(sessionId);
  else selectSession(null);
}

function move(step: -1 | 1): void {
  const state = useApp.getState();
  const index = neighbor(useNavigation.getState(), state, shownHostIds(state.hosts), step);
  if (index !== undefined) visitAt(index);
}

export const goBack = () => move(-1);
export const goForward = () => move(1);
