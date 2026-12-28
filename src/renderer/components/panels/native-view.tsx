// 原生视图：列表、详情和表单。内容由插件给出，桌面端用自己的组件显示，不执行插件代码。
import type { PluginAction, PluginInfo, PluginLink, PluginViewContent, PluginViewGroup, PluginViewItem } from "@tenonade/protocol";
import { CaretRightIcon } from "@/components/ui/icons.gen";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ActionButton, ActionForm } from "@/components/plugins/action-form";
import { Button } from "@/components/ui/button";
import { HostPlace } from "@/components/ui/place-icons";
import { Spinner } from "@/components/ui/spinner";
import { localized, useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { cn } from "@/lib/cn";
import { isCoordinator } from "@/lib/plugins";
import { loadPluginView, watchPluginView } from "@/state/actions";
import { viewKey, type ViewRef } from "@/state/connections";
import { openerFor, openTarget } from "@/state/panels";
import { placeOf, useApp } from "@/state/store";
import { DomoTasks, isTaskBoard } from "./domo-tasks";
import { PanelIcon } from "./panel-icon";
import { PanelNote } from "./panel-note";

const TONE: Record<NonNullable<PluginViewItem["tone"]>, string> = {
  waiting: "bg-status-waiting", running: "bg-status-running", success: "bg-status-success", error: "bg-status-error",
};

const STATUS: typeof TONE = {
  waiting: "text-status-waiting", running: "text-fg-muted", success: "text-fg-subtle", error: "text-status-error",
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

/** 在哪台电脑、哪个项目、哪个 Agent，多久前更新。 */
function Meta({ item: { place, updatedAt }, hostId }: { item: PluginViewItem; hostId: string }) {
  useT();
  const now = useApp((state) => state.now);
  const [where, name, rest] = useApp(useShallow((state) => place ? placeOf(state, hostId, place) : []));
  return (
    <span className="mt-0.5 flex gap-2 text-meta text-fg-subtle">
      <HostPlace hostId={where} name={name ?? ""} rest={rest ?? ""} className="flex-1" />
      {updatedAt !== undefined && <time dateTime={new Date(updatedAt).toISOString()} className="shrink-0">{ago(updatedAt, now)}</time>}
    </span>
  );
}

function Item({ item, scope }: { item: PluginViewItem; scope: Scope }) {
  const { hostId } = scope;
  const { link, status, tone } = item;
  const openable = useApp(canOpen(link));
  const body = (
    <>
      {tone || status !== undefined ? <span className={cn("mx-1 mt-1.5 size-1.5 shrink-0 rounded-full", tone ? TONE[tone] : "bg-fg-subtle")} />
        : item.icon && <PanelIcon name={item.icon} className="mt-[3px] size-icon shrink-0 text-fg-subtle" />}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 text-ui wrap-break-word text-fg">{localized(item.title)}</span>
          {status !== undefined && <span className={cn("shrink-0 text-meta", tone ? STATUS[tone] : "text-fg-muted")}>{localized(status)}</span>}
        </span>
        {item.detail !== undefined && <span className="selectable block text-meta wrap-break-word whitespace-pre-wrap text-fg-muted">{localized(item.detail)}</span>}
        {(item.place || item.updatedAt !== undefined) && <Meta item={item} hostId={scope.hostId} />}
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

function Items({ items, label, scope }: { items: PluginViewItem[]; label: string; scope: Scope }) {
  return <ul aria-label={label}>{items.map((item) => <Item key={item.id} item={item} scope={scope} />)}</ul>;
}

function Group({ group, items, scope }: { group: PluginViewGroup; items: PluginViewItem[]; scope: Scope }) {
  const [open, setOpen] = useState(!group.collapsed);
  if (!items.length && group.empty === undefined) return null;
  const title = localized(group.title);
  const heading = <>{title}{items.length > 0 && <span className="font-normal text-fg-subtle tabular-nums">{items.length}</span>}</>;
  const row = "flex h-row w-full items-center gap-1.5 rounded-md px-2 text-meta font-medium text-fg-muted";
  return (
    <section aria-label={title}>
      <h3>
        {group.collapsed ? (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(row, "outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus")}>
            {heading}<CaretRightIcon aria-hidden className={cn("size-icon text-fg-subtle transition-transform", open && "rotate-90")} />
          </button>
        ) : <span className={row}>{heading}</span>}
      </h3>
      {open && (items.length ? <Items items={items} label={title} scope={scope} />
        : <p className="px-2 py-1.5 text-meta text-fg-subtle">{localized(group.empty!)}</p>)}
    </section>
  );
}

function Value({ text, link, hostId }: { text: string; link?: PluginLink; hostId: string }) {
  const openable = useApp(canOpen(link));
  return openable
    ? <button type="button" className="text-left wrap-break-word text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus" onClick={() => openTarget(link!, hostId)}>{text}</button>
    : <span className="selectable wrap-break-word whitespace-pre-wrap">{text}</span>;
}

function Content({ content, title, scope, board }: { content: PluginViewContent; title: string; scope: Scope; board: boolean }) {
  const t = useT();
  switch (content.type) {
    case "list": {
      const { items, groups = [] } = content;
      const { hostId, view: { sessionId } } = scope;
      if (board && sessionId && isTaskBoard(content)) return <DomoTasks content={content} hostId={hostId} sessionId={sessionId} />;
      const loose = items.filter((item) => !groups.some((group) => group.id === item.group));
      return (
        <>
          <Actions ids={content.actions} scope={scope} />
          {loose.length > 0 && <Items items={loose} label={title} scope={scope} />}
          {groups.map((group) => <Group key={group.id} group={group} items={items.filter((item) => item.group === group.id)} scope={scope} />)}
          {!items.length && !groups.length && <p className="px-2 py-1.5 text-meta text-fg-subtle">{content.empty === undefined ? t("panels.empty") : localized(content.empty)}</p>}
        </>
      );
    }
    case "detail":
      return (
        <>
          {content.text !== undefined && <p className="selectable text-ui whitespace-pre-wrap text-fg-body">{localized(content.text)}</p>}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-ui">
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
          {content.text !== undefined && <p className="selectable text-ui whitespace-pre-wrap text-fg-body">{localized(content.text)}</p>}
          {action && <ActionForm key={JSON.stringify(content.values)} hostId={hostId} target={view} action={action} initial={content.values} />}
        </>
      );
    }
  }
}

/** 协调插件的第一个面板是 Domo 的任务面板，见 boardOf。compact 用在任务概览里：没读到内容时不占地方。 */
export function NativeView({ hostId, plugin, view, title, compact, isPage }: {
  hostId: string; plugin: PluginInfo; view: ViewRef; title: string; compact?: boolean; isPage?: boolean;
}) {
  const t = useT();
  const { pluginId, viewId, sessionId, projectId } = view;
  const key = viewKey(view);
  const state = useApp((app) => app.hosts[hostId]?.pluginViews[key]);
  useEffect(() => watchPluginView(hostId, { pluginId, viewId, sessionId, projectId }), [hostId, pluginId, viewId, sessionId, projectId]);
  const board = !compact && isCoordinator(plugin) && plugin.manifest.contributes.panels?.[0]?.id === viewId;
  const error = state?.error ?? (plugin.status === "failed" ? plugin.error : undefined);
  if (error !== undefined) {
    return compact ? <p className="px-2 py-1 text-meta text-status-error">{error}</p> : (
      <PanelNote title={t("panels.failed", { name: localized(plugin.manifest.name) })} detail={error}>
        <Button onClick={() => void loadPluginView(hostId, view, true)}>{t("common.retry")}</Button>
      </PanelNote>
    );
  }
  if (!state?.content) return compact ? null : <PanelNote title={t("panels.starting")} icon={<Spinner />} />;
  return (
    <div className={cn(!compact && "quiet-scroll flex h-full flex-col gap-3 overflow-y-auto", !compact && (isPage ? "pb-8" : "p-3"))}>
      <Content board={board} content={state.content} title={title} scope={{ hostId, view, actions: plugin.manifest.contributes.actions ?? [] }} />
    </div>
  );
}
