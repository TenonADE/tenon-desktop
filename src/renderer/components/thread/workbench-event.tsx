import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckCircleIcon, ListChecksIcon, NotePencilIcon } from "@/components/ui/icons.gen";
import { WorkbenchComputer } from "../workbench-link";
import { ProjectIcon } from "@/components/ui/place-icons";
import { toastError } from "@/components/ui/toast";
import { resolveProject } from "@/components/panels/note-input";
import { useT } from "@/i18n";
import { errorText } from "@/state/actions";
import { useApp } from "@/state/store";
import { noteSource, openNote, openTodo, resultHost, resultKey, resultRows, undoResult, useWorkbench, type WorkbenchResult } from "@/state/workbench";

export function WorkbenchEvent({ item, sessionId }: { item: WorkbenchResult; sessionId: string }) {
  const t = useT();
  const chat = useApp(s => s.sessions[sessionId]?.hostId);
  const host = useApp(s => chat ? resultHost(s, chat, item) : undefined);
  const end = useApp(s => item.turnId ? s.sessions[sessionId]?.turnTimes[item.turnId]?.endedAt : undefined);
  const undone = useWorkbench(s => chat ? s.undone?.[resultKey(chat, sessionId, item)] : undefined);
  const [busy, setBusy] = useState(false);
  if (!chat) return null;
  const rows = resultRows(host, item, undone, end);
  const note = item.type === "noteSaved";
  const Icon = note ? NotePencilIcon : item.type === "todoCompleted" ? CheckCircleIcon : ListChecksIcon;
  const first = rows.find(row => row.canOpen && row.status !== "undone");
  const open = (id: string) => note ? openNote(host!.id, id) : openTodo(host!.id, id);
  async function undo() {
    setBusy(true);
    try {
      await undoResult(sessionId, item);
    } catch (error) {
      toastError(t("workbench.undoFailed"), errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return <section className="space-y-2 rounded-md bg-field p-3 text-ui">
    <h3 className="flex items-center gap-2 font-medium"><Icon className="size-icon" />
      {t(note ? "workbench.savedNote" : item.type === "todoCompleted" ? "workbench.completed" : "workbench.created")}
      <WorkbenchComputer chat={chat} hostId={host?.id} deviceId={item.type === "todoCompleted" ? item.todo.deviceId : undefined} />
    </h3>
    {rows.map(row => <div key={row.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-fg-muted">
      <span className="min-w-32 flex-1 text-ui wrap-anywhere text-fg">
        {row.canOpen && row.status !== "undone" ?
          <button type="button" className="text-left hover:text-link" onClick={() => open(row.id)}>{row.title}</button> : row.title}
      </span>
      {row.note && <span>{noteSource(row.note) || t("notes.self")}</span>}
      {row.quadrant && <span>{t(`workbench.${row.quadrant}`)}</span>}
      {row.projects.length ? row.projects.map(project => <span key={JSON.stringify([project.deviceId, project.projectId])}
        className="flex max-w-full items-center gap-1"><ProjectIcon project={host && resolveProject([host], project)} />
        <span className="truncate">{project.name}</span></span>) : t("workbench.global")}
      {row.status && <span>{t(`workbench.${row.status}`)}</span>}
    </div>)}
    {first && <div className="flex items-center gap-2">
      <Button size="sm" variant="ghost" className="text-link" onClick={() => open(first.id)}>{t("workbench.viewItem")}</Button>
      {rows.some(row => row.canUndo) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void undo()}>{t("task.undo")}</Button>}
    </div>}
  </section>;
}
