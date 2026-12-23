// 插件提供的整页，入口在最左图标栏。
import { useMemo } from "react";
import { TopBar } from "@/components/top-bar";
import { localized, t } from "@/i18n";
import { useApp, type AppState } from "@/state/store";
import { usePanels } from "@/state/panels";
import { PanelBody } from "./panel-body";

/** 带上电脑 ID，后退回来时仍在原来那台电脑上打开。 */
export const pageId = (hostId: string, pluginId: string, viewId: string) => `plugin:${hostId}/${pluginId}/${viewId}` as const;

/** 不是插件整页时返回 undefined。插件和视图的 ID 都不含斜杠。 */
export function parsePage(page: AppState["page"]) {
  const [, hostId, pluginId, viewId] = /^plugin:(.+)\/([^/]+)\/([^/]+)$/.exec(page ?? "") ?? [];
  return hostId && pluginId && viewId ? { hostId, pluginId, viewId } : undefined;
}

/** page 不是插件整页时返回 undefined。 */
export function pageTitle(state: AppState, page: AppState["page"]): string | undefined {
  const target = parsePage(page);
  if (!target) return;
  const view = state.hosts[target.hostId]?.plugins.find((plugin) => plugin.manifest.id === target.pluginId)
    ?.manifest.contributes.pages?.find((item) => item.id === target.viewId);
  return view ? localized(view.title) : t("panels.missing");
}

export function PluginPageView({ page }: { page: NonNullable<AppState["page"]> }) {
  const { hostId, pluginId, viewId } = parsePage(page)!;
  const title = useApp((state) => pageTitle(state, page));
  const state = usePanels(({ pages }) => pages[page]);
  const tab = useMemo(() => ({ id: page, pluginId, viewId, state }), [page, pluginId, viewId, state]);
  return (
    <section aria-label={title} className="flex min-h-0 flex-1 flex-col">
      <TopBar><h1 className="min-w-0 truncate text-[13px] font-medium">{title}</h1></TopBar>
      <div className="min-h-0 flex-1 border-t border-line">
        <PanelBody tab={tab} place={{ key: page, hostId }} find="pages" onUpdate={({ state: next }) => {
          if (next !== undefined) usePanels.setState(({ pages }) => ({ pages: { ...pages, [page]: next } }));
        }} />
      </div>
    </section>
  );
}
