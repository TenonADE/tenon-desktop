import { PenSquare, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { selectSession, simulateDisconnect } from "@/state/actions";
import { runtimeLabel, useApp } from "@/state/store";
import { Composer } from "./composer";
import { ConnectionBanner } from "./connection-banner";
import { HostSwitcher } from "./sidebar/host-switcher";
import { SessionList } from "./sidebar/session-list";
import { DelegatedFrom } from "./thread/delegation-entries";
import { Thread } from "./thread/thread";
import { TurnStatus } from "./thread/turn-status";

const isMac = window.tenon?.platform === "darwin";

function Sidebar() {
  const mock = useApp((state) => state.mock);
  const drafting = useApp((state) => state.selectedId === null);
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-line-subtle bg-sidebar">
      <div className={cn("drag flex h-11 shrink-0 items-center justify-end gap-1 px-2", isMac && "pl-20")}>
        <Tooltip content="新会话" side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="新会话"
            className={cn("no-drag", drafting && "bg-hover text-fg")}
            onClick={() => selectSession(null)}
          >
            <PenSquare />
          </Button>
        </Tooltip>
      </div>
      {!mock && <HostSwitcher />}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SessionList />
      </div>
      {mock && (
        <div className="flex items-center gap-2 border-t border-line-subtle px-3 py-2">
          <Pill>模拟 daemon</Pill>
          <Tooltip content="模拟断线，检查重连与补推">
            <Button variant="ghost" size="icon-sm" aria-label="模拟断线" onClick={simulateDisconnect}>
              <Unplug />
            </Button>
          </Tooltip>
        </div>
      )}
    </aside>
  );
}

function Header() {
  const selectedId = useApp((state) => state.selectedId);
  const title = useApp((state) => (selectedId ? state.sessions[selectedId]?.session?.title : undefined));
  const runtime = useApp((state) =>
    selectedId ? runtimeLabel(state.runtimes, state.sessions[selectedId]?.session?.runtimeId) : undefined,
  );
  return (
    <header className="drag flex h-11 shrink-0 items-center gap-2 border-b border-line-subtle px-4">
      <h1 className="min-w-0 truncate text-[13px] font-semibold">{selectedId ? title || "未命名会话" : "新会话"}</h1>
      {runtime && <Pill>{runtime}</Pill>}
    </header>
  );
}

function DraftEmpty() {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 text-center">
      <h2 className="text-base font-semibold">开始一个新会话</h2>
      <p className="text-fg-muted">在下方选择项目和 Runtime，然后输入第一条消息。</p>
    </div>
  );
}

export function AppShell() {
  const selectedId = useApp((state) => state.selectedId);
  const hostId = useApp((state) => state.host?.id);
  return (
    <div className="flex h-full">
      <Sidebar />
      <main key={hostId ?? "local"} className="flex min-w-0 flex-1 flex-col bg-app">
        <Header />
        <ConnectionBanner />
        {selectedId && <DelegatedFrom sessionId={selectedId} />}
        {selectedId ? <Thread sessionId={selectedId} /> : <DraftEmpty />}
        {selectedId && <TurnStatus sessionId={selectedId} />}
        <Composer />
      </main>
    </div>
  );
}
