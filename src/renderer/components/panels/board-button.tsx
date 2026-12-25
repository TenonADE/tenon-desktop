import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { localized, useT } from "@/i18n";
import { watchPluginView } from "@/state/actions";
import { togglePanels, useLayout } from "@/state/layout";
import { boardOf, openPanel, usePlace, usePlaceState, useViewBadge, type PanelOption } from "@/state/panels";
import { useApp } from "@/state/store";
import { PanelIcon } from "./panel-icon";

function Board({ hostId, sessionId, board: { plugin, panel } }: { hostId: string; sessionId: string; board: PanelOption }) {
  const t = useT();
  const pluginId = plugin.manifest.id;
  const viewId = panel.id;
  // 面板没打开时也要知道有几件在等。
  useEffect(() => watchPluginView(hostId, { pluginId, viewId, sessionId }), [hostId, pluginId, viewId, sessionId]);
  const count = useViewBadge(hostId, { pluginId, viewId, sessionId });
  const { tabs, active } = usePlaceState(usePlace().key);
  const open = useLayout((layout) => layout.panel !== "hidden");
  const shown = open && tabs.some((tab) => tab.id === active && tab.pluginId === pluginId && tab.viewId === viewId);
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
