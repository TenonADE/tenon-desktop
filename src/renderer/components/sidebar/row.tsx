// 侧栏的行：层级的缩进、标题行，以及悬停时换成按钮的行尾。
import { CaretRightIcon, DotsThreeIcon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { Menu, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { cn } from "@/lib/cn";

// 位置都是 CSS 长度，随字号换档。
/** 最外层的图标左缘，外面另有 4 的边距。 */
export const X0 = "8px";
/** 两行的行里名字的左缘，下级的图标和它对齐。 */
export const TALL_X = `calc(${X0} + var(--tn-size-avatar) + 10px)`;
/** 往里缩进几层。一层是图标左缘到同行文字；没有图标的标题下面，内容缩进半层。 */
export const indent = (x: string, levels = 1) => `calc(${x} + ${levels} * var(--tn-size-indent))`;

/** 图标加上到文字的间距，正好一层。 */
export const iconSlot = "mr-[calc(var(--tn-size-indent)-var(--tn-size-icon))] flex w-icon shrink-0 items-center justify-center";
/** 行尾的说明和状态，出现按钮时让出位置。 */
export const rowEnd = "ml-2 flex shrink-0 items-center gap-1.5 text-meta font-normal text-fg-subtle tabular-nums";
export const yieldToActions = "group-data-actions/row:group-hover/row:hidden group-data-actions/row:group-has-focus-visible/row:hidden group-data-open/row:hidden";
export const rowActions = "absolute top-1/2 right-1.5 flex -translate-y-1/2 gap-0.5 opacity-0 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100 group-data-open/row:opacity-100";
export const rowAction = "flex size-5 items-center justify-center rounded-sm text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus data-popup-open:bg-hover [&_svg]:size-icon";

export const Chevron = ({ open, className }: { open: boolean; className?: string }) =>
  <CaretRightIcon aria-hidden className={cn("size-icon-sm shrink-0 text-fg-subtle transition-[transform,opacity]", open && "rotate-90", className)} />;

const levels = {
  host: "h-[calc(var(--tn-size-row)+4px)] text-title font-semibold text-fg",
  group: "h-row text-ui font-medium text-fg-muted group-hover/row:text-fg",
  project: "h-row text-ui text-fg",
  foot: "h-row text-ui text-fg-muted group-hover/row:text-fg",
  needs: "h-row text-ui font-medium text-status-waiting",
};

/** 可以折叠的标题行。没有图标时箭头占图标的位置，一直显示；有图标时箭头跟在名字后面，悬停才显示。 */
export function HeadRow({ level, heading: Heading = "h3", x, open, onToggle, icon, name, label, note, title, after, end, actions, menu }: {
  level: keyof typeof levels; heading?: "h2" | "h3" | "h4"; x: string; open: boolean; onToggle(): void;
  icon?: ReactNode; name: string;
  /** 和名字不同的读屏名称和说明。 */
  label?: string; note?: string;
  title?: string;
  /** 紧跟在名字后面。 */
  after?: ReactNode;
  end?: ReactNode;
  actions?: ReactNode;
  menu?: { label: string; items: ReactNode };
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      data-row data-actions={!!(actions || menu) || undefined} data-open={menuOpen || undefined} className="group/row relative mb-px rounded-md data-open:bg-hover"
      onContextMenu={(event) => {
        if (!menu) return;
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <Heading className="font-normal">
        <button
          type="button" aria-label={label ?? name} aria-description={note} aria-expanded={open} title={title} onClick={onToggle} style={{ paddingLeft: x }}
          className={cn(
            "flex w-full items-center rounded-md pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset",
            "group-data-actions/row:group-hover/row:pr-14 group-data-actions/row:group-has-focus-visible/row:pr-14 group-data-open/row:pr-14",
            levels[level],
          )}
        >
          <span className={iconSlot}>{icon ?? <Chevron open={open} />}</span>
          <span className="min-w-0 truncate">{name}</span>
          {after}
          {icon && <Chevron open={open} className="ml-1.5 opacity-0 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100" />}
          <span className="flex-1" />
          {end && <span className={cn(rowEnd, yieldToActions)}>{end}</span>}
        </button>
      </Heading>
      <div className={rowActions}>
        {actions}
        {menu && (
          <Menu open={menuOpen} onOpenChange={setMenuOpen}>
            <MenuTrigger aria-label={menu.label} className={rowAction}><DotsThreeIcon /></MenuTrigger>
            <MenuPopup align="end">{menu.items}</MenuPopup>
          </Menu>
        )}
      </div>
    </div>
  );
}
