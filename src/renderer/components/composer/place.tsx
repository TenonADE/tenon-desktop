import type { ManagedRemoteProject, Project } from "@tenonade/protocol";
import { CaretDownIcon, ChatCircleIcon, FolderPlusIcon, PuzzlePieceIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { startAddProject } from "@/components/computers/directory-dialog";
import { useComputers } from "@/components/computers/use-computers";
import { Menu, MenuCheckboxItem, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, localNote, ProjectIcon } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { toastManager } from "@/components/ui/toast";
import { t as translate, localized, useT } from "@/i18n";
import { isBindable, isCoordinator, pluginStatusLabel, toggleBinding } from "@/lib/plugins";
import { peerName } from "@/lib/remote";
import { computerNote, managesRemote, projectGroups, projectNote, toggleRemote } from "@/lib/remote-projects";
import { inputKey, newDraft, setDraft } from "@/state/actions";
import { DRAFT, setInput } from "@/state/outbox";
import { useShownHosts } from "@/state/shell";
import { currentPeer } from "@/state/session-reducer";
import { composerHost, peerHostId, managedNames, sessionProject, canAddProject, isScratch, useApp } from "@/state/store";
import { useDraftCreating } from "./creating";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { SearchList } from "./search-list";
import { stripClass, ToolButton } from "./tool-button";

/** 上次换走时把话带走、只留下附件的电脑。换回去时话还和这些附件放在一起。 */
let parted: string | undefined;

/** 换一台电脑做新任务：项目和助手跟着换，已经写好的话和“无项目”带过去，引用的任务和附件只在原来的电脑上有效，不带。附件留在原来的草稿里。
 *  那台电脑上已经写着别的话或放了附件时，用它自己的草稿。 */
export function moveDraft(hostId: string) {
  const state = useApp.getState();
  const { draft, hosts } = state;
  const from = hosts[draft.hostId]!;
  const key = inputKey(state);
  const input = from.inputs[key];
  const next = hosts[hostId]!.inputs[DRAFT];
  if (next?.text || (next?.attachments?.length && parted !== hostId)) return newDraft({ hostId });
  const { text = "", attachments } = input ?? {};
  if (text) parted = attachments?.length ? from.id : undefined;
  if (input) setInput(key, { text: "", mentions: [], ...(attachments && { attachments }) }, from.id);
  newDraft({ hostId, ...(draft.projectId === null && { projectId: null }) });
  if (text) setInput(DRAFT, { ...next, text, mentions: [] }, hostId);
  if (attachments?.length) {
    toastManager.add({ title: translate("attach.stayed"), description: translate("attach.stayedHint", { name: from.name }) });
  }
}

/** 新任务在哪台电脑上做，可以换成别的在线电脑。正在创建时不能换，免得把发送中的话搬走。 */
function ComputerPicker() {
  const t = useT();
  const current = useApp((state) => state.draft.hostId);
  const hosts = useApp((state) => state.hosts);
  const shown = useShownHosts();
  const name = hosts[current]!.name;
  const [creating] = useDraftCreating();
  return (
    <Menu>
      <MenuTrigger disabled={creating} render={<ToolButton strip />} aria-label={t("input.computer", { name })} aria-description={localNote(current)} title={t("input.computer", { name })}>
        <HostIcon hostId={current} />
        <span className="max-w-32 truncate @max-[480px]:hidden">{name}</span>
        <LocalMark hostId={current} />
        <CaretDownIcon className="size-icon-sm!" />
      </MenuTrigger>
      <MenuPopup>
        <MenuRadioGroup value={current} onValueChange={(id: string) => { if (id !== current) moveDraft(id); }}>
          {shown.map((id) => {
            const host = hosts[id]!;
            const online = host.connection.status === "open";
            return (
              <MenuRadioItem key={host.id} value={host.id} disabled={!online} closeOnClick className="data-disabled:opacity-45">
                <HostIcon hostId={host.id} className="text-fg-muted" />
                <span className="max-w-56 min-w-0 truncate">{host.name}</span>
                <LocalMark hostId={host.id} />
                {!online && <span className="ml-auto text-meta text-fg-subtle">{t("peer.state.offline")}</span>}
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
    <span className={stripClass}>
      <Tooltip content={t("input.computer", { name })}>
        <span aria-label={t("input.computer", { name })} role="img" className="flex max-w-40 items-center gap-1.5">
          <HostIcon hostId={hostId} />
          <span className="truncate @max-[480px]:hidden">{name}</span>
        </span>
      </Tooltip>
      <LocalMark hostId={hostId} />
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
      <span aria-label={t("composer.managed")} role="group" title={managed.join(t("common.listSep"))} className={stripClass}>
        <ProjectIcon />
        <span className="truncate">{managedLabel(managed)}</span>
      </span>
    );
  }
  if (!project) return null;
  const scratch = isScratch(project);
  return (
    <span title={project.path} className={stripClass}>
      <ProjectIcon project={project} />
      <span className="truncate">{scratch ? t("sessions.noProject") : project.name}</span>
    </span>
  );
}

function ProjectButton({ label, project, none }: { label: string; project?: Project; none?: boolean }) {
  return (
    <>
      {none ? <ChatCircleIcon /> : <ProjectIcon project={project} />}
      <span className="max-w-48 truncate">{label}</span>
      <CaretDownIcon className="size-icon-sm!" />
    </>
  );
}

/** 新任务的项目。 */
export function ProjectPicker() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [creating] = useDraftCreating();
  const draft = useApp((state) => state.draft);
  const projects = useApp((state) => composerHost(state).projects).filter((project) => !isScratch(project));
  const canAdd = useApp((state) => canAddProject(state, state.draft.hostId));
  const primary = projects.find((project) => project.id === draft.projectId);
  // 镜像要有项目才能跑，这时等用户选。
  const none = draft.projectId === null && !draft.remote?.workspaceProvider;
  const label = primary?.name ?? t(none ? "sessions.noProject" : "composer.selectProject");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={creating} render={<ToolButton strip />}><ProjectButton label={label} project={primary} none={none} /></PopoverTrigger>
      <PopoverPopup aria-label={t("composer.project")} className="flex max-h-[min(18rem,var(--available-height))] w-70 flex-col overflow-hidden">
        <SearchList
          label={t("composer.project")} placeholder={t("input.searchProject")} empty={t("input.noProjectMatches")} value={draft.projectId ?? (none ? "" : undefined)}
          items={[{ id: "", name: t("sessions.noProject"), detail: t("composer.noProjectHint") }, ...projects.map(({ id, name, path }) => ({ id, name, detail: path }))]}
          onPick={(projectId) => {
            setDraft({ projectId: projectId || null });
            setOpen(false);
          }}
        />
        {canAdd && (
          <button
            type="button" className="flex h-9 shrink-0 items-center gap-2 border-t border-line-subtle px-3 text-left outline-none hover:bg-hover focus-visible:bg-hover"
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
}

/** 选 Domo 负责的项目，可以选几个，也可以不选。 */
export function ManagedProjectPicker({ hostId, projectIds, remoteProjects, onChange }: {
  hostId: string; projectIds: string[]; remoteProjects: ManagedRemoteProject[]; onChange(projectIds: string[], remoteProjects: ManagedRemoteProject[]): void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const projects = useApp((state) => state.hosts[hostId]!.projects).filter((project) => !isScratch(project));
  const computers = useComputers(hostId, open);
  const names = [...projects.filter(({ id }) => projectIds.includes(id)).map(({ name }) => name), ...remoteProjects.map(({ name, projectId }) => name ?? projectId)];
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger render={<ToolButton />} aria-description={t("composer.managed")} title={names.join(t("common.listSep")) || undefined}>
        <ProjectButton label={managedLabel(names) ?? t("common.unselected")} />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuLabel>{t("composer.managed")}</MenuLabel>
        {projects.map((project) => (
          <MenuCheckboxItem key={project.id} title={project.path} checked={projectIds.includes(project.id)} closeOnClick={false}
            onCheckedChange={(checked) => onChange(checked ? [...projectIds, project.id] : projectIds.filter((id) => id !== project.id), remoteProjects)}>
            {project.name}
          </MenuCheckboxItem>
        ))}
        {!projects.length && <p className="px-2 pb-1.5 text-fg-muted">{t("agent.noProjects")}</p>}
        {computers && projectGroups(computers, remoteProjects).map((computer) => {
          const { peerId, name } = computer;
          const note = computerNote(computer);
          return (
            <div key={peerId} role="group" aria-label={name}>
              <MenuLabel><LocalMark peerId={peerId} className="mr-1 inline-block align-[-1px]" />{note ? `${name} · ${note}` : name}</MenuLabel>
              {computer.projects.map((project) => {
                const checked = managesRemote(remoteProjects, peerId, project.id);
                return (
                  <MenuCheckboxItem key={project.id} title={project.id} checked={checked} closeOnClick={false} disabled={!checked && !!project.unavailable}
                    onCheckedChange={(on) => onChange(projectIds, toggleRemote(remoteProjects, { peerId, projectId: project.id, name: project.name, computer: name }, on))}>
                    {project.name}
                    {!note && project.unavailable && <span className="text-meta text-fg-subtle">{projectNote(project)}</span>}
                  </MenuCheckboxItem>
                );
              })}
            </div>
          );
        })}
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
  const on = new Set(bound.map((item) => item.pluginId).filter((id) => plugins.some(({ manifest }) => manifest.id === id)));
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
            checked={on.has(manifest.id)}
            onCheckedChange={(checked) => setDraft({ plugins: toggleBinding(bound, manifest.id, checked) })}
          >
            {localized(manifest.name)}
            {!enabled && <span className="text-meta text-fg-subtle">{pluginStatusLabel("disabled")}</span>}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
