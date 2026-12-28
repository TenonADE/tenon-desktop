// ⌘K 里的“消息内容”：每台电脑各搜各的，先到先显示。
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowElbowDownRightIcon } from "@/components/ui/icons.gen";
import type { MessageMatches } from "@tenonade/protocol";
import { Pill } from "@/components/ui/pill";
import { HostPlace } from "@/components/ui/place-icons";
import { intlLocale, useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { addMatches, hitParts, hostsLeft, MESSAGE_STEP, newSearch, type MessageRow, type MessageSearch } from "@/lib/palette";
import { searchMessages } from "@/state/actions";
import { belongsTo, isScratch, sessionTitle, useApp, type AppState } from "@/state/store";
import { TaskMark } from "./project-avatar";

/** 停下输入这么久才去搜。 */
const PAUSE_MS = 250;

const keyOf = (query: string, sessionId = "") => `${sessionId}/${query}`;

type Save = (key: string, hostId: string, limit: number, result?: MessageMatches) => void;

/** 在一台电脑上搜一次。换了词或不用再搜时卸载，请求随之取消。 */
function HostSearch({ hostId, query, sessionId, limit, save }: { hostId: string; query: string; sessionId?: string; limit: number; save: Save }) {
  useEffect(() => {
    const abort = new AbortController();
    const done = (result?: MessageMatches) => {
      if (!abort.signal.aborted) save(keyOf(query, sessionId), hostId, limit, result);
    };
    const timer = setTimeout(() => void searchMessages(hostId, { query, sessionId, limit }, abort.signal).then(done, () => done()), PAUSE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [hostId, query, sessionId, limit, save]);
  return null;
}

/** 在这些电脑上搜 query，给了 sessionId 时只搜那个对话。searchers 要放进界面里才会去搜。搜过的词在面板关闭前都留着。 */
export function useMessageSearch(hostIds: string[], query: string, sessionId?: string) {
  const [searches, setSearches] = useState<Record<string, MessageSearch>>({});
  const save = useCallback<Save>((key, ...result) => setSearches((old) => ({ ...old, [key]: addMatches(old[key] ?? newSearch, ...result) })), []);
  const key = keyOf(query, sessionId);
  const search = searches[key] ?? newSearch;
  const left = query ? hostsLeft(search, hostIds) : [];
  const searchers: ReactNode = left.map((hostId) => <HostSearch key={hostId} {...{ hostId, query, sessionId, limit: search.limit, save }} />);
  const loadEarlier = () => setSearches((old) => ({ ...old, [key]: { ...search, limit: search.limit + MESSAGE_STEP } }));
  return { search, searchers, loadEarlier, busy: left.some((id) => !search.failed.includes(id)) };
}

/** 对话名。没读到过的已归档对话用结果里带的。 */
export const messageTitle = (state: AppState, { sessionId, title }: MessageRow) => {
  const session = state.sessions[sessionId]?.session;
  return session || !title ? sessionTitle(state, sessionId) : title;
};

export function MessageResult({ item }: { item: MessageRow }) {
  const t = useT();
  const { sessionId, hostId, projectId, startedAt } = item;
  const title = useApp((state) => messageTitle(state, item));
  const host = useApp((state) => state.hosts[hostId]?.name ?? "");
  const place = useApp((state) => {
    if (state.sessions[sessionId]?.session) return belongsTo(state, sessionId);
    const project = state.hosts[hostId]?.projects.find(({ id }) => id === projectId);
    return !project || isScratch(project) ? t("sessions.noProject") : project.name;
  });
  const [before, hit, after] = hitParts(item);
  return (
    <>
      <span className="flex h-(--text-ui--line-height) shrink-0 items-center self-start"><TaskMark id={sessionId} /></span>
      <span className="min-w-0 flex-1 text-ui">
        <span className="flex items-center gap-2.5">
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {item.archived && <Pill className="shrink-0">{t("archived.title")}</Pill>}
          <span className="flex max-w-1/2 shrink-0 gap-1.5 text-meta text-fg-subtle">
            <HostPlace hostId={hostId} name={host} rest={` / ${place}`} />
            {startedAt !== undefined && <time className="shrink-0" dateTime={new Date(startedAt).toISOString()} title={new Date(startedAt).toLocaleString(intlLocale())}>{ago(startedAt)}</time>}
          </span>
        </span>
        <span className="line-clamp-2 break-words text-fg-muted">
          <span className="text-fg-subtle">{t(item.role === "user" ? "palette.you" : "palette.assistant")}</span>
          {before}<mark className="rounded-sm bg-selected font-medium text-link">{hit}</mark>{after}
        </span>
      </span>
    </>
  );
}

export function SearchInside({ row }: { row: MessageRow }) {
  const t = useT();
  const title = useApp((state) => messageTitle(state, row));
  return (
    <>
      <ArrowElbowDownRightIcon aria-hidden className="size-icon-toolbar shrink-0 p-0.5 text-fg-subtle" />
      <span className="shrink-0 text-fg-muted">{t("palette.inside")}</span>
      <span className="min-w-0 truncate text-meta text-fg-subtle">{title}</span>
    </>
  );
}
