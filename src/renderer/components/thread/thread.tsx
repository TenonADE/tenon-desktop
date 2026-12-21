import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type { SessionItem } from "@tenonade/protocol";
import { ArrowDown } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { groupTimeline, type ThreadItem } from "@/lib/group-timeline";
import { useApp, useSlice } from "@/state/store";
import { ThreadRow } from "./registry";
import { useT } from "@/i18n";

const NO_ITEMS: SessionItem[] = [];

/** 消息流：虚拟列表，默认贴底；往上翻后出现“跳到最新”。断线时保留内容并置灰，审批、回答等操作一律禁用。 */
export function Thread({ sessionId }: { sessionId: string }) {
  const t = useT();
  const entries = useSlice(sessionId, (slice) => slice.items) ?? NO_ITEMS;
  const online = useApp((state) => state.connection.status === "open");
  const items = useMemo(() => groupTimeline(entries), [entries]);
  const list = useRef<LegendListRef>(null);
  const [atEnd, setAtEnd] = useState(true);

  return (
    <div className={cn("relative min-h-0 flex-1 transition-opacity", !online && "opacity-60")} aria-disabled={!online}>
      <fieldset disabled={!online} className="contents">
      <LegendList<ThreadItem>
        key={sessionId}
        ref={list}
        data={items}
        extraData={sessionId}
        keyExtractor={(item) => item.id}
        getItemType={(item) => item.type}
        renderItem={({ item }) => (
          <div className="mx-auto w-full max-w-3xl px-6">
            <ThreadRow item={item} sessionId={sessionId} />
          </div>
        )}
        estimatedItemSize={56}
        alignItemsAtEnd
        initialScrollAtEnd
        maintainScrollAtEnd
        maintainVisibleContentPosition
        onScroll={() => setAtEnd(list.current?.getState().isAtEnd ?? true)}
        style={{ height: "100%" }}
        contentContainerStyle={{ paddingTop: 16, paddingBottom: 16 }}
      />
      </fieldset>
      {!atEnd && (
        <Button
          size="sm"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
          onClick={() => void list.current?.scrollToEnd({ animated: true })}
        >
          <ArrowDown />
          {t("thread.jumpToLatest")}
        </Button>
      )}
    </div>
  );
}
