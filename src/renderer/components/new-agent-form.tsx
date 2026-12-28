// 新建 Domo 要填的内容和提交，弹窗和新手引导共用。
import type { AvatarUpdate, ManagedRemoteProject, SessionConfig } from "@tenonade/protocol";
import { CaretRightIcon } from "@/components/ui/icons.gen";
import { useState, type ReactNode, type RefObject } from "react";
import { AvatarPicker } from "@/components/avatar-picker";
import { PermissionField } from "@/components/composer/permission-menu";
import { ManagedProjectPicker } from "@/components/composer/place";
import { SettingsRow } from "@/components/settings/group";
import { fieldClass, inputClass } from "@/components/ui/field";
import { useT } from "@/i18n";
import { randomAvatar } from "@/lib/avatar";
import { imageUrl } from "@/lib/avatar-image";
import { cn } from "@/lib/cn";
import { manageProjects } from "@/lib/plugins";
import { mergeConfig, modesOf } from "@/lib/session-config";
import { createSuperAgent, errorText } from "@/state/actions";
import { lastAssistant, withLastModel } from "@/state/last-choice";
import { ROLE_LIMIT, roleValue } from "@/state/role-drafts";
import { hostRuntime, remotePlace, supportsAvatar, type Draft, type HostState } from "@/state/store";
import { agentPlugin } from "./use-super-agent";

/** 换电脑后要重选的几项。没选 Agent 时用那台电脑上次用的。 */
interface Choices extends Pick<Draft, "runtimeId" | "remote"> {
  config: SessionConfig;
  projectIds: string[];
  remoteProjects: ManagedRemoteProject[];
}

const NO_CHOICES: Choices = { config: {}, projectIds: [], remoteProjects: [] };

export type AgentForm = ReturnType<typeof useAgentForm>;

export function useAgentForm(host: HostState) {
  const [avatar, setAvatar] = useState<AvatarUpdate | null>(randomAvatar);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [error, setError] = useState<string>();
  const [choices, setChoices] = useState(NO_CHOICES);

  const { projectIds, remoteProjects, remote, runtimeId } = choices.runtimeId ? choices : { ...choices, ...lastAssistant(host) };
  const runtime = runtimeId ? hostRuntime(host, runtimeId, remote?.peerId) : undefined;
  const config = withLastModel(runtime, choices.config);
  const place = remotePlace(host, runtimeId, remote?.peerId);
  const plugin = agentPlugin(host);
  const over = [...role].length - ROLE_LIMIT;
  const change = (next: Partial<Choices>) => setChoices((before) => ({ ...before, ...next }));

  /** 没建成返回 false，原因在 error 里。open 为 false 时留在原处，不进入它的对话。 */
  const create = async (open: boolean): Promise<boolean> => {
    const roleInstructions = roleValue(role);
    const { id: pluginId } = plugin!.manifest;
    setError(undefined);
    try {
      await createSuperAgent(host.id, {
        runtimeId: runtimeId!, title: name.trim(), ...(remote && { remote }), ...(Object.keys(config).length && { config }),
        plugins: manageProjects([{ pluginId }], pluginId, projectIds, remoteProjects),
      }, { ...(avatar && supportsAvatar(host) && { avatar }), ...(roleInstructions && { roleInstructions }) }, open);
      return true;
    } catch (failure) {
      setError(errorText(failure, place));
      return false;
    }
  };

  return {
    host, avatar, setAvatar, name, setName, role, setRole, over, projectIds, remoteProjects, change, place, error, create,
    ready: !!name.trim() && !!runtimeId && !!plugin && over <= 0,
    assistant: { hostId: host.id, picked: { runtimeId, remote }, runtime, config },
    changeConfig: (next: SessionConfig) => change({ config: mergeConfig(config, next) }),
    reset: () => setChoices(NO_CHOICES),
  };
}

/** 头像和名称。 */
export function AgentIdentity({ form: { host, avatar, setAvatar, name, setName }, input }: { form: AgentForm; input?: RefObject<HTMLInputElement | null> }) {
  const t = useT();
  return (
    <div className="mb-2 flex items-center gap-4">
      {supportsAvatar(host) && (
        <AvatarPicker id="draft" avatar={avatar} image={avatar?.type === "image" ? imageUrl(avatar.data) : undefined} size="56px" onPick={setAvatar} />
      )}
      <input
        ref={input} aria-label={t("agent.name")} required placeholder={t("agent.namePlaceholder")} value={name}
        onChange={(event) => setName(event.target.value)} className={cn(inputClass, "flex-1")}
      />
    </div>
  );
}

export function ManagedRow({ form: { host, projectIds, remoteProjects, change } }: { form: AgentForm }) {
  const t = useT();
  return (
    <SettingsRow label={t("composer.managed")}>
      <ManagedProjectPicker key={host.id} hostId={host.id} projectIds={projectIds} remoteProjects={remoteProjects} onChange={(local, others) => change({ projectIds: local, remoteProjects: others })} />
    </SettingsRow>
  );
}

export function ModeRow({ form: { assistant: { runtime, config }, changeConfig } }: { form: AgentForm }) {
  const t = useT();
  return (
    <SettingsRow label={t("mode.title")}>
      {runtime && modesOf(runtime).length ? <PermissionField runtime={runtime} config={config} onChange={changeConfig} /> : <span className="text-fg-muted">{t("mode.native")}</span>}
    </SettingsRow>
  );
}

/** 长期要求的说明和输入框。 */
export function RoleField({ form: { role, setRole } }: { form: AgentForm }) {
  const t = useT();
  return (
    <>
      <p className="text-meta text-fg-muted">{t("agent.roleDesc")}</p>
      <textarea
        aria-label={t("agent.role")} value={role} rows={4} placeholder={t("agent.rolePlaceholder")} onChange={(event) => setRole(event.target.value)}
        className={cn(fieldClass, "selectable quiet-scroll mt-2 block max-h-50 min-h-20 w-full resize-none py-1.5 [field-sizing:content]")}
      />
    </>
  );
}

export function RoleOver({ over }: { over: number }) {
  const t = useT();
  return over > 0 && <p className="mt-1 text-meta text-status-error">{t("agent.roleOver", { count: over })}</p>;
}

/** 可以收起的选填内容。note 收起时也显示。 */
export function OptionalSection({ label, open, note, onToggle, children }: { label: string; open: boolean; note?: ReactNode; onToggle(open: boolean): void; children: ReactNode }) {
  const t = useT();
  return (
    <div className="border-t border-line-subtle py-1.5 text-ui">
      <button
        type="button" aria-expanded={open} onClick={() => onToggle(!open)}
        className="flex h-row w-full items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <span>{label}</span><span className="flex-1 text-meta text-fg-subtle">{t("agent.optional")}</span>
        <CaretRightIcon aria-hidden className={cn("size-icon text-fg-subtle transition-transform", open && "rotate-90")} />
      </button>
      {open && children}
      {note}
    </div>
  );
}
