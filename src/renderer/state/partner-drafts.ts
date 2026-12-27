// 搭档页里还没保存的内容。存在本机。离开或退出 App 后仍在，回来可以接着改。
import type { Partner } from "@tenonade/protocol";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { setPage } from "./actions";
import { useShell } from "./shell";

/** 正在填的内容。新建时先定好 id，没有可用的 Agent 时 runtimeId 为空。 */
export type PartnerDraft = Omit<Partner, "runtimeId"> & { runtimeId?: string | undefined };

export const usePartnerDrafts = create<Record<string, PartnerDraft>>()(persist(() => ({}), { name: "tenon:partner-drafts" }));

/** 省略 partnerId 时是新建。 */
export const partnerKey = (hostId: string, partnerId = "new") => `${hostId}/${partnerId}`;

/** 不给 draft 时清掉。 */
export function setPartnerDraft(key: string, draft?: PartnerDraft): void {
  const { [key]: _, ...rest } = usePartnerDrafts.getState();
  usePartnerDrafts.setState(draft ? { ...rest, [key]: draft } : rest, true);
}

export function openPartner(hostId: string, partnerId?: string): void {
  useShell.setState({ settings: "partners", settingsHost: hostId, settingsDetail: { section: "partners", kind: "partner", ...(partnerId && { partnerId }) } });
  setPage("settings");
}
