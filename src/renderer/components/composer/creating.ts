import { create } from "zustand";
import { inputKey } from "@/state/actions";
import { useApp } from "@/state/store";

const useCreating = create<Record<string, boolean>>(() => ({}));

/** 当前草稿是不是正在创建任务。记在组件外，离开首页再回来仍有效。 */
export function useDraftCreating(): [creating: boolean, track: (done: Promise<void>) => void] {
  const draft = useApp((state) => state.selectedId ? undefined : `${state.draft.hostId}:${inputKey(state)}`);
  const creating = useCreating((state) => draft !== undefined && !!state[draft]);
  return [creating, (done) => {
    if (draft === undefined) return;
    useCreating.setState({ [draft]: true });
    void done.finally(() => useCreating.setState({ [draft]: false }));
  }];
}
