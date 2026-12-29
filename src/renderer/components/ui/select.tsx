// 自定义下拉选择器，替换原生 <select>，保持键盘导航与无障碍角色。
import { Select as BaseSelect } from "@base-ui/react/select";
import { CaretUpDownIcon, CheckIcon } from "@/components/ui/icons.gen";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  render?: ReactNode;
  disabled?: boolean;
}

export function Select<T extends string>({
  id,
  label,
  value,
  options,
  placeholder,
  disabled,
  className,
  align = "end",
  trigger,
  finalFocus,
  onChange,
}: {
  id?: string;
  label: string;
  value: T | undefined;
  options: readonly SelectOption<T>[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  align?: "start" | "center" | "end";
  /** 自定义触发器内部内容（用于侧栏电脑选择器等带图标场景）。 */
  trigger?: ReactNode;
  finalFocus?: ComponentProps<typeof BaseSelect.Popup>["finalFocus"];
  onChange(value: T): void;
}) {
  const current = options.find((item) => item.value === value);
  return (
    <BaseSelect.Root
      value={value ?? null}
      disabled={disabled}
      modal={false}
      onValueChange={(next) => { if (next !== null) onChange(next as T); }}
    >
      <BaseSelect.Trigger
        id={id}
        aria-label={label}
        data-value={value ?? ""}
        className={cn(
          "inline-flex h-button max-w-full min-w-0 shrink-0 items-center justify-between gap-2 rounded-md bg-field px-3 text-left text-ui text-fg outline-none transition-colors select-none hover:bg-[color-mix(in_srgb,var(--tn-surface-field),var(--tn-text-primary)_5%)] focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-45",
          className,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {trigger ?? current?.render ?? <span className={cn("truncate", !current && "text-fg-subtle")}>{current?.label ?? placeholder}</span>}
        </span>
        <BaseSelect.Icon className="flex shrink-0 text-fg-muted">
          <CaretUpDownIcon aria-hidden className="size-icon" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner align={align} alignItemWithTrigger={false} sideOffset={4} className="z-50 outline-none">
          <BaseSelect.Popup finalFocus={finalFocus} className="max-h-(--available-height) max-w-(--available-width) min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-xl border border-line-strong bg-popover p-1 text-ui shadow-popover outline-none transition-[opacity,transform] duration-150 data-[ending-style]:duration-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            <BaseSelect.List>
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  className="flex h-button cursor-default items-center gap-2 rounded-md px-2 pr-6 outline-none select-none data-[disabled]:opacity-45 data-[highlighted]:bg-hover"
                >
                  <span className="flex size-icon shrink-0 items-center justify-center">
                    <BaseSelect.ItemIndicator>
                      <CheckIcon aria-hidden className="size-icon text-link" />
                    </BaseSelect.ItemIndicator>
                  </span>
                  <BaseSelect.ItemText className="flex min-w-0 flex-1 items-center gap-2">
                    {option.render ?? <span className="truncate">{option.label}</span>}
                  </BaseSelect.ItemText>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
