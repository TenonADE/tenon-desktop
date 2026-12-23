// 原生视图：列表、详情和表单。内容由插件给出，桌面端用自己的组件显示，不执行插件代码。
import type { PluginAction, PluginInfo, PluginLink, PluginViewContent, PluginViewItem } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { ActionButton, ActionForm } from "@/components/plugins/action-form";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { localized, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { loadPluginView, watchPluginView } from "@/state/actions";
import { viewKey, type ViewRef } from "@/state/connections";
import { openerFor, openTarget } from "@/state/panels";
import { useApp } from "@/state/store";
import { PanelIcon } from "./panel-icon";
import { PanelNote } from "./panel-note";

const TONE: Record<NonNullable<PluginViewItem["tone"]>, string> = {
  waiting: "bg-status-waiting", running: "bg-status-running", success: "bg-status-success", error: "bg-status-error",
};

type Scope = { hostId: string; view: ViewRef; actions: PluginAction[] };

const canOpen = (link: PluginLink | undefined) => (state: ReturnType<typeof useApp.getState>) =>
  !!link && (link.type === "session" || link.type === "url" || !!openerFor(state, link.type));

/** 没有字段的动作直接是按钮，有字段的点开后就地填写。 */
function Actions({ ids, itemId, scope: { hostId, view, actions } }: { ids: string[] | undefined; itemId?: string; scope: Scope }) {
  const [open, setOpen] = useState<string>();
  const shown = ids?.flatMap((id) => actions.find((action) => action.id === id) ?? []) ?? [];
  if (!shown.length) return null;
  const target = { ...view, itemId };
  const form = shown.find((action) => action.id === open);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-1.5">
        {shown.map((action) => action.fields.length ? (
          <Button key={action.id} size="sm" aria-expanded={open === action.id} onClick={() => setOpen(open === action.id ? undefined : action.id)}>
            {localized(action.title)}
          </Button>
        ) : <ActionButton key={action.id} hostId={hostId} target={target} action={action} />)}
      </div>
      {form && <ActionForm key={form.id} hostId={hostId} target={target} action={form} />}
    </div>
  );
}

function Item({ item, scope }: { item: PluginViewItem; scope: Scope }) {
  const { hostId } = scope;
  const { link } = item;
  const openable = useApp(canOpen(link));
  const body = (
    <>
      {item.tone ? <span className={cn("mx-1 mt-1.5 size-1.5 shrink-0 rounded-full", TONE[item.tone])} />
        : item.icon && <PanelIcon name={item.icon} className="mt-[3px] size-3.5 shrink-0 text-fg-subtle" />}
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] wrap-break-word text-fg">{localized(item.title)}</span>
        {item.detail !== undefined && <span className="selectable block text-xs wrap-break-word whitespace-pre-wrap text-fg-muted">{localized(item.detail)}</span>}
      </span>
    </>
  );
  const row = "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left";
  return (
    <li className="border-line-subtle py-1 not-last:border-b">
      {openable
        ? <button type="button" className={cn(row, "outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus")} onClick={() => openTarget(link!, hostId)}>{body}</button>
        : <div className={row}>{body}</div>}
      {!!item.actions?.length && <div className="px-2 pb-1.5 pl-7.5"><Actions ids={item.actions} itemId={item.id} scope={scope} /></div>}
    </li>
  );
}

function Value({ text, link, hostId }: { text: string; link?: PluginLink; hostId: string }) {
  const openable = useApp(canOpen(link));
  return openable
    ? <button type="button" className="text-left wrap-break-word text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus" onClick={() => openTarget(link!, hostId)}>{text}</button>
    : <span className="selectable wrap-break-word whitespace-pre-wrap">{text}</span>;
}

function Content({ content, title, scope }: { content: PluginViewContent; title: string; scope: Scope }) {
  const t = useT();
  switch (content.type) {
    case "list":
      return (
        <>
          <Actions ids={content.actions} scope={scope} />
          {content.items.length
            ? <ul aria-label={title}>{content.items.map((item) => <Item key={item.id} item={item} scope={scope} />)}</ul>
            : <p className="px-2 py-1.5 text-xs text-fg-subtle">{content.empty === undefined ? t("panels.empty") : localized(content.empty)}</p>}
        </>
      );
    case "detail":
      return (
        <>
          {content.text !== undefined && <p className="selectable text-[13px] whitespace-pre-wrap text-fg-body">{localized(content.text)}</p>}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
            {content.fields.map((field, at) => (
              <div key={at} className="contents">
                <dt className="text-fg-muted">{localized(field.label)}</dt>
                <dd className="text-fg"><Value text={localized(field.value)} link={field.link} hostId={scope.hostId} /></dd>
              </div>
            ))}
          </dl>
          <Actions ids={content.actions} scope={scope} />
        </>
      );
    case "form": {
      const { hostId, view, actions } = scope;
      const action = actions.find((item) => item.id === content.actionId);
      return (
        <>
          {content.text !== undefined && <p className="selectable text-[13px] whitespace-pre-wrap text-fg-body">{localized(content.text)}</p>}
          {action && <ActionForm key={JSON.stringify(content.values)} hostId={hostId} target={view} action={action} initial={content.values} />}
        </>
      );
    }
  }
}

/** compact 用在任务概览里：没读到内容时不占地方。 */
export function NativeView({ hostId, plugin, view, title, compact }: {
  hostId: string; plugin: PluginInfo; view: ViewRef; title: string; compact?: boolean;
}) {
  const t = useT();
  const { pluginId, viewId, sessionId, projectId } = view;
  const key = viewKey(view);
  const state = useApp((app) => app.hosts[hostId]?.pluginViews[key]);
  useEffect(() => watchPluginView(hostId, { pluginId, viewId, sessionId, projectId }), [hostId, pluginId, viewId, sessionId, projectId]);
  const error = state?.error ?? (plugin.status === "failed" ? plugin.error : undefined);
  if (error !== undefined) {
    return compact ? <p className="px-2 py-1 text-xs text-status-error">{error}</p> : (
      <PanelNote title={t("panels.failed", { name: localized(plugin.manifest.name) })} detail={error}>
        <Button onClick={() => void loadPluginView(hostId, view, true)}>{t("common.retry")}</Button>
      </PanelNote>
    );
  }
  if (!state?.content) return compact ? null : <PanelNote title={t("panels.starting")} icon={<Spinner />} />;
  return (
    <div className={compact ? "" : "quiet-scroll flex h-full flex-col gap-3 overflow-y-auto p-3"}>
      <Content content={state.content} title={title} scope={{ hostId, view, actions: plugin.manifest.contributes.actions ?? [] }} />
    </div>
  );
}
