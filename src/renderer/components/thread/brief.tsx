// 话题、交办这几种卡片共用的部分：圆图标加标题和一行说明，长文先收起，遗留问题单独一块。
import { CaretDownIcon, ClockIcon, WarningCircleIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { Markdown } from "./markdown";
import { blockClass } from "./row";
import { useExpanded } from "./scope";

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
  <span className="flex items-center gap-1 rounded-full bg-selected px-2 font-medium text-link"><ClockIcon aria-hidden className="size-icon-sm" />{children}</span>
);

/** 卡片的开头，children 是右侧的动作，放不下时换到下一行靠右。muted 用在已经被新的一次取代的卡片上。 */
export function BriefHead({ icon, title, note, muted = false, children }: {
  icon: ReactNode; title: string; note?: ReactNode; muted?: boolean; children?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span aria-hidden className={cn("grid size-button shrink-0 place-items-center rounded-full [&_svg]:size-icon-toolbar", muted ? "bg-field text-fg-subtle" : "bg-selected text-link")}>{icon}</span>
      <span className="min-w-0 flex-1 basis-36">
        <span className={cn("block truncate text-title", muted ? "text-fg-muted" : "text-fg")} title={title}>{title}</span>
        {note}
      </span>
      {children && <span className="ml-auto flex min-w-0 items-center gap-2">{children}</span>}
    </span>
  );
}

/** 按卡片最宽时每行约 48 个汉字估算行数，外文字母算半个。 */
const lineCount = (text: string) => text.split("\n").reduce((sum, line) =>
  sum + (line.trim() ? Math.ceil([...line].reduce((width, char) => width + (char.charCodeAt(0) > 0x2e7f ? 1 : 0.5), 0) / 48) : 0), 0);
/** 超过这么多行就先收起，收起后露出 6 行，见 .tn-clamp。 */
const LONG = 9;

/** Markdown 正文，长的先收起一部分。 */
export function LongText({ id, text }: { id: string; text: string }) {
  const t = useT();
  const [open, setOpen] = useExpanded(`${id}/text`);
  const long = lineCount(text) > LONG;
  return (
    <div>
      <Markdown id={id} text={text} className={cn(long && !open && "tn-clamp")} />
      {long && (
        <Button size="sm" variant="ghost" className="mt-1 -ml-3 text-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? "steps.collapse" : "brief.more")}<CaretDownIcon className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      )}
    </div>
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
