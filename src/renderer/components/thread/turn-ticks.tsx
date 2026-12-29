// 正文左侧的轮次刻度：每次用户说话一条，悬停列出内容，点一下跳过去。
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n";

const OPEN_MS = 150;
const CLOSE_MS = 220;

export interface TurnMark {
  id: string;
  text: string;
}

export function TurnTicks({ turns, current, onJump }: { turns: TurnMark[]; current: number; onJump(id: string): void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [near, setNear] = useState<number>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ticks = useRef<HTMLDivElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setOpen(false);
      setNear(undefined);
    }, CLOSE_MS);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
    }
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = Math.min(turns.length - 1, Math.max(0, (near ?? current) + by));
    ticks.current?.querySelectorAll("button")[next]?.focus();
  };

  return (
    <nav
      aria-label={t("steps.turns")} className="tn-ticks" data-hover={near !== undefined || undefined}
      onMouseEnter={() => show(OPEN_MS)} onMouseLeave={hide} onKeyDown={onKeyDown}
      onFocus={() => show(0)} onBlur={hide}
    >
      <div ref={ticks} className="flex max-h-full flex-col">
        {turns.map((turn, at) => (
          <button
            key={turn.id} type="button" aria-label={turn.text} aria-current={at === current || undefined}
            tabIndex={at === current ? 0 : -1}
            data-near={near === undefined ? undefined : Math.min(3, Math.abs(near - at))}
            onMouseEnter={() => setNear(at)} onFocus={() => setNear(at)} onClick={() => onJump(turn.id)}
          />
        ))}
      </div>
      {open && (
        <ul className="tn-ticks-list rounded-xl border border-line-strong bg-popover p-1 text-ui text-fg-body shadow-popover">
          {turns.map((turn, at) => (
            <li key={turn.id}>
              <button
                type="button" tabIndex={-1} onMouseEnter={() => setNear(at)} onClick={() => onJump(turn.id)}
                className={cn("flex h-button w-full items-center rounded-md px-2 text-left", at === near && "bg-hover text-fg")}
              >
                <span className="truncate">{turn.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
