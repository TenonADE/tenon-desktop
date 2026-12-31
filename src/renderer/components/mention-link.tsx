import { cn } from "@/lib/cn";

/** 保留正文的字号与换行，选中文字时不跳转。没有可见位置的引用单列在下方。 */
export function MentionLink({ label, name = label, hint, start, hidden, open }: {
  label: string; name?: string; hint?: string; start?: number; hidden?: boolean; open?: () => void;
}) {
  if (start === undefined) return (
    <button type="button" title={hint} disabled={!open} onClick={open}
      className="block max-w-full truncate rounded-sm bg-hover px-2 text-left text-meta text-link enabled:hover:underline">
      {name}
    </button>
  );
  return <span data-reference={start} role="button" tabIndex={hidden || !open ? -1 : 0}
    aria-hidden={hidden || undefined} aria-disabled={!open || undefined} aria-label={name} title={hint}
    className={cn("rounded-sm box-decoration-clone text-link", open && "cursor-pointer hover:bg-hover focus-visible:bg-hover")}
    onClick={() => { if (window.getSelection()?.isCollapsed !== false) open?.(); }}
    onKeyDown={event => {
      if (open && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        open();
      }
    }}>{label}</span>;
}
