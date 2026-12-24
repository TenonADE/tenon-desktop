import { FolderPlus, Unplug } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { SidebarTasks, TaskBlocks } from "@/lib/sidebar-groups";
import { pickProject, simulateDisconnect } from "@/state/actions";
import { useShell, useShownHosts, useSidebarOpen } from "@/state/shell";
import { canAddProject, isScratch, LOCAL_HOST, useApp } from "@/state/store";
import { Activity, useActivity } from "./activity";
import { Foot } from "./foot";
import { Glide } from "./glide";
import { SessionList } from "./session-list";
import { TaskPreview } from "./task-preview";
import { SidebarTools } from "./toolbar";
import { useSidebarTasks } from "./use-tasks";

function MockFooter() {
  const t = useT();
  return (
    <div className="flex h-7.5 items-center justify-between pr-0.5 pl-1">
      <Pill>{t("app.mock")}</Pill>
      <Tooltip content={t("app.simulateDisconnectTip")}>
        <Button variant="ghost" size="icon-sm" aria-label={t("app.simulateDisconnect")} onClick={() => simulateDisconnect()}><Unplug /></Button>
      </Tooltip>
    </div>
  );
}

/** 显示的电脑上一个项目都没有时，给出明显的入口。 */
function FirstProject() {
  const t = useT();
  const shown = useShownHosts();
  const show = useApp((state) => shown.includes(LOCAL_HOST) && canAddProject(state) && !shown.some((id) => state.hosts[id]?.projects.some((project) => !isScratch(project))));
  if (!show) return null;
  return (
    <div className="mb-3 flex flex-col gap-2 px-2">
      <p className="text-[12.5px] text-fg-muted">{t("sidebar.noProjects")}</p>
      <Button variant="primary" onClick={() => void pickProject()}><FolderPlus />{t("project.add")}</Button>
    </div>
  );
}

function Layout({ tasks, earlier, children }: { tasks: SidebarTasks; earlier?: TaskBlocks; children: ReactNode }) {
  return (
    <nav className="flex min-h-0 flex-1 flex-col">
      <div className="quiet-scroll min-h-0 flex-1 px-2 pb-2">
        <Glide>
          <FirstProject />
          {children}
        </Glide>
      </div>
      <Foot later={tasks.later} earlier={earlier} />
      <TaskPreview />
    </nav>
  );
}

function ActivityView({ tasks }: { tasks: SidebarTasks }) {
  const activity = useActivity(tasks);
  return <Layout tasks={tasks} earlier={activity.places.earlier}><Activity tasks={tasks} {...activity} /></Layout>;
}

function Tasks() {
  const activity = useShell((state) => state.activity);
  const tasks = useSidebarTasks();
  return activity ? <ActivityView tasks={tasks} /> : <Layout tasks={tasks}><SessionList {...tasks} /></Layout>;
}

/** 任务列表。收起时向左滑到图标栏下面，宽度不变，内容不会重新折行。 */
export function Sidebar() {
  const mock = useApp((state) => state.mock);
  const open = useSidebarOpen();
  const sliding = useShell((state) => state.sliding && !state.dragging);
  return (
    <aside
      className={cn(
        "flex w-[calc(var(--side)-52px)] shrink-0 flex-col",
        sliding && "transition-[margin-left,visibility] duration-slow",
        !open && "invisible -ml-[calc(var(--side)-52px)]",
      )}
    >
      <SidebarTools />
      <Tasks />
      {mock && <div className="mx-2 shrink-0 border-t border-line py-2"><MockFooter /></div>}
    </aside>
  );
}
