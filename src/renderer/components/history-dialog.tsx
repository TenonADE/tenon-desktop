// 浏览记录：和后退、前进共用一份位置记录，不是任务列表。
import { Autocomplete } from "@base-ui/react/autocomplete";
import { ChatPlusIcon, GearSixIcon, NotePencilIcon, PuzzlePieceIcon } from "@/components/ui/icons.gen";
import { useState } from "react";
import { Pill } from "@/components/ui/pill";
import { SearchDialog, SearchEmpty, SearchField, SearchHints, searchItem, searchList } from "@/components/ui/search-dialog";
import { HostPlace } from "@/components/ui/place-icons";
import { t, useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { matches } from "@/lib/palette";
import { reachable, useNavigation, visitAt, type Visit } from "@/state/navigation";
import { shownHostIds, useShell } from "@/state/shell";
import { belongsTo, parsePage, sessionHost, sessionRuntimeLabel, sessionTitle, titleOf, useApp, type AppState } from "@/state/store";
import { HarnessMark } from "./harness-mark";
import { pageTitle } from "./panels/plugin-page";

interface Row {
  index: number;
  title: string;
  /** 任务才有。 */
  agent?: string;
  /** 所在的电脑，对话和新对话后面还有“ / 项目”。 */
  place?: { hostId: string; name: string; rest: string };
  page?: Visit["page"];
  topic?: boolean;
  current: boolean;
  time: string;
}

function rowsOf(state: AppState): Row[] {
  const navigation = useNavigation.getState();
  return reachable(navigation, state, shownHostIds(state.hosts)).toReversed().map((index) => {
    const { page, sessionId, topic, hostId, projectId, at } = navigation.visits[index]!;
    const row = { index, page, current: index === navigation.index, time: ago(at) };
    const pageHost = state.hosts[parsePage(page)?.hostId ?? ""];
    const draftHost = state.hosts[hostId ?? ""];
    if (draftHost) {
      const project = projectId === null ? t("sessions.noProject") : draftHost.projects.find(({ id }) => id === projectId)?.name;
      return { ...row, title: t("app.newSession"), place: { hostId: draftHost.id, name: draftHost.name, rest: project ? ` / ${project}` : "" } };
    }
    const topicHost = topic && sessionHost(state, topic);
    if (topicHost) {
      const rest = ` / ${t("topic.of", { name: titleOf(state.sessions[topic]?.session) })}`;
      return { ...row, topic: true, title: t("topic.new"), place: { hostId: topicHost.id, name: topicHost.name, rest } };
    }
    if (!sessionId) return { ...row, place: pageHost && { hostId: pageHost.id, name: pageHost.name, rest: "" }, title: pageTitle(state, page) ?? t(page === "plugins" ? "pages.plugins" : page === "settings" ? "app.settings" : "app.newSession") };
    const slice = state.sessions[sessionId];
    const host = sessionHost(state, sessionId);
    return {
      ...row,
      title: [sessionTitle(state, sessionId), page && t("agent.title")].filter(Boolean).join(" · "),
      agent: slice ? sessionRuntimeLabel(state, sessionId) : "",
      place: host && { hostId: host.id, name: host.name, rest: ` / ${belongsTo(state, sessionId)}` },
    };
  });
}

function Mark({ row }: { row: Row }) {
  if (row.agent !== undefined) return <HarnessMark name={row.agent} className="size-icon-toolbar shrink-0 text-fg-muted" />;
  const Icon = row.page === "plugins" ? PuzzlePieceIcon : row.page === "settings" ? GearSixIcon : row.topic ? ChatPlusIcon : NotePencilIcon;
  return <Icon aria-hidden className="size-icon-toolbar shrink-0 text-fg-muted" />;
}

function History({ close }: { close(): void }) {
  useT();
  const [query, setQuery] = useState("");
  // 打开时取一次，选择途中不换位置。
  const [all] = useState(() => rowsOf(useApp.getState()));
  const rows = all.filter((row) => matches(query, `${row.title} ${row.place ? row.place.name + row.place.rest : ""}`));
  return (
    <Autocomplete.Root
      open inline items={rows} filter={null} autoHighlight="always" keepHighlight
      itemToStringValue={(row: Row) => row.title}
      value={query}
      onValueChange={(value, details) => { if (details.reason !== "item-press") setQuery(value); }}
    >
      <h2 className="px-4 pt-3.5 text-title font-semibold">{t("history.title")}</h2>
      <SearchField label={t("history.search")} placeholder={t("history.search")} />
      <SearchEmpty show={rows.length === 0} />
      <Autocomplete.List className={searchList}>
        {(row: Row) => (
          <Autocomplete.Item
            key={row.index} value={row} aria-current={row.current || undefined} className={searchItem}
            onClick={() => {
              close();
              visitAt(row.index);
            }}
          >
            <Mark row={row} />
            <span className="min-w-0 flex-1 truncate">{row.title}</span>
            {row.place && <Pill className="max-w-56 shrink-0"><HostPlace {...row.place} /></Pill>}
            <span className={cn("w-20 shrink-0 text-right text-meta", row.current ? "font-medium text-fg-muted" : "text-fg-subtle")}>
              {row.current ? t("history.current") : row.time}
            </span>
          </Autocomplete.Item>
        )}
      </Autocomplete.List>
      <SearchHints />
    </Autocomplete.Root>
  );
}

export function HistoryDialog() {
  useT();
  const open = useShell((state) => state.history);
  const setOpen = (history: boolean) => useShell.setState({ history });
  return (
    <SearchDialog label={t("history.title")} open={open} onOpenChange={setOpen}>
      <History close={() => setOpen(false)} />
    </SearchDialog>
  );
}
