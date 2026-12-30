import { startAddProject } from "@/components/computers/directory-dialog";
import { FolderPlusIcon, PlugsIcon } from "@/components/ui/icons.gen";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import type { SidebarTasks } from "@/lib/sidebar-groups";
import { simulateDisconnect } from "@/state/actions";
import { useSidebarOpen } from "@/state/layout";
import { useShell, useShownHosts } from "@/state/shell";
import { canAddProject, isScratch, LOCAL_HOST, useApp } from "@/state/store";
import { Activity, useActivity } from "./activity";
import { Agents } from "./agents";
import { Foot } from "./foot";
import { Glide } from "./glide";
import { useNeeds, WatchBoards } from "./needs-you";
import { SessionList } from "./session-list";
import { TaskPreview } from "./task-preview";
import { SidebarTools } from "./toolbar";
import { useSidebarTasks } from "./use-tasks";

function MockFooter() {
  const t = useT();
  return (
    <div className="flex h-row items-center justify-between pr-0.5 pl-1">
      <Pill>{t("app.mock")}</Pill>
      <Tooltip content={t("app.simulateDisconnectTip")}>
        <Button variant="ghost" size="icon-sm" aria-label={t("app.simulateDisconnect")} onClick={() => simulateDisconnect()}><PlugsIcon /></Button>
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
    <div className="mb-3 flex flex-col gap-2 px-2 pt-1">
      <p className="text-ui text-fg-muted">{t("sidebar.noProjects")}</p>
      <Button variant="primary" onClick={() => startAddProject(LOCAL_HOST)}><FolderPlusIcon />{t("project.add")}</Button>
    </div>
  );
}

interface ViewProps {
  tasks: SidebarTasks;
  /** 需要用户处理的，Domo 自身的请求除外。 */
  needs: string[];
  /** 各 Domo 的任务面板里要用户决定的事。 */
  notes: Map<string, string | undefined>;
}

/** Domo 在最上面，两种视图的位置相同。 */
function Layout({ tasks, notes, places, children }: Omit<ViewProps, "needs"> & { places?: ReturnType<typeof useActivity>; children: ReactNode }) {
  return (
    <nav className="flex min-h-0 flex-1 flex-col">
      <div className="quiet-scroll min-h-0 flex-1 px-1 pb-2">
        <Glide>
          <Agents agents={tasks.agents} topics={tasks.topics} notes={notes} />
          <FirstProject />
          {children}
        </Glide>
      </div>
      <Foot later={tasks.later} earlier={places?.earlier} />
      <TaskPreview />
    </nav>
  );
}

function ActivityView({ tasks, needs, notes }: ViewProps) {
  const places = useActivity(tasks, needs);
  return <Layout tasks={tasks} notes={notes} places={places}><Activity tasks={tasks} places={places} /></Layout>;
}

function Tasks() {
  const activity = useShell((state) => state.activity);
  const tasks = useSidebarTasks();
  const { boards, rows } = useNeeds();
  const agents = new Set(tasks.agents.map(({ id }) => id));
  const needs = rows.filter(({ id, native }) => native || !agents.has(id)).map(({ id }) => id);
  const notes = new Map(rows.map(({ id, note }) => [id, note]));
  return (
    <>
      <WatchBoards agents={boards} />
      {activity ? <ActivityView tasks={tasks} needs={needs} notes={notes} />
        : <Layout tasks={tasks} notes={notes}><SessionList tasks={tasks} needs={needs} /></Layout>}
    </>
  );
}

/** 任务列表。收起时由外面的面板变窄盖住，宽度不变，内容不会重新折行。 */
export function Sidebar() {
  const mock = useApp((state) => state.mock);
  const open = useSidebarOpen();
  const sliding = useShell((state) => state.sliding && !state.dragging);
  return (
    <aside className={cn("flex w-[calc(var(--side)-53px)] shrink-0 flex-col", sliding && "transition-[visibility] duration-slow", !open && "invisible")}>
      <SidebarTools />
      <Tasks />
      {mock && <div className="shrink-0 border-t border-line-subtle px-2 py-1"><MockFooter /></div>}
    </aside>
  );
}
