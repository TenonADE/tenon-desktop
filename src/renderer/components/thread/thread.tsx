import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { ArrowDown } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { groupTimeline, type ThreadItem } from "@/lib/group-timeline";
import { useSlice } from "@/state/store";
import type { TimelineEntry } from "@/state/session-reducer";
import { ThreadRow } from "./registry";

const NO_ENTRIES: TimelineEntry[] = [];

/** 消息流：虚拟列表，默认贴底；往上翻后出现“跳到最新”。 */
export function Thread({ sessionId }: { sessionId: string }) {
  const entries = useSlice(sessionId, (slice) => slice.entries) ?? NO_ENTRIES;
  const items = useMemo(() => groupTimeline(entries), [entries]);
  const list = useRef<LegendListRef>(null);
  const [atEnd, setAtEnd] = useState(true);

  return (
    <div className="relative min-h-0 flex-1">
      <LegendList<ThreadItem>
        key={sessionId}
        ref={list}
        data={items}
        extraData={sessionId}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.kind}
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
      {!atEnd && (
        <Button
          size="sm"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
          onClick={() => void list.current?.scrollToEnd({ animated: true })}
        >
          <ArrowDown />
          跳到最新
        </Button>
      )}
    </div>
  );
}
