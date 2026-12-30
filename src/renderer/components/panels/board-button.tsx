import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { CaretRightIcon } from "@/components/ui/icons.gen";
import { Tooltip } from "@/components/ui/tooltip";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { watchPluginView } from "@/state/actions";
import { togglePanels, useLayout } from "@/state/layout";
import { boardOf, listContent, openPanel, usePlace, usePlaceState, useViewBadge, type PanelOption } from "@/state/panels";
import { useApp } from "@/state/store";
import { clickable, line } from "../composer/background-bar";
import { PanelIcon } from "./panel-icon";

/** 任务面板正开着。 */
function useShown(pluginId: string, viewId: string) {
  const { tabs, active } = usePlaceState(usePlace().key);
  const open = useLayout((layout) => layout.panel !== "hidden");
  return open && tabs.some((tab) => tab.id === active && tab.pluginId === pluginId && tab.viewId === viewId);
}

function Board({ hostId, sessionId, board: { plugin, panel } }: { hostId: string; sessionId: string; board: PanelOption }) {
  const t = useT();
  const pluginId = plugin.manifest.id;
  const viewId = panel.id;
  // 面板没打开时也要知道有几件在等。
  useEffect(() => watchPluginView(hostId, { pluginId, viewId, sessionId }), [hostId, pluginId, viewId, sessionId]);
  const count = useViewBadge(hostId, { pluginId, viewId, sessionId });
  const shown = useShown(pluginId, viewId);
  const title = localized(panel.title);
  return (
    <Tooltip content={title} side="bottom">
      <Button
        variant="ghost" size="sm" className="px-2" aria-expanded={shown} aria-label={count ? t("panels.waiting", { title, count }) : title}
        onClick={() => shown ? togglePanels() : openPanel(pluginId, viewId)}
      >
        <PanelIcon name={panel.icon} />
        {count && <span className="text-status-waiting tabular-nums">{count}</span>}
      </Button>
    </Tooltip>
  );
}

/** 总管标题栏里的按钮，开合它的任务面板，标出等你决定的数量。 */
export function BoardButton({ sessionId }: { sessionId: string }) {
  const { hostId } = usePlace();
  const plugin = useApp((state) => boardOf(state, sessionId)?.plugin);
  const panel = plugin?.manifest.contributes.panels?.[0];
  return plugin && panel ? <Board key={sessionId} hostId={hostId} sessionId={sessionId} board={{ plugin, panel }} /> : null;
}

function Unstarted({ hostId, sessionId, board: { plugin, panel } }: { hostId: string; sessionId: string; board: PanelOption }) {
  const t = useT();
  const pluginId = plugin.manifest.id;
  const viewId = panel.id;
  const count = useApp((state) => listContent(state, hostId, { pluginId, viewId, sessionId })?.items.filter((item) => item.group === "todo").length);
  const shown = useShown(pluginId, viewId);
  if (!count || shown) return null;
  return (
    <button type="button" className={cn(line, clickable, "w-full")} onClick={() => openPanel(pluginId, viewId)}>
      <PanelIcon name={panel.icon} className="size-icon shrink-0" />
      {t("domo.unstarted", { count })}
      <CaretRightIcon className="ml-auto size-icon shrink-0" />
    </button>
  );
}

/** 输入框托盘顶上的一行，和后台任务同样式：Domo 记下但没开始的有几件，点开任务面板。面板开着时不重复。 */
export function UnstartedBar({ sessionId }: { sessionId: string }) {
  const { hostId } = usePlace();
  const board = useApp(useShallow((state) => boardOf(state, sessionId)));
  return board ? <Unstarted hostId={hostId} sessionId={sessionId} board={board} /> : null;
}
