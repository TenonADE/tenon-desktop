// 总管设置页：盖在它的对话上面，侧栏照常显示。Esc 或返回回到对话。
import type { AvatarUpdate, SetSuperAgentSettings } from "@tenonade/protocol";
import { ArrowLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AvatarPicker } from "@/components/avatar-picker";
import { AssistantPicker } from "@/components/composer/assistant-picker";
import { PermissionMenu } from "@/components/composer/permission-menu";
import { useTarget } from "@/components/composer/target";
import { RefreshAction } from "@/components/composer/usage-details";
import { useComputers } from "@/components/computers/use-computers";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { HostIcon, LocalMark } from "@/components/ui/place-icons";
import { toastError, toastManager } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useEscape } from "@/components/use-escape";
import { t as translate, useT } from "@/i18n";
import { imageUrl } from "@/lib/avatar-image";
import { cn } from "@/lib/cn";
import { manageProjects, superAgent } from "@/lib/plugins";
import { computerNote, managesRemote, projectGroups, projectNote, toggleRemote } from "@/lib/remote-projects";
import { modesOf } from "@/lib/session-config";
import { errorText, loadAgentApproval, openSuperAgentSettings, renameSession, setAvatar, setPage, setSuperAgentSettings } from "@/state/actions";
import { leaveRoleDraft, roleChanged, roleValue, setRoleDraft, useRoleDrafts } from "@/state/role-drafts";
import { useShell } from "@/state/shell";
import { isScratch, supportsAvatar, useApp, useSessionAvatar, useSlice, type HostState } from "@/state/store";
import { canRefreshContext, useUsageState } from "@/state/usage";
import { selectClass, SettingsGroup } from "./group";
import {
  DelegationTools, Injections, SessionHandoff, SessionPlugins, useInjections, usePluginBindings, useUnattended, type PluginBindings,
} from "./session-controls";

/** 角色说明最多这么多个 Unicode 码点。 */
const ROLE_LIMIT = 4000;

const fieldClass = "rounded-md border border-line bg-sunken px-2 text-ui outline-none placeholder:text-fg-subtle focus:border-focus disabled:opacity-45";

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3 py-1 text-ui">
      <div className="min-w-0 flex-1">
        {label}
        {hint && <p className="text-meta text-fg-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/** 回车或失焦保存，Esc 还原。空白不保存。 */
function Name({ id, disabled }: { id: string; disabled: boolean }) {
  const t = useT();
  const title = useSlice(id, (slice) => slice.session?.title) ?? "";
  const [edit, setEdit] = useState<string>();
  const latest = useRef<string>(undefined);
  const change = (value: string | undefined) => {
    latest.current = value;
    setEdit(value);
  };
  const save = async () => {
    const name = latest.current?.trim();
    latest.current = undefined;
    const saved = useApp.getState().sessions[id]?.session?.title;
    if (name && name !== saved) await renameSession(id, name);
    // 保存期间又改过的留着。没保存成功时显示原来的名称。
    if (latest.current === undefined) setEdit(undefined);
  };
  const leave = useRef(save);
  // 用快捷键离开时不会失焦，也要保存。
  useEffect(() => {
    const { current } = leave;
    return () => void current();
  }, []);
  return (
    <input
      aria-label={t("agent.name")} value={edit ?? title} placeholder={t("common.unnamedSession")} disabled={disabled}
      onChange={(event) => change(event.target.value)} onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape" && edit !== undefined) {
          event.preventDefault();
          change(undefined);
        }
      }}
      className={cn(fieldClass, "h-row w-72 min-w-0")}
    />
  );
}

/** 选了就保存。先显示新选的，没存成时回到已保存的。 */
function AvatarSetting({ id, locked }: { id: string; locked?: string }) {
  const t = useT();
  const saved = useSessionAvatar(id);
  const [pending, setPending] = useState<{ avatar: AvatarUpdate | null; image?: string }>();
  const save = async (avatar: AvatarUpdate | null) => {
    const next = { avatar, image: avatar?.type === "image" ? imageUrl(avatar.data) : undefined };
    setPending(next);
    try {
      await setAvatar(id, avatar);
    } catch (error) {
      toastError(t("avatar.saveFailed"), errorText(error));
    }
    // 保存期间又选了别的，等那一次的结果。
    setPending((now) => now === next ? undefined : now);
  };
  return <AvatarPicker id={id} {...pending ?? saved} size="36px" locked={locked} onPick={(avatar) => void save(avatar)} />;
}

/** 改过的内容先存在本机，点保存才发给后台服务。 */
function RoleInstructions({ id, supported, online }: { id: string; supported: boolean; online: boolean }) {
  const t = useT();
  const saved = useSlice(id, (slice) => slice.session?.superAgentSettings?.roleInstructions);
  const draft = useRoleDrafts((state) => state[id]);
  const refreshable = useApp((state) => canRefreshContext(state, id));
  const allowed = useUsageState((state) => state.context[id]?.canRefresh);
  const [state, setState] = useState<{ busy?: boolean; saved?: boolean; error?: string }>({});
  const text = draft ?? saved ?? "";
  const changed = roleChanged(draft, saved);
  const count = [...text].length;
  const over = count > ROLE_LIMIT;

  useEffect(() => () => {
    if (!leaveRoleDraft(id)) return;
    toastManager.add({
      title: translate("agent.roleLeft"), description: translate("agent.roleLeftHint"),
      actionProps: { children: translate("agent.roleBack"), onClick: () => openSuperAgentSettings(id) },
    });
  }, [id]);

  const save = async () => {
    setState({ busy: true });
    try {
      await setSuperAgentSettings(id, { roleInstructions: roleValue(text) });
      // 保存期间又改过的留着。
      if (useRoleDrafts.getState()[id] === text) setRoleDraft(id);
      setState({ saved: true });
    } catch (error) {
      setState({ error: errorText(error) });
    }
  };
  return (
    <section aria-label={t("agent.role")} className="mt-3">
      <h5 className="text-ui">{t("agent.role")}</h5>
      <p className="text-meta text-fg-muted">{t(supported ? "agent.roleDesc" : "agent.outdated")}</p>
      <textarea
        aria-label={t("agent.role")} aria-describedby="role-count" value={text} rows={6} disabled={!supported}
        placeholder={supported ? t("agent.rolePlaceholder") : undefined}
        onChange={(event) => {
          setRoleDraft(id, event.target.value);
          if (state.saved) setState({});
        }}
        className={cn(fieldClass, "selectable quiet-scroll mt-2 block max-h-80 min-h-28 w-full resize-y py-1.5 [field-sizing:content]")}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2 text-meta">
        <span id="role-count" className={cn("tabular-nums text-fg-muted", over && "text-status-error")}>
          {count} / {ROLE_LIMIT}{over && ` · ${t("agent.roleOver", { count: count - ROLE_LIMIT })}`}
        </span>
        <span role="status" className="min-w-0 flex-1 text-fg-muted">
          {changed ? t(online ? "agent.roleUnsaved" : "agent.roleOffline") : state.saved && t("agent.roleSaved")}
        </span>
        {changed && <Button variant="ghost" disabled={state.busy} onClick={() => { setRoleDraft(id); setState({}); }}>{t("agent.roleDiscard")}</Button>}
        <Button variant="primary" disabled={!supported || !online || !changed || over || state.busy} onClick={() => void save()}>{t("display.save")}</Button>
      </div>
      {state.error && (
        <div role="alert" className="mt-2 text-meta">
          <p className="text-status-error">{t("agent.roleFailed", { reason: state.error })}</p>
          <p className="mt-1 text-fg-muted">{t(saved ? "agent.roleActual" : "agent.roleActualEmpty")}</p>
          {saved && <pre className="selectable quiet-scroll mt-1 max-h-32 overflow-y-auto rounded-md bg-sunken p-2 font-sans whitespace-pre-wrap">{saved}</pre>}
        </div>
      )}
      {supported && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-sunken p-2.5 text-meta">
          <p className="min-w-60 flex-1 text-fg-muted">{t("agent.roleTiming")}</p>
          {refreshable && allowed !== false && <RefreshAction id={id} label={t("agent.refreshNow")} />}
        </div>
      )}
    </section>
  );
}

/** 本机和其他电脑上由这个总管负责的项目。 */
function ManagedProjects({ id, host, bindings: { bound, blocked, disabled, change } }: { id: string; host: HostState; bindings: PluginBindings }) {
  const t = useT();
  // 没有负责的本机项目时，后台服务记的是总管自己的目录。
  const own = useSlice(id, (slice) => slice.session?.projectId);
  const { pluginId, projectIds = [], remoteProjects: remote = [] } = superAgent(bound, host.plugins)!;
  const managed = projectIds.filter((item) => item !== own);
  const computers = useComputers(host.id, true, id);
  if (!host.features.topics) return <p className="text-meta text-fg-muted">{t("agent.outdated")}</p>;
  return (
    <>
      {blocked && <p className="text-meta text-fg-muted">{blocked}</p>}
      <div role="group" aria-label={host.name}>
        <p className="text-meta text-fg-muted"><LocalMark hostId={host.id} className="mr-1 inline-block align-[-1px]" />{host.name}</p>
        {host.projects.filter((project) => !isScratch(project)).map((project) => (
          <Toggle key={project.id} label={project.name} checked={managed.includes(project.id)}
            disabled={disabled}
            onChange={(on) => void change(manageProjects(bound, pluginId, on ? [...managed, project.id] : managed.filter((item) => item !== project.id), remote))}
          />
        ))}
      </div>
      {computers && projectGroups(computers, remote).map((computer) => {
        const { peerId, name } = computer;
        const note = computerNote(computer);
        return (
          <div key={peerId} role="group" aria-label={name} className="mt-2">
            <p className="text-meta text-fg-muted"><LocalMark peerId={peerId} className="mr-1 inline-block align-[-1px]" />{note ? `${name} · ${note}` : name}</p>
            {computer.projects.map((project) => {
              const checked = managesRemote(remote, peerId, project.id);
              return (
                <Toggle key={project.id} label={project.name} checked={checked} description={note ? undefined : projectNote(project)}
                  disabled={disabled || (!checked && !!project.unavailable)}
                  onChange={(on) => void change(manageProjects(bound, pluginId, managed, toggleRemote(remote, { peerId, projectId: project.id }, on)))}
                />
              );
            })}
          </div>
        );
      })}
    </>
  );
}

/** 子任务审批：跟随全局，或只为这个总管开启、关闭。 */
function Approval({ id, host, supported }: { id: string; host: HostState; supported: boolean }) {
  const t = useT();
  const own = useSlice(id, (slice) => slice.session?.superAgentSettings?.agentApproval);
  const [busy, setBusy] = useState(false);
  const { agentApproval: global } = host;
  const save = async (agentApproval: SetSuperAgentSettings["agentApproval"]) => {
    setBusy(true);
    try {
      await setSuperAgentSettings(id, { agentApproval });
    } catch (error) {
      toastError(t("agent.approvalFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Row label={t("agent.approval")}>
        <select
          aria-label={t("agent.approval")} className={cn(selectClass, "disabled:opacity-45")} disabled={!supported || busy} value={own === undefined ? "follow" : own ? "on" : "off"}
          onChange={({ target: { value } }) => void save(value === "follow" ? null : value === "on")}
        >
          <option value="follow">{global && !global.readOnly ? t(global.superAgent ? "agent.followOn" : "agent.followOff") : t("agent.follow")}</option>
          <option value="on">{t("agent.on")}</option>
          <option value="off">{t("agent.off")}</option>
        </select>
      </Row>
      {!supported && <p className="text-meta text-fg-muted">{t("agent.outdated")}</p>}
      <p className="text-meta text-fg-muted">{t("agent.approvalDesc")}</p>
      <p className="text-meta text-fg-muted">{t("agent.elevation")}</p>
    </div>
  );
}

/** 不设 @container，借用的输入框按钮在窄窗口里才不会收成图标。 */
export function SuperAgentPage({ id, host }: { id: string; host: HostState }) {
  const t = useT();
  const title = useSlice(id, (slice) => slice.session?.title) || t("common.unnamedSession");
  const online = host.connection.status === "open";
  const { agentApproval, superAgentSettings: supported, contextRefresh, sessionManagement } = host.features;
  const avatarLocked = !online ? t("avatar.offline") : supportsAvatar(host) ? undefined : t("avatar.outdated");
  const [injections, setInjections] = useInjections(id, online);
  const bindings = usePluginBindings(id, setInjections);
  const unattended = useUnattended(id);
  const { runtime } = useTarget();
  const inactive = !superAgent(bindings.bound, host.plugins.filter((plugin) => plugin.enabled));
  useEscape(() => setPage(undefined));
  useEffect(() => {
    if (online && agentApproval) void loadAgentApproval(host.id);
  }, [host.id, online, agentApproval]);

  return (
    <section aria-label={t("agent.title")} className="absolute inset-0 flex flex-col">
      <TopBar hostId={host.id}>
        <Button variant="ghost" size="sm" className="no-drag -ml-2" onClick={() => setPage(undefined)}><ArrowLeftIcon />{t("pages.back")}</Button>
        <h2 className="shrink-0 text-title font-semibold text-fg">{t("agent.title")}</h2>
        <span className="min-w-0 truncate text-ui text-fg-muted">{title}</span>
      </TopBar>
      <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[720px] px-6 pt-1 pb-6">
          {inactive && <p role="note" className="mb-4 rounded-md bg-status-waiting-surface p-2 text-meta text-status-waiting">{t("agent.inactive")}</p>}
          <SettingsGroup title={t("agent.basics")}>
            <Row label={t("agent.name")} hint={avatarLocked}>
              <AvatarSetting id={id} locked={avatarLocked} />
              <Name id={id} disabled={!online || !sessionManagement} />
            </Row>
            <Row label={t("agent.computer")}>
              <span className="flex min-w-0 items-center gap-1.5 text-fg-muted"><HostIcon hostId={host.id} /><span className="truncate">{host.name}</span><LocalMark hostId={host.id} /></span>
            </Row>
            <fieldset disabled={!online}>
              <Row label={t("agent.model")} hint={t("mode.next")}><AssistantPicker /></Row>
              <div className="mt-2"><SessionHandoff sessionId={id} /></div>
            </fieldset>
            <RoleInstructions id={id} supported={supported} online={online} />
          </SettingsGroup>
          <SettingsGroup title={t("composer.managed")} description={t("agent.projectsDesc")}>
            <fieldset disabled={!online}><ManagedProjects id={id} host={host} bindings={bindings} /></fieldset>
          </SettingsGroup>
          <SettingsGroup title={t("agent.permissions")}>
            <fieldset disabled={!online} className="flex flex-col gap-2">
              <Row label={t("mode.title")} hint={t("mode.next")}>
                {runtime && modesOf(runtime).length ? <PermissionMenu /> : <span className="text-fg-muted">{t("mode.native")}</span>}
              </Row>
              <Approval id={id} host={host} supported={supported} />
              {unattended.toggle}
              <DelegationTools sessionId={id} injections={injections} blocked={bindings.blocked} onChanged={setInjections} />
            </fieldset>
          </SettingsGroup>
          <SettingsGroup title={t("agent.plugins")}>
            <fieldset disabled={!online}><SessionPlugins sessionId={id} bindings={bindings} /></fieldset>
            <div className="mt-3"><Injections value={injections} /></div>
          </SettingsGroup>
          {contextRefresh && (
            <SettingsGroup
              title={t("tidy.title")} description={t("agent.tidyDesc", { name: host.name })}
              action={<Button size="sm" onClick={() => { useShell.setState({ tidyHost: host.id }); setPage("settings"); }}>{t("agent.tidyOpen")}<CaretRightIcon /></Button>}
            >{null}</SettingsGroup>
          )}
        </div>
      </div>
      {unattended.intro}
    </section>
  );
}
