// 侧栏的行：层级的缩进、标题行，以及悬停时换成按钮的行尾。
import { ChevronRight, Ellipsis } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Menu, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { cn } from "@/lib/cn";

/** 最外层的图标左缘。 */
export const X0 = 8;
/** 图标左缘到同行文字，也是下一层的缩进。 */
export const STEP = 22;
/** 没有图标的标题下面，内容缩进半层。 */
export const HALF = STEP / 2;

/** 14 的图标加上到文字的间距，正好一层。 */
export const iconSlot = "mr-2 flex w-3.5 shrink-0 items-center justify-center";
/** 行尾的说明和状态，出现按钮时让出位置。 */
export const rowEnd = "ml-2 flex shrink-0 items-center gap-1.5 text-[11.5px] font-normal text-fg-subtle tabular-nums";
export const yieldToActions = "group-data-actions/row:group-hover/row:hidden group-data-actions/row:group-has-focus-visible/row:hidden group-data-open/row:hidden";
export const rowActions = "absolute top-1/2 right-1.5 flex -translate-y-1/2 gap-0.5 opacity-0 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100 group-data-open/row:opacity-100";
export const rowAction = "flex size-5 items-center justify-center rounded-sm text-fg-muted outline-none hover:bg-selected hover:text-fg focus-visible:ring-2 focus-visible:ring-focus data-popup-open:bg-selected [&_svg]:size-3.5";

export const Chevron = ({ open, className }: { open: boolean; className?: string }) =>
  <ChevronRight aria-hidden className={cn("size-3 shrink-0 text-fg-subtle transition-[transform,opacity]", open && "rotate-90", className)} />;

const levels = {
  host: "h-8.5 text-[14.5px] font-semibold text-fg",
  group: "h-7.5 text-[13.5px] font-medium text-fg-muted group-hover/row:text-fg",
  project: "h-7.5 text-[13px] text-fg",
  foot: "h-7.5 text-[13px] text-fg-muted group-hover/row:text-fg",
  needs: "h-7.5 text-[13px] font-medium text-status-waiting",
};

/** 可以折叠的标题行。没有图标时箭头占图标的位置，一直显示；有图标时箭头跟在名字后面，悬停才显示。 */
export function HeadRow({ level, heading: Heading = "h3", x, open, onToggle, icon, name, label, note, title, after, end, actions, menu }: {
  level: keyof typeof levels; heading?: "h2" | "h3" | "h4"; x: number; open: boolean; onToggle(): void;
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
            <MenuTrigger aria-label={menu.label} className={rowAction}><Ellipsis /></MenuTrigger>
            <MenuPopup align="end">{menu.items}</MenuPopup>
          </Menu>
        )}
      </div>
    </div>
  );
}
