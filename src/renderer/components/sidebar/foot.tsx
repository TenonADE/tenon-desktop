// 侧栏底部固定的几项，不随列表滚动。
import { AlarmClock, Clock } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import { membersOf, type TaskBlocks, type TaskNode } from "@/lib/sidebar-groups";
import { whenText } from "@/lib/snooze";
import { toggleFoot, useShell } from "@/state/shell";
import { useApp } from "@/state/store";
import { Blocks, BriefTask } from "./activity";
import { ArchivedTasks } from "./archived-tasks";
import { Fold } from "./fold";
import { Glide } from "./glide";
import { HALF, HeadRow, X0 } from "./row";
import { TaskItem } from "./task-item";

/** 向上展开的一项：列表接在标题下面，最高占侧栏一半，在里面滚动。nodes 是里面的全部对话，没有时不显示。 */
function FootItem({ item, icon, name, nodes, renderKept, children }: {
  item: Parameters<typeof toggleFoot>[0]; icon: ReactNode; name: string; nodes: TaskNode[]; renderKept(node: TaskNode, top: boolean): ReactNode; children: ReactNode;
}) {
  const open = useShell((state) => state.foot === item);
  if (!nodes.length) return null;
  return (
    <section aria-label={name}>
      <Glide><HeadRow level="foot" x={X0} open={open} onToggle={() => toggleFoot(item)} icon={icon} name={name} end={nodes.length} /></Glide>
      <div className="quiet-scroll max-h-[calc(50vh-60px)]">
        <Glide><Fold open={open} nodes={nodes} renderKept={renderKept}><div className="pb-1">{children}</div></Fold></Glide>
      </div>
    </section>
  );
}

/** 行尾写提醒时间。 */
function LaterRow({ node, organize }: { node: TaskNode; organize?: boolean }) {
  useT();
  const note = useApp((state) => whenText(state.sessions[node.id]!.session!.snoozedUntil ?? 0, state.now));
  return <TaskItem node={node} x={X0 + HALF} note={note} time={false} organize={organize} />;
}

/** earlier 只在活动视图里有。 */
export function Foot({ later, earlier }: { later: TaskNode[]; earlier?: TaskBlocks }) {
  const t = useT();
  return (
    <div className="mx-2 shrink-0 border-t border-line pt-1.5 pb-2">
      <FootItem
        item="later" icon={<AlarmClock aria-hidden className="size-3.5" />} name={t("snooze.title")} nodes={later}
        renderKept={(node, top) => <LaterRow node={node} organize={top} />}
      >
        <ul>{later.map((node) => <LaterRow key={node.id} node={node} />)}</ul>
      </FootItem>
      {earlier && (
        <FootItem
          item="earlier" icon={<Clock aria-hidden className="size-3.5" />} name={t("activity.earlier")} nodes={membersOf(earlier)}
          renderKept={(node, top) => <BriefTask node={node} organize={top} time />}
        >
          <Blocks blocks={earlier} renderRow={(props) => <BriefTask key={props.node.id} {...props} time />} />
        </FootItem>
      )}
      <ArchivedTasks />
    </div>
  );
}
