// 侧栏底部固定的几项，不随列表滚动。
import { AlarmClock } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import type { TaskNode } from "@/lib/sidebar-groups";
import { whenText } from "@/lib/snooze";
import { toggleFoot, useShell } from "@/state/shell";
import { useApp } from "@/state/store";
import { ArchivedTasks } from "./archived-tasks";
import { Fold } from "./fold";
import { Glide } from "./glide";
import { HALF, HeadRow, X0 } from "./row";
import { TaskItem } from "./task-item";

/** 向上展开的一项：列表接在标题下面，最高占侧栏一半，在里面滚动。没有内容时不显示。 */
function FootItem({ item, icon, name, nodes, renderRow }: {
  item: Parameters<typeof toggleFoot>[0]; icon: ReactNode; name: string; nodes: TaskNode[]; renderRow(node: TaskNode): ReactNode;
}) {
  const open = useShell((state) => state.foot === item);
  if (!nodes.length) return null;
  return (
    <section aria-label={name}>
      <Glide><HeadRow level="foot" x={X0} open={open} onToggle={() => toggleFoot(item)} icon={icon} name={name} end={nodes.length} /></Glide>
      <div className="quiet-scroll max-h-[calc(50vh-60px)]">
        <Glide><Fold open={open} nodes={nodes} renderKept={renderRow}><ul className="pb-1">{nodes.map(renderRow)}</ul></Fold></Glide>
      </div>
    </section>
  );
}

/** 行尾写提醒时间。 */
function LaterRow({ node }: { node: TaskNode }) {
  useT();
  const note = useApp((state) => whenText(state.sessions[node.id]!.session!.snoozedUntil ?? 0, state.now));
  return <TaskItem node={node} x={X0 + HALF} note={note} time={false} />;
}

function Later({ nodes }: { nodes: TaskNode[] }) {
  const t = useT();
  return (
    <FootItem
      item="later" icon={<AlarmClock aria-hidden className="size-3.5" />} name={t("snooze.title")} nodes={nodes}
      renderRow={(node) => <LaterRow key={node.id} node={node} />}
    />
  );
}

export function Foot({ later }: { later: TaskNode[] }) {
  return (
    <div className="mx-2 shrink-0 border-t border-line pt-1.5 pb-2">
      <Later nodes={later} />
      <ArchivedTasks />
    </div>
  );
}
