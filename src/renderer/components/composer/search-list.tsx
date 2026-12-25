import { CheckIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { Fragment, useEffect, useId, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

export interface SearchItem {
  id: string;
  name: string;
  detail?: string;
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
  const shown = items.filter((item) => (item.name + "\n" + (item.detail ?? "")).toLowerCase().includes(needle));
  const [index, setIndex] = useState(() => Math.max(0, items.findIndex((item) => item.id === value)));
  const current = Math.min(index, shown.length - 1);

  useEffect(() => {
    document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, current]);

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
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line-subtle px-3">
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
      <div id={listId} role="listbox" aria-label={label} className="min-h-0 flex-1 overflow-y-auto p-1">
        {shown.map((item, at) => (
          <Fragment key={item.id}>
            {item.group && item.group !== shown[at - 1]?.group && <div role="presentation" className="px-2 pt-2.5 pb-1 text-meta text-fg-subtle">{item.group}</div>}
            <button
              id={`${listId}-${at}`} type="button" role="option" tabIndex={-1} aria-selected={item.id === value}
              onMouseDown={(event) => event.preventDefault()} onMouseMove={() => setIndex(at)} onClick={() => onPick(item.id)}
              className={cn("flex min-h-button w-full items-center gap-2 rounded-md px-2 py-1 text-left", at === current && "bg-hover text-fg")}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.name}</span>
                {item.detail && <span className="block truncate text-meta text-fg-subtle">{item.detail}</span>}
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
