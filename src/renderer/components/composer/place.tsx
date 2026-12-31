import type { ManagedRemoteProject, Project } from "@tenonade/protocol";
import { CaretDownIcon, ChatCircleIcon, FolderPlusIcon } from "@/components/ui/icons.gen";
import { useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { startAddProject } from "@/components/computers/directory-dialog";
import { useComputers } from "@/components/computers/use-computers";
import { Menu, MenuCheckboxItem, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, localNote, ManagedProjectIcon, PeerProjectIcon, ProjectIcon } from "@/components/ui/place-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { toastManager } from "@/components/ui/toast";
import { t as translate, useT } from "@/i18n";
import { computerNote, managesRemote, projectGroups, projectNote, toggleRemote } from "@/lib/remote-projects";
import { inputKey, newDraft, setDraft, todoPageKey } from "@/state/actions";
import { deviceHost, sameProject } from "@/state/workbench";
import { openSnapshot } from "@/state/panels";
import { DRAFT, setInput } from "@/state/outbox";
import { useShownHosts } from "@/state/shell";
import { composerHost, managedEntries, managedName, sessionHost, sessionProject, canAddProject, isScratch, useApp } from "@/state/store";
import { useDraftCreating } from "./creating";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { SearchList } from "./search-list";
import { stripClass, ToolButton } from "./tool-button";

/** 上次换走时把话带走、只留下附件的电脑。换回去时话还和这些附件放在一起。 */
let parted: string | undefined;

/** 换电脑只带走文字和工作台引用。普通会话引用和附件仍按电脑隔开。 */
export function moveDraft(hostId: string) {
  const state = useApp.getState();
  const { draft, hosts } = state;
  const from = hosts[draft.hostId]!;
  const key = inputKey(state);
  const input = from.inputs[key];
  const mentions = input?.mentions.filter(m => m.resource).map(m => ({ ...m, deviceId: m.deviceId ?? from.deviceId })) ?? [];
  const next = hosts[hostId]!.inputs[key];
  const occupied = next?.text || next?.mentions.length || (next?.attachments?.length && parted !== hostId);
  if (occupied && !mentions.length && !draft.workbenchKey) return newDraft({ hostId });
  // 目标电脑已有普通草稿时单独存，避免把两份内容一起发出去。
  const workbenchKey = draft.workbenchKey ?? (occupied ? "$workbench:" + crypto.randomUUID() : undefined);
  const { text = "", attachments } = input ?? {};
  if (text) parted = attachments?.length ? from.id : undefined;
  if (input) setInput(key, { text: "", mentions: [] }, from.id);
  // 带着待办或产物时只认同一个仓库的项目，避免改到那台电脑上次用的项目。
  const followProject = mentions.some(m => m.card || (m.resource === "todo" && key === todoPageKey(m.deviceId, m.id)));
  const projectId = followProject ? sameProject(from, draft.projectId ?? null, hosts[hostId]!)
    : draft.projectId === null ? null : undefined;
  newDraft({ hostId, workbenchKey, ...(projectId !== undefined && { projectId }) });
  if (text || mentions.length) setInput(workbenchKey ?? DRAFT, { text, mentions }, hostId);
  const artifact = mentions.find(m => m.card && m.resource === "artifact");
  const owner = artifact?.deviceId && deviceHost(hosts, artifact.deviceId);
  if (artifact && owner) openSnapshot(owner.id, artifact.id, artifact.title);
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
        <HostIcon hostId={current} className="size-icon" />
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
                <HostIcon hostId={host.id} />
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

/** 在哪台电脑上做。已有任务只显示。 */
export function Computer() {
  const t = useT();
  const several = useShownHosts().length > 1;
  const pickable = useApp((state) => !state.selectedId && !state.draft.topic) && several;
  const host = useApp((state) => state.selectedId ? sessionHost(state, state.selectedId) : composerHost(state));
  const name = host?.name ?? "";
  if (pickable) return <ComputerPicker />;
  return (
    <span className={stripClass}>
      <Tooltip content={t("input.computer", { name })}>
        <span aria-label={t("input.computer", { name })} role="img" className="flex max-w-40 items-center gap-1.5">
          <HostIcon hostId={host?.id} className="size-icon" />
          <span className="truncate @max-[480px]:hidden">{name}</span>
        </span>
      </Tooltip>
      <LocalMark hostId={host?.id} />
    </span>
  );
}

/** 负责的项目写成一项，多个时带上数量。 */
const managedLabel = (names: string[]) => names.length > 1 ? translate("composer.projectCount", { name: names[0]!, count: names.length }) : names[0];

/** 已有任务的项目，只显示。总管和话题显示总管负责的项目。 */
export function TaskProject() {
  const t = useT();
  const project = useApp((state) => state.selectedId ? sessionProject(state, state.selectedId) : undefined);
  const managed = useApp(useShallow((state) => managedEntries(state)));
  if (managed) {
    if (!managed.length) return null;
    const names = managed.map(managedName);
    return (
      <span aria-label={t("composer.managed")} role="group" title={names.join(t("common.listSep"))} className={stripClass}>
        <ManagedProjectIcon project={managed[0]} />
        <span className="truncate">{managedLabel(names)}</span>
      </span>
    );
  }
  if (!project) return null;
  const scratch = isScratch(project);
  return (
    <span title={project.path} className={stripClass}>
      <ProjectIcon project={project} className="size-icon" />
      <span className="truncate">{scratch ? t("sessions.noProject") : project.name}</span>
    </span>
  );
}

function ProjectButton({ label, project, none }: { label: string; project?: Project | ManagedRemoteProject; none?: boolean }) {
  return (
    <>
      {none ? <ChatCircleIcon /> : <ManagedProjectIcon project={project} />}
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
  const none = draft.projectId === null;
  const label = primary?.name ?? t(none ? "sessions.noProject" : "composer.selectProject");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={creating} render={<ToolButton strip />}><ProjectButton label={label} project={primary} none={none} /></PopoverTrigger>
      <PopoverPopup aria-label={t("composer.project")} className="flex max-h-[min(18rem,var(--available-height))] w-70 flex-col overflow-hidden">
        <SearchList
          label={t("composer.project")} placeholder={t("input.searchProject")} empty={t("input.noProjectMatches")} value={draft.projectId ?? (none ? "" : undefined)}
          items={[
            { id: "", name: t("sessions.noProject"), detail: t("composer.noProjectHint"), icon: <ChatCircleIcon className="size-icon shrink-0" /> },
            ...projects.map(project => ({ id: project.id, name: project.name, detail: project.path, icon: <ProjectIcon project={project} className="size-icon" /> })),
          ]}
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

interface Managed {
  hostId: string; projectIds: string[]; remoteProjects: ManagedRemoteProject[];
  onChange(projectIds: string[], remoteProjects: ManagedRemoteProject[]): void;
}

/** 新建 Domo 时选它负责的项目，可以选几个，也可以不选。 */
export function ManagedProjectPicker(props: Managed) {
  const t = useT();
  const { hostId, projectIds, remoteProjects } = props;
  const projects = useApp((state) => state.hosts[hostId]!.projects).filter(({ id }) => projectIds.includes(id));
  const managed = [...projects, ...remoteProjects];
  const names = managed.map(managedName);
  return (
    <ManagedProjectMenu {...props} align="end">
      <MenuTrigger render={<ToolButton />} aria-description={t("composer.managed")} title={names.join(t("common.listSep")) || undefined}>
        <ProjectButton label={managedLabel(names) ?? t("common.unselected")} project={managed[0]} />
      </MenuTrigger>
    </ManagedProjectMenu>
  );
}

/** 勾选负责的项目，children 是打开它的按钮。sessionId 是已有的 Domo，带上时还列出已选但现在不可用的项目。 */
export function ManagedProjectMenu({ hostId, sessionId, projectIds, remoteProjects, disabled = false, align = "start", children, onChange }: Managed & {
  sessionId?: string; disabled?: boolean; align?: "start" | "end"; children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const projects = useApp((state) => state.hosts[hostId]!.projects).filter((project) => !isScratch(project));
  const computers = useComputers(hostId, open, { sessionId });
  return (
    <Menu open={open} onOpenChange={setOpen}>
      {children}
      <MenuPopup align={align}>
        <MenuLabel>{t("composer.managed")}</MenuLabel>
        {projects.map((project) => (
          <MenuCheckboxItem key={project.id} title={project.path} checked={projectIds.includes(project.id)} closeOnClick={false} disabled={disabled}
            onCheckedChange={(checked) => onChange(checked ? [...projectIds, project.id] : projectIds.filter((id) => id !== project.id), remoteProjects)}>
            <ProjectIcon project={project} className="size-icon" /><span className="truncate">{project.name}</span>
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
                  <MenuCheckboxItem key={project.id} title={project.id} checked={checked} closeOnClick={false} disabled={disabled || (!checked && !!project.unavailable)}
                    onCheckedChange={(on) => onChange(projectIds, toggleRemote(remoteProjects, { peerId, projectId: project.id, name: project.name, computer: name }, on))}>
                    <PeerProjectIcon peerId={peerId} projectId={project.id} /><span className="truncate">{project.name}</span>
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
