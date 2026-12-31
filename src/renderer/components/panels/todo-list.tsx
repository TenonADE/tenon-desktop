import type { TodoQuadrant, TodoStatus, TodoSummary } from "@tenonade/protocol";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { fieldClass, inputClass } from "@/components/ui/field";
import { GlobeIcon, NotePencilIcon, CaretDownIcon, CaretRightIcon, CheckCircleIcon, CircleIcon, PencilSimpleIcon, TrashIcon } from "@/components/ui/icons.gen";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { LocalMark, ProjectIcon } from "@/components/ui/place-icons";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { intlLocale, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { errorText, openWorkbenchChat, todoPageDraft, workbenchDraft } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { LOCAL_HOST, oneComputer, useApp, type HostState } from "@/state/store";
import { changeDestination, changeTodoProject, deliver, deviceHost, deviceName, discardQueued, recentTodoChat, saveTodoNote, todoParts, workbenchOnline, updateTodo, useDeliveries, useWorkbench, type QueuedItem } from "@/state/workbench";
import { hostOptions, ProjectPicker, QuadrantMark, QuadrantPicker, quadrants } from "./todo-input";

export interface TodoRow {
  host?: HostState;
  todo: TodoSummary;
  queued?: QueuedItem;
}

const rowKey = ({ host, queued, todo }: TodoRow) => JSON.stringify([host?.id ?? queued?.hostId, todo.id]);

export const SaveTodoLink = createContext<((host: HostState, todo: TodoSummary, text: string) => void) | undefined>(undefined);

function Links({ text, row }: { text: string; row?: TodoRow }) {
  const t = useT();
  const start = useContext(SaveTodoLink);
  return todoParts(text).map(({ part, link }, i) => {
    if (!link) return part;
    return <span key={i}><a className="relative z-10 text-link hover:underline" href={/^https?:/i.test(link) ? link : "https://" + link}
      target="_blank" rel="noreferrer">{link}</a>{part.slice(link.length)}
      {row?.host && !row.todo.artifact && start && <button type="button" className="relative z-10 ml-2 text-meta font-medium text-link hover:underline"
        onClick={() => start(row.host!, row.todo, link)}>{t("notes.saveLink")}</button>}
    </span>;
  });
}

function startTodo(host: HostState, todo: TodoSummary) {
  workbenchDraft(host.id, todo.projectId ?? null, "todo", todo);
}

function DeleteTodo({ row, disabled }: { row: TodoRow; disabled: boolean }) {
  const t = useT();
  const { host, todo, queued } = row;
  async function remove() {
    try {
      if (queued) discardQueued(todo.id);
      else await clientFor(host!.id).request({ type: "DeleteTodo", todoId: todo.id });
    } catch (error) {
      toastError(t("workbench.deleteFailed"), errorText(error));
    }
  }
  return <Dialog>
    <DialogTrigger render={<Button variant="ghost" size="icon" disabled={disabled} aria-label={t("artifacts.delete")} />}><TrashIcon /></DialogTrigger>
    <DialogPopup title={t("artifacts.confirm", { title: todo.title })}>
      <div className="flex justify-end gap-2">
        <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
        <DialogClose render={<Button variant="danger" disabled={disabled} onClick={() => void remove()} />}>{t("artifacts.delete")}</DialogClose>
      </div>
    </DialogPopup>
  </Dialog>;
}

function Delivery({ row, targets }: { row: TodoRow; targets: HostState[] }) {
  const t = useT();
  const { host, todo } = row;
  const delivery = useDeliveries(state => state[todo.id]);
  const others = targets.filter(h => h.id !== host?.id);
  return <div className="flex flex-wrap items-center gap-2">
    {delivery && <p className="w-full wrap-anywhere text-status-error">{delivery}</p>}
    {workbenchOnline(host) && <Button size="sm" disabled={delivery === null} onClick={() => void deliver(todo.id)}>{t("common.retry")}</Button>}
    {!!others.length && <Select options={hostOptions(others)} value={undefined} placeholder={t("workbench.move")}
      label={t("workbench.move")} disabled={delivery === null} className="h-button-sm text-meta"
      onChange={id => changeDestination(todo.id, others.find(h => h.id === id)!)} />}
    <DeleteTodo row={row} disabled={delivery === null} />
  </div>;
}

function EditText({ todo, host, close }: { todo: TodoSummary; host: HostState; close(): void }) {
  const t = useT();
  const [title, setTitle] = useState(todo.title);
  const [description, setDescription] = useState(todo.description ?? "");
  async function save() {
    try {
      if (Array.from(title.trim()).length > 200 || Array.from(description).length > 4000) throw new Error(t("workbench.tooLong"));
      await updateTodo(host.id, todo.id, { title: title.trim(), description: description || null });
      close();
    } catch (error) {
      toastError(t("workbench.saveFailed"), errorText(error));
    }
  }
  return <div className="flex flex-col gap-2">
    <input autoFocus className={inputClass} aria-label={t("workbench.todoTitle")} value={title} onChange={e => setTitle(e.target.value)} />
    <textarea className={cn(fieldClass, "selectable min-h-20 py-2")} placeholder={t("workbench.description")}
      aria-label={t("workbench.description")} value={description} onChange={e => setDescription(e.target.value)} />
    <div className="flex gap-2">
      <Button size="sm" variant="primary" onClick={() => void save()} disabled={!title.trim()}>{t("workbench.save")}</Button>
      <Button size="sm" onClick={close}>{t("common.cancel")}</Button>
    </div>
  </div>;
}

function TodoItem({ row, targets, grid, cell }: { row: TodoRow; targets: HostState[]; grid: boolean; cell?: boolean }) {
  const t = useT();
  const { todo, host, queued } = row;
  const target = useApp(s => s.todoSelection?.hostId === host?.id && s.todoSelection?.todoId === todo.id);
  const element = useRef<HTMLLIElement>(null);
  const [open, setOpen] = useState(target);
  useLayoutEffect(() => {
    if (!target) return;
    element.current?.scrollIntoView({ block: "center" });
    useApp.setState({ todoSelection: undefined });
  }, [target]);
  const [editing, setEditing] = useState(false);
  const editable = !!host && !queued && workbenchOnline(host);
  const done = todo.status === "completed";
  const project = host?.projects.find(p => p.id === todo.projectId);
  const single = useApp(oneComputer);
  const chat = recentTodoChat(todo);
  const chatHost = useApp(s => chat && deviceHost(s.hosts, chat.deviceId));
  const chatName = useApp(s => chat && deviceName(s.hosts, chat.deviceId));
  const start = (chat || editable) && !done && <Button size="sm" variant="primary"
    onClick={() => chat ? openWorkbenchChat(chat) : startTodo(host!, todo)}>{t(chat ? "workbench.back" : "workbench.start")}
    {chat && !single && chatHost?.id !== host?.id && <>{chatName}<LocalMark hostId={chatHost?.id} /></>}
  </Button>;
  const due = todo.dueDate && t("workbench.before", { date: new Intl.DateTimeFormat(intlLocale(), { month: "long", day: "numeric" })
    .format(new Date(todo.dueDate + "T00:00:00")) });
  const status = queued ? t("workbench.unsent") : !editable ? t("workbench.offline") : undefined;
  const meta = [status, !host && t("workbench.removed"), grid && todo.status === "inProgress" && t("workbench.inProgress"),
    due].filter(Boolean).join(" · ");
  const artifactHost = useApp(s => todo.artifact?.deviceId ? deviceHost(s.hosts, todo.artifact.deviceId) : host);
  const artifactName = useApp(s => todo.artifact?.deviceId ? deviceName(s.hosts, todo.artifact.deviceId) : host?.name);
  const artifactLink = todo.artifact && host && <button type="button" className="relative z-10 max-w-full truncate text-left text-meta text-link hover:underline"
    onClick={() => {
      if (artifactHost?.connection.status !== "open") return toastError(t("workbench.connect", { name: artifactName! }));
      if (!artifactHost.features.unifiedWorkbench) return toastError(t("workbench.upgrade", { name: artifactName! }));
      if (!workbenchOnline(artifactHost)) return toastError(t("workbench.enable", { name: artifactName! }));
      useApp.setState({ artifactSelection: { hostId: artifactHost.id, artifactId: todo.artifact!.id } });
    }}>{todo.artifact.title}
    {!single && artifactHost !== host && <> · {artifactName}<LocalMark hostId={artifactHost?.id} /></>}
  </button>;
  const pending = useWorkbench(s => s.queue.find(q => q.hostId === host?.id && q.link?.todoId === todo.id));
  const noteStatus = useDeliveries(s => pending?.command.type === "SaveNote" ? s[pending.command.artifactId] : undefined);
  const linkRow = open && editable && !editing && !pending ? row : undefined;
  function change(patch: Parameters<typeof updateTodo>[2]) {
    void updateTodo(host!.id, todo.id, patch).catch(error => toastError(t("workbench.saveFailed"), errorText(error)));
  }
  return <li ref={element} className={cn("group rounded-md text-ui text-fg", cell ? "bg-card shadow-card" : "hover:bg-hover", open && "bg-field")}
    draggable={!!(grid && editable && !open)} onDragStart={e => {
      e.dataTransfer.setData("application/x-tenon-todo", rowKey(row));
      e.dataTransfer.effectAllowed = "move";
    }}>
    <div className="flex min-h-10 items-start gap-2 px-2.5 py-2">
      <button type="button" className="mt-0.5 shrink-0 text-fg-muted enabled:hover:text-link disabled:opacity-50"
        aria-label={t(done ? "workbench.reopen" : "workbench.complete")} disabled={!editable}
        onClick={() => change({ status: done ? "pending" : "completed" })}>
        {done ? <CheckCircleIcon className="size-icon-toolbar text-link" weight="fill" /> : <CircleIcon className="size-icon-toolbar" />}
      </button>
      <div className="relative min-w-0 flex-1">
        <button type="button" aria-expanded={open} aria-label={todo.title} className="absolute inset-0 rounded-sm focus-visible:ring-2 focus-visible:ring-focus"
          onClick={() => { setOpen(!open); setEditing(false); }} />
        <p className={cn("wrap-anywhere whitespace-pre-wrap", done && "text-fg-muted line-through", open && "font-semibold")}><Links text={todo.title} row={linkRow} /></p>
        {(meta || (!open && artifactLink) || queued || host?.id !== LOCAL_HOST) && <div className="mt-0.5 flex flex-wrap items-center gap-1 text-meta text-fg-muted">
          {!open && artifactLink}
          {meta && <span>{meta}</span>}
          {!single && (queued || host?.id !== LOCAL_HOST) && <><span className="truncate">{host?.name ?? queued?.name}</span><LocalMark hostId={host?.id} /></>}
        </div>}
      </div>
      {!open && <>
        {start && <div className="hidden group-focus-within:block group-hover:block">{start}</div>}
        <div className={cn("mt-1 flex items-center gap-2 empty:hidden", start && "group-focus-within:hidden group-hover:hidden")}>
          {!cell && todo.quadrant && <QuadrantMark value={todo.quadrant} />}
          {project && <span title={project.name}><ProjectIcon project={project} /></span>}
        </div>
      </>}
    </div>
    {open && <div className="flex flex-col gap-2 px-3 pb-3 pl-9 text-meta text-fg-muted">
      {editable && editing ? <EditText host={host!} todo={todo} close={() => setEditing(false)} />
        : todo.description && <p className="selectable text-ui wrap-anywhere whitespace-pre-wrap"><Links text={todo.description} row={linkRow} /></p>}
      {artifactLink}
      {queued && <Delivery row={row} targets={targets} />}
      {!editable && <span>{[project?.name ?? todo.projectId, todo.quadrant && t(`workbench.${todo.quadrant}`)].filter(Boolean).join(" · ")}</span>}
      {editable && !editing && <>
        <div className="flex flex-wrap items-center gap-1">
          <ProjectPicker moving hosts={targets} place={{ hostId: host!.id, projectId: todo.projectId }}
            onChange={place => void changeTodoProject(host!.id, todo.id, place).catch(error => toastError(t("workbench.saveFailed"), errorText(error)))} />
          <QuadrantPicker value={todo.quadrant} onChange={value => change({ quadrant: value ?? null })} />
          <label className="flex max-w-full items-center gap-1">{t("workbench.due")}
            <input type="date" className={cn(inputClass, "h-button-sm px-1 text-meta")} value={todo.dueDate ?? ""}
              onChange={e => change({ dueDate: e.target.value || null })} />
          </label>
        </div>
        {pending && noteStatus && <p role="alert" className="text-status-error">{noteStatus}</p>}
        <div className="flex flex-wrap items-center gap-1">{start}
          <Menu>
            <MenuTrigger render={<Button size="sm" />}>{t("artifacts.convert")}<CaretDownIcon /></MenuTrigger>
            <MenuPopup>
              {!todo.artifact && <MenuItem disabled={noteStatus === null} onClick={() => {
                try { saveTodoNote(host!.id, todo.id); }
                catch { toastError(t("notes.saveFailed")); }
              }}>
                <NotePencilIcon />{t(pending ? "common.retry" : "notes.saveLink")}
              </MenuItem>}
              <MenuItem onClick={() => todoPageDraft(host!.id, todo)}><GlobeIcon />{t("artifacts.makePage")}</MenuItem>
            </MenuPopup>
          </Menu>
          <Button variant="ghost" className="ml-auto" size="icon" aria-label={t("workbench.edit")} onClick={() => setEditing(true)}><PencilSimpleIcon /></Button>
          <DeleteTodo row={row} disabled={false} />
        </div>
      </>}
    </div>}
  </li>;
}

interface ListProps { rows: TodoRow[]; targets: HostState[] }

export function TodoList({ rows, targets, grid }: ListProps & { grid: boolean }) {
  const t = useT();
  const selected = useApp(s => s.todoSelection);
  const [completed, setCompleted] = useState(() => rows.some(r => r.host?.id === selected?.hostId && r.todo.id === selected?.todoId && r.todo.status === "completed"));
  const groups: (TodoStatus | "unassigned")[] = grid ? ["unassigned"] : ["inProgress", "pending", "completed"];
  return <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto px-1">
    {!grid && !rows.length && <p className="p-3 text-meta text-fg-muted">{t("workbench.empty")}</p>}
    {groups.map(group => {
      const items = rows.filter(row => group === "unassigned" ? !row.todo.quadrant && row.todo.status !== "completed" : row.todo.status === group);
      if (!items.length && !grid) return null;
      const label = <>{t(`workbench.${group}`)} <span className="text-meta font-normal text-fg-muted">
        {items.length}</span></>;
      return <section className="mb-3.5" key={group}>
        <h3 className="px-3 pb-1.5 text-ui font-medium text-fg-muted">
          {group === "completed" ? <button type="button" className="flex items-center gap-1.5" aria-expanded={completed}
            onClick={() => setCompleted(!completed)}>{completed ? <CaretDownIcon className="size-icon" /> : <CaretRightIcon className="size-icon" />}{label}</button> : label}
        </h3>
        {!!items.length && (group !== "completed" || completed) && <ul className="rounded-lg bg-card p-1 shadow-card">
          {items.map(row => <TodoItem key={rowKey(row)} row={row} targets={targets} grid={grid} />)}
        </ul>}
      </section>;
    })}
  </div>;
}

export function Quadrants({ rows, targets }: ListProps) {
  const t = useT();
  const [over, setOver] = useState<TodoQuadrant>();
  return <div className="mb-5 grid grid-cols-2 gap-3 min-[1401px]:grid-cols-4 min-[1401px]:gap-4">
    {quadrants.map(q => {
      const items = rows.filter(({ todo }) => todo.quadrant === q);
      return <section key={q} className={cn("min-h-44 min-w-0 rounded-lg bg-wall-side p-3 min-[1401px]:min-h-58", over === q && "bg-tint ring-2 ring-focus")}
        onDragOver={e => {
          if (!e.dataTransfer.types.includes("application/x-tenon-todo")) return;
          e.preventDefault();
          setOver(q);
        }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(undefined); }}
        onDrop={e => {
          e.preventDefault();
          setOver(undefined);
          const key = e.dataTransfer.getData("application/x-tenon-todo");
          const row = rows.find(item => rowKey(item) === key);
          if (row?.host && !row.queued && workbenchOnline(row.host) && row.todo.quadrant !== q) {
            void updateTodo(row.host.id, row.todo.id, { quadrant: q }).catch(error => toastError(t("workbench.saveFailed"), errorText(error)));
          }
        }}>
        <h3 className="mb-3 flex items-center gap-2 text-ui font-medium text-fg-muted">
          <QuadrantMark value={q} />{t(`workbench.${q}`)}<span className="text-meta">{items.length}</span>
        </h3>
        <ul className="space-y-2">{items.map(row => <TodoItem key={rowKey(row)} row={row} targets={targets} grid cell />)}</ul>
      </section>;
    })}
  </div>;
}
