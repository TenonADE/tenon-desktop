import { CheckIcon, MagnifyingGlassIcon } from "@/components/ui/icons.gen";
import { Fragment, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

export interface SearchItem {
  id: string;
  name: string;
  detail?: string;
  /** 平时只显示名称，完整标识仍可以搜索和查看。 */
  searchId?: string;
  /** 同一组的相邻项上方显示一次组名。 */
  group?: string;
}

/** 可搜索的单选列表：焦点留在搜索框，上下键移动，回车选中。 */
export function SearchList({ items, value, label, placeholder, empty, onPick }: {
  items: SearchItem[];
  value: string | undefined;
  label: string;
  placeholder: string;
  empty: string;
  onPick(id: string): void;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = items.filter((item) => [item.name, item.detail, item.searchId].join("\n").toLowerCase().includes(needle));
  const [index, setIndex] = useState<number>();
  const current = Math.min(index ?? Math.max(0, shown.findIndex((item) => item.id === value)), shown.length - 1);
  const currentId = shown[current]?.id;
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (currentId === undefined) return;
    const viewport = list.current;
    const row = document.getElementById(`${listId}-${current}`);
    if (!viewport || !row) return;
    const view = viewport.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    // 只滚动列表。鼠标经过的行由 CSS 标记，不改变键盘位置。
    if (item.top < view.top) viewport.scrollTop += item.top - view.top;
    else if (item.bottom > view.bottom) viewport.scrollTop += item.bottom - view.bottom;
  }, [current, currentId, listId]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || shown.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((current + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      onPick(shown[current]!.id);
    }
  };

  return (
    <div className="group/search-list flex min-h-0 flex-1 flex-col">
      <div className="mx-2 mt-1 mb-1 flex h-button shrink-0 items-center gap-2 rounded-md bg-field px-2 focus-within:ring-2 focus-within:ring-focus">
        <MagnifyingGlassIcon className="size-icon text-fg-subtle" />
        <input
          role="combobox" aria-label={placeholder} aria-expanded aria-controls={listId}
          aria-activedescendant={shown.length ? `${listId}-${current}` : undefined}
          value={query} placeholder={placeholder} onKeyDown={onKeyDown}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          className="min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-subtle"
        />
      </div>
      <div ref={list} id={listId} role="listbox" aria-label={label} className="min-h-0 flex-1 overflow-y-auto p-1">
        {shown.map((item, at) => (
          <Fragment key={item.id}>
            {item.group && item.group !== shown[at - 1]?.group && <div role="presentation" className="px-2 pt-2.5 pb-1 text-meta text-fg-subtle">{item.group}</div>}
            <button
              id={`${listId}-${at}`} type="button" role="option" tabIndex={-1} aria-selected={item.id === value}
              title={item.searchId && `${item.name} · ${item.searchId}`}
              onMouseDown={(event) => event.preventDefault()} onClick={() => { setIndex(undefined); onPick(item.id); }}
              className={cn(
                "flex min-h-button w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-hover",
                item.id === value && "bg-selected text-fg hover:bg-selected",
                index !== undefined && at === current && "ring-focus ring-inset group-has-focus-visible/search-list:ring-1",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.name}</span>
                {item.detail && <span className="block wrap-break-word text-meta text-fg-muted">{item.detail}</span>}
              </span>
              {item.id === value && <CheckIcon className="size-icon shrink-0 text-link" />}
            </button>
          </Fragment>
        ))}
        {shown.length === 0 && <p className="p-2 text-meta text-fg-muted">{empty}</p>}
      </div>
    </div>
  );
}
