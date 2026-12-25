import type { DisplayIcon, ManagedRemoteProject } from "@tenonade/protocol";
import { CaretDownIcon, FolderPlusIcon, PuzzlePieceIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { startAddProject } from "@/components/computers/directory-dialog";
import { useComputers } from "@/components/computers/use-computers";
import { Menu, MenuCheckboxItem, MenuItem, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, localNote, ProjectIcon } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { toastError, toastManager } from "@/components/ui/toast";
import { t as translate, localized, useT } from "@/i18n";
import { coordinatorPlugin, isBindable, isCoordinator, manageProjects, pluginStatusLabel, superAgent, superAgentMemory, toggleBinding } from "@/lib/plugins";
import { peerName } from "@/lib/remote";
import { computerNote, managesRemote, projectGroups, projectNote, toggleRemote } from "@/lib/remote-projects";
import { errorText, inputKey, newDraft, setDraft, startPlugin } from "@/state/actions";
import { setInput } from "@/state/outbox";
import { useShownHosts } from "@/state/shell";
import { currentPeer } from "@/state/session-reducer";
import { composerHost, peerHostId, managedNames, sessionProject, canAddProject, canTogglePlugin, isScratch, useApp, type HostState } from "@/state/store";
import { useDraftCreating } from "./creating";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { SearchList } from "./search-list";
import { ToolButton } from "./tool-button";

/** 换一台电脑做新任务：项目和助手跟着换，已经写好的话带过去，引用的任务和附件只在原来的电脑上有效，不带。附件留在原来的草稿里。 */
export function moveDraft(hostId: string) {
  const before = useApp.getState();
  const from = before.draft.hostId;
  const key = inputKey(before);
  const input = before.hosts[from]!.inputs[key];
  const { plugins, features } = before.hosts[hostId]!;
  newDraft({ hostId, coordinator: !!superAgent(before.draft.plugins, before.hosts[from]!.plugins) && features.topics && !!coordinatorPlugin(plugins)?.enabled });
  const after = useApp.getState();
  const nextKey = inputKey(after);
  const next = after.hosts[hostId]!.inputs[nextKey];
  if (!input || next?.text) return;
  const { text, attachments } = input;
  setInput(key, { text: "", mentions: [], ...(attachments && { attachments }) }, from);
  setInput(nextKey, { ...next, text, mentions: [] }, hostId);
  if (attachments?.length) {
    toastManager.add({ title: translate("attach.stayed"), description: translate("attach.stayedHint", { name: before.hosts[from]!.name }) });
  }
}

/** 新任务在哪台电脑上做，可以换成别的在线电脑。正在创建时不能换，免得把发送中的话搬走。 */
function ComputerPicker() {
  const t = useT();
  const current = useApp((state) => state.draft.hostId);
  const hosts = useApp((state) => state.hosts);
  const shown = useShownHosts();
  const agent = useApp((state) => !!superAgent(state.draft.plugins, state.hosts[current]!.plugins));
  const name = hosts[current]!.name;
  const [creating] = useDraftCreating();
  /** 总管草稿要那台电脑也有总管插件，没启用的在选项上标明，选中即启用。 */
  const agentOn = (host: HostState) => {
    const plugin = coordinatorPlugin(host.plugins);
    if (!agent) return { usable: true };
    if (!host.features.topics) return { usable: false };
    if (plugin?.enabled) return { usable: true };
    return plugin && canTogglePlugin(host, plugin) ? { usable: true, enable: plugin.manifest.id } : { usable: false };
  };
  async function choose(id: string) {
    const { enable } = agentOn(hosts[id]!);
    if (enable) {
      const { draft } = useApp.getState();
      try {
        await startPlugin(id, enable);
      } catch (error) {
        return toastError(translate("plugin.enableFailed"), errorText(error));
      }
      // 等待期间用户可能已经离开或换了别的电脑。
      const now = useApp.getState();
      if (now.selectedId || now.page || now.draft !== draft) return;
    }
    moveDraft(id);
  }
  return (
    <Menu>
      <MenuTrigger disabled={creating} render={<ToolButton strip />} aria-label={t("input.computer", { name })} aria-description={localNote(current)} title={t("input.computer", { name })}>
        <HostIcon hostId={current} />
        <span className="max-w-32 truncate @max-[480px]:hidden">{name}</span>
        <LocalMark hostId={current} />
        <CaretDownIcon className="size-icon-sm!" />
      </MenuTrigger>
      <MenuPopup>
        <MenuRadioGroup value={current} onValueChange={(id: string) => { if (id !== current) void choose(id); }}>
          {shown.map((id) => {
            const host = hosts[id]!;
            const online = host.connection.status === "open";
            const { usable, enable } = agentOn(host);
            return (
              <MenuRadioItem key={host.id} value={host.id} disabled={!online || !usable} closeOnClick className="data-disabled:opacity-45">
                <HostIcon hostId={host.id} className="text-fg-muted" />
                <span className="max-w-56 min-w-0 truncate">{host.name}</span>
                <LocalMark hostId={host.id} />
                {!online && <span className="ml-auto text-meta text-fg-subtle">{t("peer.state.offline")}</span>}
                {online && enable && <span className="ml-auto text-meta text-fg-subtle">{t("app.enableAgent")}</span>}
                {online && !usable && <span className="ml-auto text-meta text-fg-subtle">{t(host.features.topics ? "composer.noAgent" : "remoteProject.unsupported")}</span>}
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** 在哪台电脑上做。已有任务只显示，镜像任务显示实际运行的那台。 */
export function Computer() {
  const t = useT();
  const several = useShownHosts().length > 1;
  const pickable = useApp((state) => !state.selectedId && !state.draft.topic) && several;
  const name = useApp((state) => {
    const slice = state.selectedId ? state.sessions[state.selectedId] : undefined;
    const peer = slice && currentPeer(slice);
    return peer ? peerName(peer, composerHost(state).peers, composerHost(state).remoteRuntimes) : composerHost(state).name;
  });
  const hostId = useApp((state) => {
    const slice = state.selectedId ? state.sessions[state.selectedId] : undefined;
    const peer = slice && currentPeer(slice);
    return peer ? peerHostId(state, peer) : composerHost(state).id;
  });
  if (pickable) return <ComputerPicker />;
  return (
    <span className="flex items-center">
      <Tooltip content={t("input.computer", { name })}>
        <span aria-label={t("input.computer", { name })} role="img" className="flex h-button-sm max-w-40 items-center gap-1.5 px-1.5 text-fg-muted">
          <HostIcon hostId={hostId} />
          <span className="truncate @max-[480px]:hidden">{name}</span>
        </span>
      </Tooltip>
      <LocalMark hostId={hostId} className="mr-1.5" />
    </span>
  );
}

/** 负责的项目写成一项，多个时带上数量。 */
const managedLabel = (names: string[]) => names.length > 1 ? translate("composer.projectCount", { name: names[0]!, count: names.length }) : names[0];

/** 已有任务的项目，只显示。总管和话题显示总管负责的项目。 */
export function TaskProject() {
  const t = useT();
  const project = useApp((state) => state.selectedId ? sessionProject(state, state.selectedId) : undefined);
  const managed = useApp(useShallow((state) => managedNames(state)));
  if (managed) {
    if (!managed.length) return null;
    return (
      <span aria-label={t("composer.managed")} role="group" title={managed.join(t("common.listSep"))} className="flex h-button-sm min-w-0 items-center gap-1.5 px-1.5 text-fg-muted">
        <ProjectIcon />
        <span className="truncate">{managedLabel(managed)}</span>
      </span>
    );
  }
  if (!project) return null;
  const scratch = isScratch(project);
  return (
    <span title={project.path} className="flex h-button-sm min-w-0 items-center gap-1.5 px-1.5 text-fg-muted">
      <ProjectIcon icon={project.icon} />
      <span className="truncate">{scratch ? t("input.noProject") : project.name}</span>
    </span>
  );
}

function ProjectButton({ label, icon }: { label: string; icon?: DisplayIcon }) {
  return (
    <>
      <ProjectIcon icon={icon} />
      <span className="max-w-48 truncate">{label}</span>
      <CaretDownIcon className="size-icon-sm!" />
    </>
  );
}

/** 新任务的项目。总管可以同时负责多个。 */
export function ProjectPicker() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [creating] = useDraftCreating();
  const draft = useApp((state) => state.draft);
  const projects = useApp((state) => composerHost(state).projects).filter((project) => !isScratch(project));
  const collaboration = useApp((state) => composerHost(state).features.sessionCollaboration);
  const plugins = useApp((state) => composerHost(state).plugins);
  const canAdd = useApp((state) => canAddProject(state, state.draft.hostId));
  const agent = collaboration ? superAgent(draft.plugins, plugins) : undefined;
  const primary = projects.find((project) => project.id === draft.projectId);
  const computers = useComputers(draft.hostId, open && !!agent);
  const label = primary?.name ?? t("composer.selectProject");
  if (!agent) return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={creating} render={<ToolButton strip />}><ProjectButton label={label} icon={primary?.icon} /></PopoverTrigger>
      <PopoverPopup aria-label={t("composer.project")} className="flex max-h-[min(18rem,var(--available-height))] w-70 flex-col overflow-hidden">
        <SearchList
          label={t("composer.project")} placeholder={t("input.searchProject")} empty={t("input.noProjectMatches")} value={draft.projectId}
          items={projects.map(({ id, name, path }) => ({ id, name, detail: path }))}
          onPick={(projectId) => {
            setDraft({ projectId });
            setOpen(false);
          }}
        />
        {canAdd && (
          <button
            type="button" className="flex h-9 shrink-0 items-center gap-2 border-t border-line px-3 text-left outline-none hover:bg-hover focus-visible:bg-hover"
            onClick={() => {
              setOpen(false);
              startAddProject(draft.hostId);
            }}
          >
            <FolderPlusIcon className="size-icon text-fg-subtle" />{t("project.add")}
          </button>
        )}
      </PopoverPopup>
    </Popover>
  );
  const ids: string[] = agent.projectIds ?? [];
  const remote: ManagedRemoteProject[] = agent.remoteProjects ?? [];
  const names = [...projects.filter(({ id }) => ids.includes(id)).map(({ name }) => name), ...remote.map(({ name, projectId }) => name ?? projectId)];
  const manage = (local: string[], others: ManagedRemoteProject[]) => setDraft({ plugins: manageProjects(draft.plugins!, agent.pluginId, local, others) });
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger disabled={creating} render={<ToolButton strip />} title={names.join(t("common.listSep")) || undefined}>
        <ProjectButton label={managedLabel(names) ?? t("composer.managed")} />
      </MenuTrigger>
      <MenuPopup>
        <MenuLabel>{t("composer.managed")}</MenuLabel>
        {projects.map((project) => (
          <MenuCheckboxItem key={project.id} title={project.path} checked={ids.includes(project.id)} closeOnClick={false}
            onCheckedChange={(checked) => manage(checked ? [...ids, project.id] : ids.filter((id) => id !== project.id), remote)}>
            {project.name}
          </MenuCheckboxItem>
        ))}
        {computers && projectGroups(computers, remote).map((computer) => {
          const { peerId, name } = computer;
          const note = computerNote(computer);
          return (
            <div key={peerId} role="group" aria-label={name}>
              <MenuLabel><LocalMark peerId={peerId} className="mr-1 inline-block align-[-1px]" />{note ? `${name} · ${note}` : name}</MenuLabel>
              {computer.projects.map((project) => {
                const checked = managesRemote(remote, peerId, project.id);
                return (
                  <MenuCheckboxItem key={project.id} title={project.id} checked={checked} closeOnClick={false} disabled={!checked && !!project.unavailable}
                    onCheckedChange={(on) => manage(ids, toggleRemote(remote, { peerId, projectId: project.id, name: project.name, computer: name }, on))}>
                    {project.name}
                    {!note && project.unavailable && <span className="text-meta text-fg-subtle">{projectNote(project)}</span>}
                  </MenuCheckboxItem>
                );
              })}
            </div>
          );
        })}
        {canAdd && <MenuItem onClick={() => startAddProject(draft.hostId)}><FolderPlusIcon className="size-icon text-fg-subtle" />{t("project.add")}</MenuItem>}
      </MenuPopup>
    </Menu>
  );
}

/** 新任务可选绑定的插件，默认不绑定。 */
export function PluginPicker() {
  const t = useT();
  const supported = useApp((state) => composerHost(state).features.plugins);
  const installed = useApp((state) => composerHost(state).plugins);
  // 总管只能从“新建总管”建，普通任务不能变成总管。
  const plugins = installed.filter((plugin) => isBindable(plugin) && !isCoordinator(plugin));
  const bound = useApp((state) => state.draft.plugins) ?? [];
  const memory = superAgent(bound, installed) && superAgentMemory(installed)?.manifest.id;
  const on = new Set([...bound.map((item) => item.pluginId), ...(memory ? [memory] : [])].filter((id) => plugins.some(({ manifest }) => manifest.id === id)));
  if (!supported || plugins.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger render={<ToolButton strip />}>
        <PuzzlePieceIcon />
        <span>{on.size ? t("composer.pluginsBound", { count: on.size }) : t("composer.plugins")}</span>
        <CaretDownIcon className="size-icon-sm!" />
      </MenuTrigger>
      <MenuPopup>
        <MenuLabel>{t("composer.bindPlugins")}</MenuLabel>
        {plugins.map(({ manifest, enabled }) => (
          <MenuCheckboxItem
            key={manifest.id}
            disabled={manifest.id === memory}
            checked={on.has(manifest.id)}
            onCheckedChange={(checked) => setDraft({ plugins: toggleBinding(bound, manifest.id, checked) })}
          >
            {localized(manifest.name)}
            {manifest.id === memory ? <span className="text-meta text-fg-subtle">{t("composer.agentMemory")}</span>
              : !enabled && <span className="text-meta text-fg-subtle">{pluginStatusLabel("disabled")}</span>}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
