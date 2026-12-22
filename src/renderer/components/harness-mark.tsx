import { Asterisk, Bot, Hexagon, Orbit, Pi, Triangle } from "lucide-react";

const marks: Record<string, typeof Bot> = { claude: Asterisk, codex: Hexagon, pi: Pi, agy: Triangle, grok: Orbit };

/** 助手的几何标记。name 是 harness 名，大小写不限，不认识的用通用图标。 */
export function HarnessMark({ name, className }: { name: string; className?: string }) {
  const Mark = marks[name.toLowerCase()] ?? Bot;
  return <Mark aria-hidden strokeWidth={2.25} className={className} />;
}
