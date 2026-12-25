import { useShallow } from "zustand/react/shallow";
import { ArchiveIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { Session } from "@tenonade/protocol";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup, DialogTrigger } from "@/components/ui/dialog";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { HarnessMark } from "@/components/harness-mark";
import { ago } from "@/lib/ago";
import { matches } from "@/lib/palette";
import { errorText, listArchived, openSession, restoreSession } from "@/state/actions";
import { useShownHosts } from "@/state/shell";
import { belongsTo, sessionRuntimeLabel, titleOf, useApp } from "@/state/store";
import { iconSlot } from "./row";

function Archived({ close }: { close(): void }) {
  const t = useT();
  const [all, setTasks] = useState<Session[]>();
  const shownHosts = useShownHosts();
  const tasks = useApp(useShallow((state) => all?.filter(({ id }) => shownHosts.includes(state.sessions[id]?.hostId ?? ""))));
  const [query, setQuery] = useState("");
  const places = useApp(useShallow((state) => (tasks ?? []).map((session) => belongsTo(state, session.id))));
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
  const agents = useApp(useShallow((state) => (tasks ?? []).map(({ id }) => sessionRuntimeLabel(state, id))));
  const now = useApp((state) => state.now);
  const rows = (tasks ?? []).map((session, index) => {
    const at = session.updatedAt ?? session.createdAt;
    return { id: session.id, title: titleOf(session), agent: agents[index]!, place: places[index]!, time: at && ago(at, now) };
  });
  const shown = rows.filter((row) => matches(query, `${row.title} ${row.place}`));
  return (
    <>
      <input
        aria-label={t("archived.search")} placeholder={t("archived.search")} value={query} onChange={(event) => setQuery(event.target.value)}
        className="mb-2 h-button w-full rounded-md bg-sunken px-2.5 outline-none placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus"
      />
      <ul className="quiet-scroll h-[min(20rem,50vh)] overflow-y-auto">
        {shown.map((row) => (
          <li key={row.id} className="flex items-center gap-2 rounded-md pr-1.5 hover:bg-hover">
            <button
              type="button" title={row.title} onClick={() => { close(); openSession(row.id); }}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
            >
              <HarnessMark name={row.agent} className="size-icon shrink-0 opacity-50 grayscale" />
              <span className="min-w-0">
                <span className="block truncate text-fg">{row.title}</span>
                <span className="block truncate text-meta text-fg-subtle">{[row.place, row.time].filter(Boolean).join(" · ")}</span>
              </span>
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

/** 侧栏底部的入口，点开是弹窗。 */
export function ArchivedTasks() {
  const t = useT();
  const shown = useShownHosts();
  const supported = useApp((state) => shown.some((id) => state.hosts[id]?.features.sessionManagement));
  const [open, setOpen] = useState(false);
  if (!supported) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<button type="button" />}
        className="flex h-row w-full items-center rounded-md px-2 text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
      >
        <span className={iconSlot}><ArchiveIcon aria-hidden className="size-icon" /></span>{t("archived.title")}
      </DialogTrigger>
      <DialogPopup title={t("archived.title")} className="w-[440px]">
        <Archived close={() => setOpen(false)} />
      </DialogPopup>
    </Dialog>
  );
}
