import { cn } from "@/lib/cn";
import type { Icon } from "./icons.gen";
import { Tooltip } from "./tooltip";

/** 分段选择，一排里选一个。 */
export function Segmented<T extends string>({ label, options, value, disabled, wide, onChange }: {
  label: string; options: readonly { value: T; label: string; icon?: Icon }[]; value: T; disabled?: boolean;
  /** 占满一行，各段等宽。 */
  wide?: boolean;
  /** 点已选中的也会触发。 */
  onChange(value: T): void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex shrink-0 rounded-full bg-field p-0.75", wide && "w-full")}>
      {options.map(({ value: item, label: name, icon: Icon }) => {
        const selected = value === item;
        const button = (
          <button
            key={item} type="button" role="radio" aria-checked={selected} aria-label={Icon && name} disabled={disabled} onClick={() => onChange(item)}
            className={cn(
              "h-6.5 rounded-full px-3.5 text-ui font-medium whitespace-nowrap text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60",
              wide && "flex-1", selected && "bg-raised font-semibold text-fg shadow-1 dark:bg-selected",
              Icon && "flex w-9 items-center justify-center px-0", Icon && selected && "text-link hover:text-link",
            )}
          >
            {Icon ? <Icon aria-hidden weight={selected ? "fill" : "regular"} className="size-icon-toolbar" /> : name}
          </button>
        );
        return Icon ? <Tooltip key={item} content={name} side="bottom">{button}</Tooltip> : button;
      })}
    </div>
  );
}
