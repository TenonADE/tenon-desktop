// 后退、前进和浏览记录共用的一份位置记录，像浏览器一样，只在本次运行有效。
import { create } from "zustand";
import { leaveTopic, newDraft, newTopic, openSession, openSuperAgentSettings, selectSession, setPage, type TopicChoice } from "./actions";
import { DRAFT } from "./outbox";
import { shownHostIds } from "./shell";
import { isSuperAgent, parsePage, useApp, type AppState } from "./store";

const LIMIT = 50;

/** 去过的一个位置：整页、对话、新话题或新对话，总管的设置页有 page 和 sessionId。 */
export interface Visit {
  page?: AppState["page"];
  sessionId?: string;
  /** 还没建的新话题，值是它所属的总管。 */
  topic?: string;
  /** 在新话题页选过的，没动过时没有。 */
  picked?: TopicChoice;
  /** 新对话在哪台电脑。每台电脑只有一份草稿，换项目仍是同一个位置。 */
  hostId?: string;
  projectId?: string | null;
  /** 到达的时间。 */
  at: number;
}

/** visits 从旧到新，index 指向当前位置。 */
interface Navigation {
  visits: Visit[];
  index: number;
}

function locate({ page, selectedId, draft }: AppState): Visit {
  const at = Date.now();
  if (page) return { at, page, ...(selectedId && page === "superAgent" && { sessionId: selectedId }) };
  if (selectedId) return { at, sessionId: selectedId };
  const { topic, autoRuntime, runtimeId, remote, config, hostId, projectId } = draft;
  return topic ? { at, topic: topic.mainId, ...(!autoRuntime && { picked: { runtimeId, remote, config } }) } : { at, hostId, projectId };
}
/** 每台电脑只有一份新对话草稿，以前去过的那几条也换成它现在的项目，免得点回去把写好的话配上旧项目。 */
const sync = (visits: Visit[], { hostId, projectId }: Visit) =>
  hostId ? visits.map((visit) => visit.hostId === hostId ? { ...visit, projectId } : visit) : visits;
const same = (a: Visit, b: Visit) => a.page === b.page && a.sessionId === b.sessionId && a.topic === b.topic && a.hostId === b.hostId;

export const useNavigation = create<Navigation>(() => ({ visits: [locate(useApp.getState())], index: 0 }));

/** 正在回到记录里的草稿，中间经过的状态不记。 */
let reopening = false;

/** 新对话换了电脑，但原来那台没留下内容，或者是启动时恢复上次的电脑：还是同一个新对话。 */
const moved = (state: AppState, from: Visit, to: Visit) =>
  !!from.hostId && !!to.hostId && (!state.hosts[from.hostId]?.inputs[DRAFT] || !state.hosts[to.hostId]!.projectsLoaded);

useApp.subscribe((state, before) => {
  if (reopening || (state.page === before.page && state.selectedId === before.selectedId && state.draft === before.draft)) return;
  const { visits, index } = useNavigation.getState();
  const here = visits[index]!;
  const visit = locate(state);
  const last = locate(before);
  // 后退、前进时先移动 index 再打开，走到这里位置已经一致。在草稿里换了项目或 Agent 也是原地更新。
  if (same(visit, here) || (same(last, here) && moved(state, last, visit))) {
    useNavigation.setState({ visits: sync(visits.with(index, { ...visit, at: here.at }), visit) });
    return;
  }
  if (same(visit, last)) return;
  const next = sync([...visits.slice(0, index + 1), visit].slice(-LIMIT), visit);
  useNavigation.setState({ visits: next, index: next.length - 1 });
});

/** 还能去的位置在 visits 里的序号，从旧到新。已经不存在的任务、不再是总管的设置页，以及没勾选显示的电脑上的，都跳过。跳过后相邻的相同位置只留一个。 */
export function reachable({ visits, index }: Navigation, state: AppState, shown: string[]): number[] {
  const kept: number[] = [];
  visits.forEach((visit, i) => {
    const id = visit.sessionId ?? visit.topic;
    const slice = id ? state.sessions[id] : undefined;
    const hostId = slice?.hostId ?? parsePage(visit.page)?.hostId ?? visit.hostId;
    if (i !== index && ((id && !slice?.session) || (visit.page === "superAgent" && !isSuperAgent(state, visit.sessionId!)) || (hostId && !shown.includes(hostId)))) return;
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

/** 回到某台电脑的新对话，项目已经不在时用它现在的。 */
function reopenDraft({ hostId, projectId }: Visit): void {
  leaveTopic();
  const { draft, hosts } = useApp.getState();
  const host = hosts[hostId!];
  const known = projectId === null || !!host?.projects.some(({ id }) => id === projectId);
  if (host && (draft.hostId !== hostId || (known && draft.projectId !== projectId))) newDraft({ hostId, ...(known && { projectId }) });
  else selectSession(null);
}

/** 去记录里的某一条，前后的记录不变。 */
export function visitAt(index: number): void {
  const visit = useNavigation.getState().visits[index]!;
  const { page, sessionId, topic, picked } = visit;
  useNavigation.setState({ index });
  if (page === "superAgent") openSuperAgentSettings(sessionId!);
  else if (page) setPage(page);
  else if (sessionId) openSession(sessionId);
  else {
    reopening = true;
    try {
      if (topic) newTopic(topic, picked);
      else reopenDraft(visit);
    } finally {
      reopening = false;
    }
  }
}

function move(step: -1 | 1): void {
  const state = useApp.getState();
  const index = neighbor(useNavigation.getState(), state, shownHostIds(state.hosts), step);
  if (index !== undefined) visitAt(index);
}

/** 从卡片进入时沿原路返回，保留前进记录。也可能是从搜索或通知直接打开的详情。 */
export function returnToParent(id: string, hostId?: string): void {
  const { visits, index } = useNavigation.getState();
  const last = visits[index - 1];
  if (last?.sessionId === id && !last.page) visitAt(index - 1);
  else openSession(id, hostId);
}

export const goBack = () => move(-1);
export const goForward = () => move(1);
