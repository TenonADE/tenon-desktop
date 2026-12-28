// 侧栏底部固定的几项，不随列表滚动。
import { AlarmIcon, ClockIcon, type Icon as IconType } from "@/components/ui/icons.gen";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import type { TaskNode } from "@/lib/sidebar-groups";
import { whenText } from "@/lib/snooze";
import { toggleFoot, useShell } from "@/state/shell";
import { useApp } from "@/state/store";
import { ArchivedTasks } from "./archived-tasks";
import { Fold } from "./fold";
import { Glide } from "./glide";
import { TallTask } from "./tall-task";

type Item = Parameters<typeof toggleFoot>[0];

export const footButton =
  "flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 px-1 whitespace-nowrap outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset aria-expanded:text-link [&_svg]:size-icon [&_svg]:shrink-0";

function FootButton({ item, icon: Icon, name, count }: { item: Item; icon: IconType; name: string; count: number }) {
  const open = useShell((state) => state.foot === item);
  return (
    <button type="button" aria-label={name} aria-expanded={open} onClick={() => toggleFoot(item)} className={footButton}>
      <Icon aria-hidden /><span className="truncate">{name}</span><span className="tabular-nums">{count}</span>
    </button>
  );
}

/** 时间写什么时候提醒。 */
function LaterTask({ node, organize }: { node: TaskNode; organize?: boolean }) {
  useT();
  const when = useApp((state) => whenText(state.sessions[node.id]!.session!.snoozedUntil ?? 0, state.now));
  return <TallTask node={node} when={when} organize={organize} />;
}

/** 点击后标题行上移，列表接在下面，最高占侧栏一半，在里面滚动。 */
function FootList({ item, name, nodes, row: Row }: { item: Item; name: string; nodes: TaskNode[]; row(props: { node: TaskNode; organize?: boolean }): ReactNode }) {
  const open = useShell((state) => state.foot === item);
  return (
    <section aria-label={name} className="quiet-scroll max-h-[calc(50vh-60px)] px-1">
      <Glide>
        <Fold open={open} nodes={nodes} renderKept={(node, top) => <Row node={node} organize={top} />}>
          <ul className="pb-1">{nodes.map((node) => <Row key={node.id} node={node} />)}</ul>
        </Fold>
      </Glide>
    </section>
  );
}

/** earlier 只在状态视图里有。没有内容的不显示。 */
export function Foot({ later, earlier = [] }: { later: TaskNode[]; earlier?: TaskNode[] }) {
  const t = useT();
  return (
    <div className="shrink-0 border-t border-line-subtle">
      <div className="flex text-meta text-fg-subtle">
        {later.length > 0 && <FootButton item="later" icon={AlarmIcon} name={t("snooze.title")} count={later.length} />}
        {earlier.length > 0 && <FootButton item="earlier" icon={ClockIcon} name={t("activity.earlier")} count={earlier.length} />}
        <ArchivedTasks />
      </div>
      {later.length > 0 && <FootList item="later" name={t("snooze.title")} nodes={later} row={LaterTask} />}
      {earlier.length > 0 && <FootList item="earlier" name={t("activity.earlier")} nodes={earlier} row={TallTask} />}
    </div>
  );
}
