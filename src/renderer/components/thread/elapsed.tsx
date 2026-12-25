import { useEffect, useState } from "react";
import { elapsedText } from "@/lib/steps";

/** 从 since 起每秒更新的用时，不到 from 毫秒时不显示。 */
export function Elapsed({ since, from = 0 }: { since: number; from?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // 对准满秒的时刻，同时走的几个用时不会互相矛盾。
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(() => { setNow(Date.now()); next(); }, 1000 - ((Date.now() - since) % 1000));
    };
    next();
    return () => clearTimeout(timer);
  }, [since]);
  return now - since < from ? null : <span className="shrink-0 tabular-nums">{elapsedText(now - since)}</span>;
}
