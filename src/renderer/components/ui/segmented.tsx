import { cn } from "@/lib/cn";

/** 分段选择，一排里选一个。 */
export function Segmented<T extends string>({ label, options, value, disabled, wide, onChange }: {
  label: string; options: readonly { value: T; label: string }[]; value: T | undefined; disabled?: boolean;
  /** 占满一行，各段等宽。 */
  wide?: boolean;
  /** 点已选中的也会触发。 */
  onChange(value: T): void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex shrink-0 rounded-full bg-field p-0.75", wide && "w-full")}>
      {options.map((option) => (
        <button
          key={option.value} type="button" role="radio" aria-checked={value === option.value} disabled={disabled} onClick={() => onChange(option.value)}
          className={cn(
            "h-6.5 rounded-full px-3.5 text-ui font-medium whitespace-nowrap text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60",
            wide && "flex-1", value === option.value && "bg-raised font-semibold text-fg shadow-1 dark:bg-selected",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
