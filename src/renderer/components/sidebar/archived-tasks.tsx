import { useShallow } from "zustand/react/shallow";
import { Archive } from "lucide-react";
import { useEffect, useState } from "react";
import type { Session } from "@tenonade/protocol";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { matches } from "@/lib/palette";
import { errorText, listArchived, openSession, restoreSession } from "@/state/actions";
import { useShownHosts } from "@/state/shell";
import { sessionProject, isScratch, useApp } from "@/state/store";

function Archived({ close }: { close(): void }) {
  const t = useT();
  const [all, setTasks] = useState<Session[]>();
  const shownHosts = useShownHosts();
  const tasks = useApp(useShallow((state) => all?.filter(({ id }) => shownHosts.includes(state.sessions[id]?.hostId ?? ""))));
  const [query, setQuery] = useState("");
  const projects = useApp(useShallow((state) => (tasks ?? []).map((session) => sessionProject(state, session.id))));
  useEffect(() => {
    let current = true;
    const load = () => void listArchived().then(
      (list) => { if (current) setTasks(list); },
      (error) => { if (current) toastError(t("error.listSessions"), errorText(error)); },
    );
    load();
    // 任务列表每次重读（恢复、别处归档）时这里跟着重读。
    const unsubscribe = useApp.subscribe((state, before) => { if (state.sessionOrder !== before.sessionOrder) load(); });
    return () => {
      current = false;
      unsubscribe();
    };
  }, [t]);
  const rows = (tasks ?? []).map((session, index) => {
    const project = projects[index];
    return {
      id: session.id, title: session.title || t("common.unnamedSession"),
      place: !project || isScratch(project) ? t("sessions.noProject") : project.name,
    };
  });
  const shown = rows.filter((row) => matches(query, `${row.title} ${row.place}`));
  return (
    <>
      <input
        aria-label={t("archived.search")} placeholder={t("archived.search")} value={query} onChange={(event) => setQuery(event.target.value)}
        className="mb-2 h-8 w-full rounded-md bg-sunken px-2.5 outline-none placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus"
      />
      <ul className="quiet-scroll h-[min(20rem,50vh)] overflow-y-auto">
        {shown.map((row) => (
          <li key={row.id} className="flex items-center gap-2 rounded-md pr-1.5 hover:bg-hover">
            <button
              type="button" title={row.title} onClick={() => { close(); openSession(row.id); }}
              className="min-w-0 flex-1 rounded-md px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
            >
              <span className="block truncate">{row.title}</span>
              <span className="block truncate text-xs text-fg-subtle">{row.place}</span>
            </button>
            <Button size="sm" aria-label={t("archived.restoreTask", { name: row.title })} onClick={() => void restoreSession(row.id)}>
              {t("archived.restore")}
            </Button>
          </li>
        ))}
        {tasks && shown.length === 0 && (
          <li className="py-6 text-center text-fg-subtle">{t(rows.length ? "palette.empty" : "archived.empty")}</li>
        )}
      </ul>
    </>
  );
}

/** 侧栏任务列表末尾的入口。 */
export function ArchivedTasks() {
  const t = useT();
  const shown = useShownHosts();
  const supported = useApp((state) => shown.some((id) => state.hosts[id]?.features.sessionManagement));
  const [open, setOpen] = useState(false);
  if (!supported) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<button type="button" data-row />}
        className="relative mt-2 flex h-7.5 w-full items-center gap-2 rounded-md px-2 text-[12.5px] text-fg-subtle outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
      >
        <Archive aria-hidden className="size-3.5" />{t("archived.title")}
      </DialogTrigger>
      <DialogPopup title={t("archived.title")}>
        <Archived close={() => setOpen(false)} />
      </DialogPopup>
    </Dialog>
  );
}
