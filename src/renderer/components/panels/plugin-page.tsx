// 插件提供的整页，入口在最左图标栏。
import { panelCapabilities } from "@tenonade/protocol/panel";
import { useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { HostPicker } from "@/components/computers/host-picker";
import { PageHeading, TopBar, pageColumn } from "@/components/top-bar";
import { localized, t } from "@/i18n";
import { cn } from "@/lib/cn";
import { setPage } from "@/state/actions";
import { chooseHost, pickPageHost, useShownHosts } from "@/state/shell";
import { LOCAL_HOST, pageId, parsePage, useApp, type AppState } from "@/state/store";
import { usePanels } from "@/state/panels";
import { PanelBody } from "./panel-body";

/** 整页在清单里的声明，插件已经不在时返回 undefined。 */
export function pageView(state: AppState, page: AppState["page"]) {
  const target = parsePage(page);
  return target && state.hosts[target.hostId]?.plugins.find((plugin) => plugin.manifest.id === target.pluginId)
    ?.manifest.contributes.pages?.find((item) => item.id === target.viewId);
}

/** page 不是插件整页时返回 undefined。 */
export function pageTitle(state: AppState, page: AppState["page"]): string | undefined {
  if (page === "workbench") return t("workbench.title");
  if (!parsePage(page)) return;
  const view = pageView(state, page);
  return view ? localized(view.title) : t("panels.missing");
}

/** 勾选显示的电脑里，哪些启用了这个整页。 */
const pageHostIds = (state: AppState, shown: string[], pluginId: string, viewId: string): string[] => shown
  .filter((hostId) => state.hosts[hostId]?.plugins.some(({ enabled, manifest }) => enabled && manifest.id === pluginId && manifest.contributes.pages?.some(({ id }) => id === viewId)));

/** 由本机内置网页汇总。取消勾选本机只关闭它的数据通道。 */
function multiHostPage(state: AppState, pluginId: string, viewId: string) {
  return state.hosts.local.plugins.some(({ builtin, manifest }) => builtin && manifest.id === pluginId &&
    manifest.contributes.pages?.some((view) => view.id === viewId && panelCapabilities(view.entry).multiHost));
}

/** 图标栏列出的整页。几台电脑都有的只列一个。picked 是各整页选过的电脑。 */
export function pluginPages(state: AppState, shown: string[], picked: Record<string, string>) {
  const keys = new Set(shown.flatMap((id) => (state.hosts[id]?.plugins ?? []).filter(({ enabled }) => enabled)
    .flatMap(({ manifest }) => (manifest.contributes.pages ?? []).map((view) => `${manifest.id}/${view.id}`))));
  for (const { enabled, builtin, manifest } of state.hosts.local.plugins) {
    if (enabled && builtin) for (const view of manifest.contributes.pages ?? []) {
      if (panelCapabilities(view.entry).multiHost) keys.add(`${manifest.id}/${view.id}`);
    }
  }
  return [...keys].map((key) => {
    const [pluginId, viewId] = key.split("/") as [string, string];
    if (multiHostPage(state, pluginId, viewId)) return pageId(LOCAL_HOST, pluginId, viewId);
    return pageId(chooseHost(state.hosts, pageHostIds(state, shown, pluginId, viewId), picked[key])!, pluginId, viewId);
  });
}

export function PluginPageView({ page }: { page: NonNullable<AppState["page"]> }) {
  const { hostId, pluginId, viewId } = parsePage(page)!;
  const title = useApp((state) => pageTitle(state, page));
  const native = useApp((state) => pageView(state, page)?.kind === "native");
  const shown = useShownHosts();
  const multi = useApp((state) => multiHostPage(state, pluginId, viewId));
  const ids = useApp(useShallow((state) => pageHostIds(state, shown, pluginId, viewId)));
  // 正在看的电脑被取消勾选时换到还能看的，没有别的就留在原地。
  const other = useApp((state) => {
    if (multi) return hostId === LOCAL_HOST ? undefined : LOCAL_HOST;
    if (!shown.includes(hostId)) return chooseHost(state.hosts, ids, undefined);
  });
  useEffect(() => { if (other) setPage(pageId(other, pluginId, viewId)); }, [other, pluginId, viewId]);
  const state = usePanels(({ pages }) => pages[page]);
  const tab = useMemo(() => ({ id: page, pluginId, viewId, state }), [page, pluginId, viewId, state]);
  return (
    <section aria-label={title} className="@container flex min-h-0 flex-1 flex-col">
      <TopBar hostId={hostId} />
      <PageHeading title={title} as="h1" width="max-w-[1040px]">
        {!multi && <HostPicker ids={ids} value={hostId} onChange={(id) => {
          pickPageHost(`${pluginId}/${viewId}`, id);
          setPage(pageId(id, pluginId, viewId));
        }} />}
      </PageHeading>
      <div className={cn("min-h-0 flex-1", native && [pageColumn, "max-w-[1040px]"])}>
        <PanelBody multiHost={multi && hostId === LOCAL_HOST} tab={tab} place={{ key: page, hostId }} find="pages" onUpdate={({ state: next }) => {
          if (next !== undefined) usePanels.setState(({ pages }) => ({ pages: { ...pages, [page]: next } }));
        }} />
      </div>
    </section>
  );
}
