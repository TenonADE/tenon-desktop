// Domo 设置页：盖在它的对话上面，侧栏照常显示。Esc 或返回回到对话。
import type { AvatarUpdate, ManagedRemoteProject } from "@tenonade/protocol";
import { ArrowLeftIcon, CaretRightIcon, PlusIcon, XIcon } from "@/components/ui/icons.gen";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AvatarPicker } from "@/components/avatar-picker";
import { AssistantPicker } from "@/components/composer/assistant-picker";
import { Injected } from "@/components/composer/injected";
import { ManagedProjectMenu } from "@/components/composer/place";
import { RefreshAction } from "@/components/composer/usage-details";
import { RemotePill } from "@/components/remote-pill";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, PeerProjectIcon, ProjectIcon } from "@/components/ui/place-icons";
import { toastError, toastManager } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useEscape } from "@/components/use-escape";
import { t as translate, useT } from "@/i18n";
import { imageUrl } from "@/lib/avatar-image";
import { cn } from "@/lib/cn";
import { bindableIds, bindingBlocked, manageProjects, pluginPurpose, pluginStatusLabel, superAgent, toggleBinding } from "@/lib/plugins";
import { toggleRemote } from "@/lib/remote-projects";
import { errorText, openSuperAgentSettings, renameSession, setAvatar, setPage, setSessionPlugins, setSuperAgentSettings } from "@/state/actions";
import { leaveRoleDraft, ROLE_LIMIT, roleChanged, roleValue, setRoleDraft, useRoleDrafts } from "@/state/role-drafts";
import { useShell } from "@/state/shell";
import { pluginName, sessionPlace, supportsAvatar, useApp, useSessionAvatar, useSlice, type HostState } from "@/state/store";
import { canRefreshContext, useUsageState } from "@/state/usage";
import { DeleteDomoSection } from "./delete-domo-dialog";
import { SettingsGroup, SettingsRow } from "./group";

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
      className="selectable -ml-2 h-9 w-full min-w-0 truncate rounded-md bg-transparent px-2 text-page text-fg outline-none placeholder:text-fg-subtle enabled:hover:bg-hover focus:bg-field focus:inset-ring-2 focus:inset-ring-focus"
    />
  );
}

/** 保存时先显示新选的，没存成时回到原来的。 */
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
  return <AvatarPicker id={id} {...pending ?? saved} size="64px" locked={locked} onPick={(avatar) => void save(avatar)} />;
}

/** 改过的内容先存在本机，点保存才发给后台服务。平时只有输入框，改了才出现按钮。 */
function RoleInstructions({ id, supported, online }: { id: string; supported: boolean; online: boolean }) {
  const t = useT();
  const saved = useSlice(id, (slice) => slice.session?.superAgentSettings?.roleInstructions);
  const draft = useRoleDrafts((state) => state[id]);
  const refreshable = useApp((state) => canRefreshContext(state, id));
  const allowed = useUsageState((state) => state.context[id]?.canRefresh);
  /** 存好了什么：第一次填写，还是改了 Domo 已经收到的。 */
  const [state, setState] = useState<{ busy?: boolean; saved?: "first" | "changed"; error?: string }>({});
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
    const before = saved;
    setState({ busy: true });
    try {
      await setSuperAgentSettings(id, { roleInstructions: roleValue(text) });
      // 保存期间又改过的留着。
      if (useRoleDrafts.getState()[id] === text) setRoleDraft(id);
      setState({ saved: before ? "changed" : "first" });
    } catch (error) {
      setState({ error: errorText(error) });
    }
  };
  return (
    <SettingsGroup title={t("agent.role")} bodyClassName="p-3">
      <textarea
        aria-label={t("agent.role")} value={text} rows={3} disabled={!supported}
        placeholder={t(supported ? "agent.rolePlaceholder" : "agent.outdated")}
        onChange={(event) => {
          setRoleDraft(id, event.target.value);
          if (state.saved) setState({});
        }}
        className="selectable quiet-scroll block max-h-80 min-h-18 w-full resize-none bg-transparent px-1 text-ui text-fg outline-none [field-sizing:content] placeholder:text-fg-subtle"
      />
      {changed && (
        <div className="mt-2 flex flex-wrap items-center gap-2 px-1 text-meta">
          <span role="status" className="min-w-0 flex-1 text-fg-muted">{t(online ? "agent.roleUnsaved" : "agent.roleOffline")}</span>
          {count > ROLE_LIMIT * 0.9 && (
            <span className={cn("tabular-nums text-fg-muted", over && "text-status-error")}>
              {count} / {ROLE_LIMIT}{over && ` · ${t("agent.roleOver", { count: count - ROLE_LIMIT })}`}
            </span>
          )}
          <Button variant="ghost" size="sm" disabled={state.busy} onClick={() => { setRoleDraft(id); setState({}); }}>{t("agent.roleDiscard")}</Button>
          <Button variant="primary" size="sm" disabled={!online || over || state.busy} onClick={() => void save()}>{t("display.save")}</Button>
        </div>
      )}
      {!changed && state.saved && (
        <div className="mt-2 flex flex-wrap items-center gap-2 px-1 text-meta">
          <span role="status" className="min-w-0 flex-1 text-fg-muted">{t(state.saved === "first" ? "agent.roleSaved" : "agent.roleSavedLater")}</span>
          {state.saved === "changed" && refreshable && allowed !== false && <RefreshAction id={id} label={t("agent.refreshNow")} />}
        </div>
      )}
      {state.error && (
        <div role="alert" className="mt-2 px-1 text-meta">
          <p className="text-status-error">{t("agent.roleFailed", { reason: state.error })}</p>
          <p className="mt-1 text-fg-muted">{t(saved ? "agent.roleActual" : "agent.roleActualEmpty")}</p>
          {saved && <pre className="selectable quiet-scroll mt-1 max-h-32 overflow-y-auto rounded-md bg-sunken p-2 font-sans whitespace-pre-wrap">{saved}</pre>}
        </div>
      )}
    </SettingsGroup>
  );
}

/** 绑定的插件和修改入口，只在轮次之间可改。每次都整份替换，项目和插件两处共用一个，免得互相覆盖。 */
function useBindings(id: string) {
  const t = useT();
  const bound = useSlice(id, (slice) => slice.session?.plugins) ?? [];
  const blocked = useApp((state) => bindingBlocked(state.sessions[id]));
  const [busy, setBusy] = useState(false);
  const change = async (next: typeof bound) => {
    setBusy(true);
    try {
      await setSessionPlugins(id, next);
    } catch (error) {
      toastError(t("agent.bindFailed"), errorText(error, sessionPlace(useApp.getState(), id)));
    } finally {
      setBusy(false);
    }
  };
  return { bound, blocked, disabled: busy || !!blocked, change };
}

type Bindings = ReturnType<typeof useBindings>;

/** 本机和其他电脑上由这个 Domo 负责的项目，点叉去掉，从菜单里加。 */
function ManagedProjects({ id, host, online, bindings: { bound, blocked, disabled, change } }: { id: string; host: HostState; online: boolean; bindings: Bindings }) {
  const t = useT();
  // 没有负责的本机项目时，后台服务记的是 Domo 自己的目录。
  const own = useSlice(id, (slice) => slice.session?.projectId);
  const { pluginId, projectIds = [], remoteProjects: remote = [] } = superAgent(bound, host.plugins)!;
  const managed = projectIds.filter((item) => item !== own);
  if (!host.features.topics) return <SettingsGroup title={t("composer.managed")}><p className="py-2 text-meta text-fg-muted">{t("agent.outdated")}</p></SettingsGroup>;
  const save = (ids: string[], others: ManagedRemoteProject[]) => void change(manageProjects(bound, pluginId, ids, others));
  const locked = disabled || !online;
  const chip = (key: string, name: string, icon: ReactNode, computer: string | undefined, onRemove: () => void) => (
    <li key={key} className="flex h-8 max-w-full items-center gap-1.5 rounded-full bg-field pr-1 pl-2.5 text-ui">
      {icon}
      <span className="min-w-0 truncate">{name}</span>
      {computer && <span className="max-w-32 truncate text-meta text-fg-subtle">{computer}</span>}
      <button
        type="button" aria-label={t("agent.projectRemove", { name })} title={t("agent.projectRemove", { name })} disabled={locked} onClick={onRemove}
        className="grid size-6 shrink-0 place-items-center rounded-full text-fg-subtle outline-none enabled:hover:bg-hover enabled:hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-45"
      >
        <XIcon className="size-icon-sm" />
      </button>
    </li>
  );
  return (
    <SettingsGroup title={t("composer.managed")} bodyClassName="p-3" note={online ? blocked : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <ul aria-label={t("composer.managed")} className="contents">
          {host.projects.filter((project) => managed.includes(project.id)).map((project) =>
            chip(project.id, project.name, <ProjectIcon project={project} className="size-icon" />, undefined,
              () => save(managed.filter((item) => item !== project.id), remote)))}
          {remote.map((item) => chip(`${item.peerId}/${item.projectId}`, item.name ?? item.projectId, <PeerProjectIcon {...item} />, item.computer,
            () => save(managed, toggleRemote(remote, item, false))))}
        </ul>
        <ManagedProjectMenu hostId={host.id} sessionId={id} projectIds={managed} remoteProjects={remote} disabled={locked} onChange={save}>
          <MenuTrigger render={<Button variant="ghost" size="sm" disabled={!online} />}><PlusIcon />{t("project.add")}</MenuTrigger>
        </ManagedProjectMenu>
      </div>
    </SettingsGroup>
  );
}

/** 平时用不到的：记忆等插件、自动整理对话，和附加内容明细。 */
function More({ id, host, online, bindings: { bound, blocked, disabled, change } }: { id: string; host: HostState; online: boolean; bindings: Bindings }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { plugins } = host;
  const infos = new Map(plugins.map((plugin) => [plugin.manifest.id, plugin]));
  const ids = bindableIds(plugins, bound).filter((item) => !infos.get(item)?.manifest.contributes.coordinator);
  const openTidy = () => {
    useShell.setState({ settings: "delegation", settingsHost: host.id, settingsDetail: undefined, tidyHost: host.id });
    setPage("settings");
  };
  return (
    <section aria-label={t("agent.more")}>
      <button
        type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="mb-2 flex h-7 items-center gap-1 rounded-sm px-1 text-meta font-medium text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
      >
        <CaretRightIcon aria-hidden className={cn("size-icon-sm transition-transform", open && "rotate-90")} />{t("agent.more")}
      </button>
      {open && (
        <SettingsGroup note={online ? blocked : undefined}>
          {ids.map((item) => {
            const info = infos.get(item);
            return (
              <Toggle
                key={item} label={pluginName(plugins, item)}
                description={!info ? t("agent.pluginMissing") : info.enabled ? pluginPurpose(info.manifest) : t("agent.pluginInactive", { status: pluginStatusLabel(info.status) })}
                checked={bound.some(({ pluginId }) => pluginId === item)} disabled={disabled || !online}
                onChange={(on) => void change(toggleBinding(bound, item, on))}
              />
            );
          })}
          {host.features.contextRefresh && (
            <SettingsRow label={t("agent.tidy")} hint={t("agent.tidyDesc")}>
              <Button size="sm" onClick={openTidy}>{t("agent.tidyOpen")}<CaretRightIcon /></Button>
            </SettingsRow>
          )}
          {online && <Injected id={id} className="border-line-subtle py-2.5 not-first:border-t" />}
        </SettingsGroup>
      )}
    </section>
  );
}

/** 不设 @container，借用的输入框按钮在窄窗口里才不会收成图标。 */
export function SuperAgentPage({ id, host }: { id: string; host: HostState }) {
  const t = useT();
  const online = host.connection.status === "open";
  const { superAgentSettings: supported, sessionManagement } = host.features;
  const avatarLocked = !online ? t("avatar.offline") : supportsAvatar(host) ? undefined : t("avatar.outdated");
  const bindings = useBindings(id);
  useEscape(() => setPage(undefined));

  return (
    <section aria-label={t("agent.title")} className="absolute inset-0 flex flex-col">
      <TopBar hostId={host.id}>
        <Button variant="ghost" size="sm" className="no-drag -ml-2" onClick={() => setPage(undefined)}><ArrowLeftIcon />{t("pages.back")}</Button>
        <h2 className="sr-only">{t("agent.title")}</h2>
      </TopBar>
      <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[640px] px-6 pt-2 pb-8">
          <div className="mb-7 flex items-center gap-4">
            <AvatarSetting id={id} locked={avatarLocked} />
            <div className="min-w-0 flex-1">
              <Name id={id} disabled={!online || !sessionManagement} />
              <div className="flex min-w-0 items-center gap-1 text-ui text-fg-muted">
                <span title={t("agent.computer")} className="flex min-w-0 items-center gap-1.5"><HostIcon hostId={host.id} /><span className="truncate">{host.name}</span><LocalMark hostId={host.id} /></span>
                <fieldset disabled={!online} className="flex min-w-0"><AssistantPicker /></fieldset>
                <RemotePill sessionId={id} />
              </div>
            </div>
          </div>
          {avatarLocked && <p role="note" className="-mt-4 mb-6 px-1 text-meta text-fg-muted">{avatarLocked}</p>}
          <ManagedProjects id={id} host={host} online={online} bindings={bindings} />
          <RoleInstructions id={id} supported={supported} online={online} />
          <More id={id} host={host} online={online} bindings={bindings} />
          <DeleteDomoSection id={id} host={host} online={online} />
        </div>
      </div>
    </section>
  );
}
