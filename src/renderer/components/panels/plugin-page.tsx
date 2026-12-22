// 插件提供的整页，入口在最左图标栏。
import { useMemo } from "react";
import { TopBar } from "@/components/top-bar";
import { localized } from "@/i18n";
import { usePlace } from "@/state/panels";
import { composerHost, useApp, type AppState } from "@/state/store";
import { PanelBody } from "./panel-body";

export const pageId = (pluginId: string, viewId: string) => `plugin:${pluginId}/${viewId}` as const;

/** page 不是插件整页时返回 undefined。 */
export function pageTitle(state: AppState, page: AppState["page"]): string | undefined {
  for (const { manifest } of composerHost(state).plugins) {
    const view = manifest.contributes.pages?.find((item) => pageId(manifest.id, item.id) === page);
    if (view) return localized(view.title);
  }
}

export function PluginPageView({ page }: { page: string }) {
  const { hostId } = usePlace();
  const [pluginId, viewId] = page.slice("plugin:".length).split("/") as [string, string];
  const title = useApp((state) => pageTitle(state, pageId(pluginId, viewId)));
  const tab = useMemo(() => ({ id: page, pluginId, viewId }), [page, pluginId, viewId]);
  return (
    <section aria-label={title} className="flex min-h-0 flex-1 flex-col">
      <TopBar><h1 className="min-w-0 truncate text-[13px] font-medium">{title}</h1></TopBar>
      <div className="min-h-0 flex-1 border-t border-line">
        <PanelBody tab={tab} place={{ key: page, hostId }} find="pages" onUpdate={() => {}} />
      </div>
    </section>
  );
}
