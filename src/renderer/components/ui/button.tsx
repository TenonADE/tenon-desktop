import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-icon [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-accent text-accent-fg hover:opacity-90",
        secondary: "bg-field text-fg hover:bg-[color-mix(in_srgb,var(--tn-surface-field),var(--tn-text-primary)_7%)]",
        // 灰底卡片里的次要按钮。
        raised: "bg-raised text-fg shadow-1 hover:bg-[color-mix(in_srgb,var(--tn-surface-raised),var(--tn-text-primary)_7%)]",
        ghost: "text-fg-muted hover:bg-hover hover:text-fg",
        danger: "bg-status-error-solid text-white hover:opacity-90",
      },
      size: {
        sm: "h-button-sm px-3 text-meta",
        md: "h-button px-4 text-ui",
        icon: "size-7",
        "icon-sm": "size-6",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
