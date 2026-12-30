import { CaretDownIcon, CaretUpIcon, GitBranchIcon } from "@/components/ui/icons.gen";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { throughPoint, type ForkItem } from "@/lib/group-timeline";
import { firstLine } from "@/lib/steps";
import { excerpt } from "@/lib/text";
import { loadEarlier, watchSession, openForkedFrom, retryLoad } from "@/state/actions";
import { useApp } from "@/state/store";
import { useForkedFrom } from "./rows";
import { useExpanded } from "./scope";

/** 分叉点：从哪个对话的哪条回复之后分出，点标题回到那里。继承的历史展开后显示在它上面。 */
export function ForkMark({ item, sessionId }: { item: ForkItem; sessionId: string }) {
  const t = useT();
  const from = useForkedFrom(sessionId)!;
  const hostId = useApp((state) => state.sessions[sessionId]!.hostId);
  const source = useApp((state) => state.sessions[from.sessionId]);
  const [open, setOpen] = useExpanded(item.id);
  // 原对话归档后不在列表里，要单独读取。
  useEffect(() => watchSession(from.sessionId, hostId), [from.sessionId, hostId]);
  const history = throughPoint(source?.items ?? [], from.at);
  const reply = history.findLast((entry) => entry.type === "agentMessage" && !!entry.text);
  const after = reply?.type === "agentMessage" && t("fork.after", { text: firstLine(excerpt(reply.text)) });
  const missing = !!source?.before && !history.length;
  useEffect(() => {
    if (missing && source?.stream === "live" && !source.loadingHistory && !source.historyFailed) void loadEarlier(from.sessionId);
  }, [missing, source, from.sessionId]);
  const failed = source?.stream === "failed" || (missing && source?.historyFailed);
  const loading = !failed && (source?.stream !== "live" || missing);
  const method = from.method === "native" ? t("fork.native") : t("fork.replay", { replayed: from.replayedTokens });
  return (
    <section aria-label={t("fork.label")} className="bg-card shadow-card mx-auto flex w-fit max-w-full items-center gap-3 rounded-lg px-3 py-2 text-meta text-fg-muted">
      <GitBranchIcon aria-hidden className="size-icon shrink-0" />
      <div className="min-w-0">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 font-medium text-fg">{t("fork.label")}</span>
          <button
            type="button" title={method} onClick={() => openForkedFrom(from, hostId, reply?.id)}
            className="min-w-0 truncate rounded-sm text-left text-fg-muted outline-none hover:text-fg hover:underline focus-visible:ring-2 focus-visible:ring-focus"
          >
            {source?.session?.title ? t("fork.from", { title: source.session.title }) : t("fork.unnamed")}
          </button>
        </div>
        {after && <p className="truncate" title={after}>{after}</p>}
        {failed && <p className="wrap-break-word text-status-error">{t("fork.failed", { reason: source.loadError ?? "" })}</p>}
      </div>
      {failed && <Button size="sm" variant="raised" onClick={() => source?.historyFailed ? void loadEarlier(from.sessionId) : retryLoad(from.sessionId)}>{t("blank.retry")}</Button>}
      {loading && <Spinner />}
      {!item.inHistory && history.length > 0 && (
        <Button size="sm" variant="raised" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? "fork.hide" : "fork.show")}
          {open ? <CaretUpIcon aria-hidden className="size-icon-sm" /> : <CaretDownIcon aria-hidden className="size-icon-sm" />}
        </Button>
      )}
    </section>
  );
}
