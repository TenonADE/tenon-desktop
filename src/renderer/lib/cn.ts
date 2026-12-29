import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// index.css 里自定义的字号和尺寸，登记后才能和同类的类名互相覆盖。
const merge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["page", "title", "body", "ui", "steps", "meta", "code", "micro"],
      spacing: ["row", "row-tall", "avatar", "icon", "icon-sm", "icon-toolbar", "icon-nav", "glyph", "glyph-computer", "glyph-small", "indent", "button", "button-sm"],
      shadow: ["1", "2"],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
