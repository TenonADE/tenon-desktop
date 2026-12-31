import type { TodoQuadrant } from "@tenonade/protocol";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowBendDownRightIcon, PlusIcon, TableIcon, XIcon } from "@/components/ui/icons.gen";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, ProjectIcon } from "@/components/ui/place-icons";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { errorText } from "@/state/actions";
import type { HostState } from "@/state/store";
import { addTodo, lastTodoPlace, moveProblem, projectKey, workbenchOnline, useWorkbench, workbenchProjects, type TodoPlace } from "@/state/workbench";

export const quadrants: TodoQuadrant[] = ["importantUrgent", "importantNotUrgent", "notImportantUrgent", "notImportantNotUrgent"];

export function QuadrantMark({ value }: { value: TodoQuadrant }) {
  const t = useT();
  return <span title={t(`workbench.${value}`)} className="grid size-icon-sm shrink-0 grid-cols-2 gap-px text-fg-muted">
    {quadrants.map(q => <span key={q} className={cn("bg-current", q !== value && "opacity-25")} />)}
  </span>;
}

export function QuadrantPicker({ value, onChange }: { value?: TodoQuadrant; onChange(value?: TodoQuadrant): void }) {
  const t = useT();
  return <Menu>
    <MenuTrigger render={<Button size="sm" variant={value ? "secondary" : "ghost"} className="px-2" />}>
      {value ? <QuadrantMark value={value} /> : <TableIcon />}{t(value ? `workbench.${value}` : "workbench.quadrant")}
    </MenuTrigger>
    <MenuPopup align="center">
      <div className="grid grid-cols-2 gap-1 p-1">
        {quadrants.map(q => <MenuItem key={q} className={cn("h-12 bg-field text-meta", q === value && "bg-selected font-semibold")}
          onClick={() => onChange(q)}><QuadrantMark value={q} />{t(`workbench.${q}`)}</MenuItem>)}
      </div>
      <MenuItem onClick={() => onChange()}>{t("workbench.clearQuadrant")}</MenuItem>
    </MenuPopup>
  </Menu>;
}

export function hostOptions(hosts: HostState[]) {
  return hosts.map(host => ({ value: host.id, label: host.name, render: <>
    <HostIcon hostId={host.id} /><span className="truncate">{host.name}</span><LocalMark hostId={host.id} />
  </> }));
}

export function ProjectPicker({ hosts, place, onChange, moving }: {
  hosts: HostState[]; place: TodoPlace; moving?: boolean; onChange(place: TodoPlace): void;
}) {
  const t = useT();
  const projectHosts = useWorkbench(state => state.projectHosts);
  const current = hosts.find(h => h.id === place.hostId);
  const project = current?.projects.find(p => p.id === place.projectId);
  const projects = workbenchProjects(hosts);
  const options = Array.from(projects, ([value, group]) => {
    const same = group.find(item => item.hostId === place.hostId);
    const last = group.find(item => item.hostId === projectHosts[value]);
    const target = (moving ? same ?? last : last ?? same) ?? group[0]!;
    const host = hosts.find(h => h.id === target.hostId)!;
    const { name } = target.project;
    const reason = moving && current && host !== current && moveProblem(current, host);
    return { value, label: name, target, disabled: !!reason, render: <>
      <ProjectIcon project={target.project} /><span className="truncate">{name}</span>
      {reason && <span className="text-meta text-fg-muted">{reason}</span>}
      {hosts.length > 1 && <span className="ml-auto flex gap-1 text-meta text-fg-muted">{host.name}<LocalMark hostId={host.id} /></span>}
    </> };
  });
  const clear = t("workbench.clearProject");
  return <div className={cn("flex max-w-full items-center rounded-full", place.projectId && "bg-field pr-1")}>
    <Select className="h-button-sm max-w-36 gap-1 rounded-full bg-transparent px-2 text-meta" align="start"
      label={t("workbench.project")} value={project && projectKey(place.hostId, project)} options={options}
      disabled={!options.length} trigger={<><ProjectIcon project={project} /><span className="truncate">{project?.name ?? place.projectId ?? t("workbench.project")}</span></>}
      onChange={key => {
        const { target } = options.find(option => option.value === key)!;
        onChange({ hostId: target.hostId, projectId: target.project.id });
      }} />
    {place.projectId && <Tooltip content={clear}>
      <Button size="icon-sm" variant="ghost" aria-label={clear} onClick={() => onChange({ hostId: place.hostId })}><XIcon /></Button>
    </Tooltip>}
  </div>;
}

export function TodoInput({ hosts }: { hosts: HostState[] }) {
  const t = useT();
  const [opened, setOpened] = useState(false);
  const [choice, setChoice] = useState<TodoPlace>();
  const [text, setText] = useState("");
  const [quadrant, setQuadrant] = useState<TodoQuadrant>();
  const input = useRef<HTMLTextAreaElement>(null);
  const place = choice ?? lastTodoPlace(hosts);
  const host = hosts.find(h => h.id === place?.hostId);
  function submit() {
    if (!text.trim() || !host || !place) return;
    try {
      addTodo(place, text, quadrant);
      setText("");
      setQuadrant(undefined);
      setChoice(undefined);
      input.current?.focus();
    } catch (error) {
      toastError(t("workbench.saveFailed"), errorText(error));
    }
  }
  const label = t("workbench.add");
  if (!opened) return <button type="button" onClick={() => { setChoice(place); setOpened(true); }}
    className="flex h-11 items-center gap-2 rounded-lg bg-card px-3 text-ui text-fg-muted shadow-card hover:text-fg">
    <PlusIcon className="size-icon text-link" />{label}
  </button>;
  return <div className="rounded-lg bg-card p-2 shadow-card focus-within:ring-1 focus-within:ring-focus">
    <textarea ref={input} autoFocus aria-label={label} placeholder={label} rows={2} value={text}
      className="selectable block max-h-36 min-h-14 w-full resize-none rounded-md bg-input p-2 text-ui text-fg outline-none [field-sizing:content]"
      onChange={event => setText(event.target.value)} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape" && !text) { setOpened(false); setQuadrant(undefined); setChoice(undefined); }
        if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (!event.repeat) submit(); }
      }} />
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {(hosts.length > 1 || !host) && <Select className="h-button-sm max-w-36 gap-1 rounded-full bg-transparent px-1 text-meta" align="start"
        label={t("workbench.host")} placeholder={t("workbench.host")} value={host?.id} options={hostOptions(hosts)}
        onChange={hostId => {
          const current = host?.projects.find(p => p.id === place?.projectId);
          const group = current && host && workbenchProjects(hosts).get(projectKey(host.id, current));
          setChoice({ hostId, projectId: group?.find(item => item.hostId === hostId)?.project.id });
        }} />}
      {host && !workbenchOnline(host) && <span className="text-meta text-fg-muted">{t("workbench.later")}</span>}
      {place && <ProjectPicker hosts={hosts} place={place} onChange={setChoice} />}
      <QuadrantPicker value={quadrant} onChange={setQuadrant} />
      <Button size="icon" variant="primary" className="ml-auto" aria-label={t("workbench.submit")} disabled={!text.trim() || !host}
        onClick={submit}><ArrowBendDownRightIcon /></Button>
    </div>
  </div>;
}
