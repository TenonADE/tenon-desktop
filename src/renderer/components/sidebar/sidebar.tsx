import { FolderPlus, MonitorUp, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Tooltip } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { pickProject, simulateDisconnect } from "@/state/actions";
import { useShell } from "@/state/shell";
import { canAddProject, isScratch, useApp } from "@/state/store";
import { AllTasks } from "./all-tasks";
import { ArchivedTasks } from "./archived-tasks";
import { NeedsYou } from "./needs-you";
import { SessionList } from "./session-list";
import { TaskPreview } from "./task-preview";
import { SidebarTools } from "./toolbar";
import { useGlide } from "./use-glide";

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

/** 所有电脑上一个项目都没有时，给出明显的入口。 */
function FirstProject() {
  const t = useT();
  const show = useApp((state) => canAddProject(state) && !Object.values(state.hosts).some((host) => host.projects.some((project) => !isScratch(project))));
  if (!show) return null;
  return (
    <div className="mb-3 flex flex-col gap-2 px-2">
      <p className="text-[12.5px] text-fg-muted">{t("sidebar.noProjects")}</p>
      <Button variant="primary" onClick={() => void pickProject()}><FolderPlus />{t("project.add")}</Button>
    </div>
  );
}

function Tasks() {
  const allTasks = useShell((state) => state.allTasks);
  const { glide, handlers } = useGlide();
  return (
    <nav className="relative mx-2 pb-3" {...handlers}>
      <div ref={glide} aria-hidden className="glide pointer-events-none absolute inset-x-0 top-0 rounded-md bg-hover" />
      <FirstProject />
      {allTasks ? <AllTasks /> : <><NeedsYou foldable /><SessionList /></>}
      <ArchivedTasks />
      <TaskPreview />
    </nav>
  );
}

function AddComputer() {
  const t = useT();
  return (
    <button
      type="button" onClick={() => useShell.setState({ addingHost: true })}
      className="flex h-7.5 w-full items-center gap-2 rounded-md px-1.5 text-left text-fg-body outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
    >
      <MonitorUp aria-hidden className="size-4 shrink-0" /><span className="truncate">{t("host.add")}</span>
    </button>
  );
}

/** 任务列表。收起时向左滑到图标栏下面，宽度不变，内容不会重新折行。 */
export function Sidebar() {
  const mock = useApp((state) => state.mock);
  const open = useShell((state) => state.open);
  const dragging = useShell((state) => state.dragging);
  return (
    <aside
      className={cn(
        "flex w-[calc(var(--side)-52px)] shrink-0 flex-col",
        !dragging && "transition-[margin-left,visibility] duration-slow",
        !open && "invisible -ml-[calc(var(--side)-52px)]",
      )}
    >
      <SidebarTools />
      <div className="quiet-scroll min-h-0 flex-1"><Tasks /></div>
      <div className="mx-2 shrink-0 border-t border-line py-2"><AddComputer />{mock && <MockFooter />}</div>
    </aside>
  );
}
