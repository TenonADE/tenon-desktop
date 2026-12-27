// 设置页的“状态”分类：列出 App 的所有特殊画面，点一下直达。文字只有中文。
import { CheckIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { SettingsGroup } from "@/components/settings/group";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { STATE_GROUPS } from "..";
import { allStates, clearSeen, enterState, registerStates, seenStates } from "./run";
import { LIST_KEY } from "./storage";

if (import.meta.env.VITE_DESIGN) registerStates(STATE_GROUPS);

export function StatesPage() {
  const [seen, setSeen] = useState(seenStates);
  const [query, setQuery] = useState("");
  // 从浮条回来时停在刚看的那个。
  const [last] = useState(() => sessionStorage.getItem(LIST_KEY));
  useEffect(() => {
    if (!last) return;
    sessionStorage.removeItem(LIST_KEY);
    document.querySelector(`[data-state="${last}"]`)?.scrollIntoView({ block: "center" });
  }, [last]);

  const words = query.trim().toLowerCase().split(/\s+/);
  const groups = STATE_GROUPS
    .map(({ title, states }) => ({ title, states: states.filter((state) => words.every((word) => `${title} ${state.title} ${state.look ?? ""} ${state.id}`.toLowerCase().includes(word))) }))
    .filter(({ states }) => states.length);
  const all = allStates();
  return (
    <>
      <p className="mb-3 text-meta text-fg-muted">
        点一个就直达那个画面，数据都是临时的，退出后恢复你自己的。底部的浮条可以拖开或收起；在“显示”菜单里也能换上一个、下一个。
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <input type="search" aria-label="搜索状态" placeholder="搜页面、名称或画面" value={query} onChange={(event) => setQuery(event.target.value)} className={cn(fieldClass, "h-button min-w-48 flex-1")} />
        <span role="status" className="text-meta text-fg-muted">共 {all.length} 个，看过 {all.filter(({ id }) => seen.has(id)).length} 个</span>
        <Button size="sm" disabled={!seen.size} onClick={() => { clearSeen(); setSeen(new Set()); }}>清除标记</Button>
      </div>
      {groups.map(({ title, states }) => (
        <SettingsGroup key={title} title={`${title}（${states.length}）`} flush>
          <ul className="flex flex-col">
            {states.map(({ id, title: name, look }) => (
              <li key={id} data-state={id} className="border-line-subtle not-first:border-t">
                <button
                  type="button" onClick={() => void enterState(id)}
                  className={cn("flex min-h-row w-full items-center gap-3 px-4 py-2 text-left outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset", id === last && "bg-selected")}
                >
                  <span className="w-44 shrink-0 text-ui text-fg">{name}</span>
                  <span className="min-w-0 flex-1 text-meta text-fg-muted">{look}</span>
                  {seen.has(id) && <CheckIcon aria-label="看过" className="size-icon shrink-0 text-fg-subtle" />}
                </button>
              </li>
            ))}
          </ul>
        </SettingsGroup>
      ))}
      {!groups.length && <p className="text-ui text-fg-muted">没有匹配的状态</p>}
    </>
  );
}
