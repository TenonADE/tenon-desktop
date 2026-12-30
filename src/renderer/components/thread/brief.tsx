// 话题、交办、交接这几种卡片共用的部分：圆图标加标题和一行说明，带过来的内容默认收起，长文先收起，遗留问题单独一块。
import { Collapsible } from "@base-ui/react/collapsible";
import type { ContextSection, TopicTask } from "@tenonade/protocol";
import { CaretDownIcon, ClockIcon, WarningCircleIcon } from "@/components/ui/icons.gen";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { lineCount } from "@/lib/text";
import { compact } from "@/lib/usage";
import { pluginName, sessionHost, useApp } from "@/state/store";
import { Markdown } from "./markdown";
import { blockClass, cardClass } from "./row";
import { Fold, useExpanded } from "./scope";
import { ScrollBox } from "./scroll-box";
import { preClass, Section } from "./sections";

/** 一行说明，各段之间用点隔开，没有内容的段不显示。点在每段前面，折到行首的那个移到框外裁掉。 */
export function Note({ parts, className }: { parts: ReactNode[]; className?: string }) {
  return (
    <span className={cn("block min-w-0 overflow-hidden text-meta text-fg-subtle", className)}>
      <span className="-ml-3 flex flex-wrap items-center">
        {parts.filter(Boolean).map((part, at) => (
          <span key={at} className="relative min-w-0 pl-3 before:absolute before:left-1 before:content-['·']">{part}</span>
        ))}
      </span>
    </span>
  );
}

/** 说明里还没送到的一段。 */
export const PendingTag = ({ children }: { children: string }) => (
  <span className="flex items-center gap-1 rounded-full bg-field px-2 font-medium text-fg-muted"><ClockIcon aria-hidden className="size-icon-sm" />{children}</span>
);

/** 卡片的开头，children 是右侧的动作，放不下时换到下一行靠右。muted 用在已经被新的一次取代的卡片上。 */
export function BriefHead({ icon, title, note, muted = false, children }: {
  icon: ReactNode; title: string; note?: ReactNode; muted?: boolean; children?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span aria-hidden className={cn("grid size-button shrink-0 place-items-center rounded-full [&_svg]:size-icon-toolbar", muted ? "bg-field text-fg-subtle" : "bg-tint text-link")}>{icon}</span>
      <span className="min-w-0 flex-1 basis-36">
        <span className={cn("block truncate text-title", muted ? "text-fg-muted" : "text-fg")} title={title}>{title}</span>
        {note}
      </span>
      {children && <span className="ml-auto flex min-w-0 items-center gap-2">{children}</span>}
    </span>
  );
}

/** Tenon 带过来给人看的内容：来源、一行说明、跳转按钮，正文默认收起。inTurn 表示嵌在一轮的卡片里。 */
export function BriefCard({ id, label, inTurn = false, action, children, ...head }: {
  id: string; label: string; icon: ReactNode; title: string; note?: ReactNode; muted?: boolean; inTurn?: boolean; action?: ReactNode; children?: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useExpanded(id);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} render={<section data-reveal={id} aria-label={label} className={cn(inTurn && cardClass, inTurn && "p-3")} />}>
      <BriefHead {...head}>
        {action}
        {children && (
          <Collapsible.Trigger render={<Button size="icon" variant="ghost" aria-label={t(open ? "steps.collapse" : "brief.show")} />}>
            <CaretDownIcon className={cn("transition-transform", open && "rotate-180")} />
          </Collapsible.Trigger>
        )}
      </BriefHead>
      <Fold><div className="space-y-3 pt-3">{children}</div></Fold>
    </Collapsible.Root>
  );
}

function Carried({ section, sessionId }: { section: ContextSection; sessionId: string }) {
  const t = useT();
  const { kind, pluginId, count, omitted, estimatedTokens, text, error } = section;
  const plugin = useApp((state) => pluginId && pluginName(sessionHost(state, sessionId)?.plugins ?? [], pluginId));
  const parts = [
    kind === "plugin" ? plugin : t(`carried.${kind}`),
    ...(error ? [t("carried.missing")] : [
      t("carried.count", { count }), t("carried.tokens", { tokens: compact(estimatedTokens) }),
      omitted > 0 && t("carried.omitted", { count: omitted }),
    ]),
  ];
  return (
    <Section label={parts.filter(Boolean).join(" · ")} copy={text}>
      {text && (
        <div className="mt-1 overflow-hidden rounded-md bg-field in-[.tn-sub]:rounded-sm">
          <ScrollBox as="pre" className={cn(preClass, "px-3 py-2 font-sans")}>{text}</ScrollBox>
        </div>
      )}
    </Section>
  );
}

/** 这一段有正文，或能说明没取到。 */
export const hasContent = ({ text, error }: ContextSection) => !!(text || error);

/** 带给 Agent 的内容，按类别分段。卡片和发送前的预览共用。 */
export function ContextSections({ sections, sessionId }: { sections: readonly ContextSection[]; sessionId: string }) {
  return (
    <div className="space-y-3 rounded-md bg-code-surface px-3 py-2 in-[.tn-sub]:p-0">
      {sections.filter(hasContent).map((section, at) => <Carried key={at} section={section} sessionId={sessionId} />)}
    </div>
  );
}

/** 超过这么多行就先收起，收起后露出 6 行，见 .tn-clamp。 */
const LONG = 9;

export function TextToggle({ open, onClick }: { open: boolean; onClick(): void }) {
  const t = useT();
  return (
    <Button size="sm" variant="ghost" className="mt-1 -ml-3 text-link" aria-expanded={open} onClick={onClick}>
      {t(open ? "steps.collapse" : "brief.more")}<CaretDownIcon className={cn("transition-transform", open && "rotate-180")} />
    </Button>
  );
}

/** Markdown 正文，长的先收起一部分。 */
export function LongText({ id, text }: { id: string; text: string }) {
  const [open, setOpen] = useExpanded(`${id}/text`);
  const long = lineCount(text) > LONG;
  return (
    <div>
      <Markdown id={id} text={text} className={cn(long && !open && "tn-clamp")} />
      {long && <TextToggle open={open} onClick={() => setOpen(!open)} />}
    </div>
  );
}

/** 话题交回后还要做的事，已经记进 Domo 的任务。 */
export function NextTasks({ tasks }: { tasks?: readonly TopicTask[] | undefined }) {
  const t = useT();
  if (!tasks?.length) return null;
  return (
    <section aria-label={t("result.tasks")} className={cn(blockClass, "selectable bg-hover text-ui")}>
      <p className="font-medium text-fg">{t("result.tasks")} <span className="text-meta text-fg-subtle tabular-nums">{tasks.length}</span></p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-fg-body marker:text-fg-subtle">
        {tasks.map(({ title, request, decision }, at) => (
          <li key={at} className="wrap-break-word">
            <span className="font-medium text-fg">{title}</span> {request}
            {decision && <span className="block text-status-waiting">{t("result.decision")}: {decision}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 还没解决的问题，没有就不显示。 */
export function OpenIssues({ issues }: { issues?: readonly string[] | undefined }) {
  const t = useT();
  if (!issues?.length) return null;
  return (
    <section aria-label={t("result.openIssues")} className={cn(blockClass, "selectable bg-hover text-ui")}>
      <p className="flex items-center gap-2 font-medium text-fg">
        <WarningCircleIcon aria-hidden className="size-icon shrink-0 text-fg-subtle" />{t("result.openIssues")}
        <span className="text-meta text-fg-subtle tabular-nums">{issues.length}</span>
      </p>
      <ul className="mt-1 list-disc space-y-1 pl-8 text-fg-body marker:text-fg-subtle">
        {issues.map((issue, at) => <li key={at} className="wrap-break-word">{issue}</li>)}
      </ul>
    </section>
  );
}
