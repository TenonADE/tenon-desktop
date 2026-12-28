// Domo 长期要求里还没保存的修改，存在本机。离开设置页或退出后仍在，回来可以接着改。
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useApp } from "./store";

/** 长期要求最多这么多个 Unicode 码点。 */
export const ROLE_LIMIT = 4000;

/** 键为总管的任务 ID，没有修改时不留。 */
export const useRoleDrafts = create<Record<string, string>>()(persist(() => ({}), { name: "tenon:role-drafts" }));

export function setRoleDraft(id: string, text?: string): void {
  const { [id]: _, ...rest } = useRoleDrafts.getState();
  useRoleDrafts.setState(text === undefined ? rest : { ...rest, [id]: text }, true);
}

/** 保存时发给 daemon 的值：原文，纯空白按清空处理。 */
export const roleValue = (text: string): string | null => /\S/.test(text) ? text : null;

/** 修改和已保存的内容不同。 */
export const roleChanged = (draft: string | undefined, saved: string | undefined) => draft !== undefined && roleValue(draft) !== (saved ?? null);

/** 离开设置页时调用，返回是否还有没保存的修改。 */
export function leaveRoleDraft(id: string): boolean {
  const changed = roleChanged(useRoleDrafts.getState()[id], useApp.getState().sessions[id]?.session?.superAgentSettings?.roleInstructions);
  if (!changed) setRoleDraft(id);
  return changed;
}
