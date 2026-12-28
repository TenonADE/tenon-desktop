import { WarningCircleIcon } from "@/components/ui/icons.gen";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { retryLoad } from "@/state/actions";
import { sessionOnline, useApp, useSlice } from "@/state/store";

/** 消息流里什么都没有时说明原因：还没连上、正在加载、加载失败，或对话本来就是空的。 */
export function Blank({ sessionId }: { sessionId: string }) {
  const t = useT();
  const online = useApp((state) => sessionOnline(state, sessionId));
  const stream = useSlice(sessionId, (slice) => slice.stream);
  const error = useSlice(sessionId, (slice) => slice.loadError);
  const readOnly = useSlice(sessionId, (slice) => slice.session?.readOnly);
  if (stream === "failed") {
    return (
      <div className="pointer-events-none absolute inset-0 grid place-items-center px-8">
        <div role="alert" className="pointer-events-auto flex max-w-md flex-col items-center gap-3 rounded-lg bg-raised p-4 text-center text-ui text-fg-body shadow-card">
          <p className="flex items-center gap-2 font-semibold text-fg"><WarningCircleIcon aria-hidden className="size-icon shrink-0 text-status-error" />{t("blank.failed")}</p>
          <p className="selectable max-w-full text-meta wrap-break-word text-fg-muted">{error}</p>
          <Button onClick={() => retryLoad(sessionId)}>{t("blank.retry")}</Button>
        </div>
      </div>
    );
  }
  const loading = online && stream !== "live";
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center px-8">
      {/* 很快就能显示内容时不闪现。换了状态重新计时。 */}
      <p key={stream} role="status" className="bg-raised shadow-card flex min-h-button animate-[tn-appear_150ms_300ms_backwards] items-center gap-2 rounded-full px-4 text-ui text-fg-muted">
        {loading && <Spinner />}
        {t(!online ? "blank.offline" : loading ? "blank.loading" : readOnly ? "blank.emptyReadOnly" : "blank.empty")}
      </p>
    </div>
  );
}
