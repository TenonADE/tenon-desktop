// 稍后提醒的可选时间和显示。都按本机时区算。
import type { MessageKey } from "../../shared/i18n";
import { intlLocale } from "../i18n";

/** now 之后第 days 天的 hour 点整。 */
function dayAt(now: number, days: number, hour: number): number {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  return date.setHours(hour, 0, 0, 0);
}

/** 现在可选的提醒时间，已经过去的“今晚”不列。 */
export function snoozeChoices(now: number): { label: MessageKey; at: number }[] {
  return [
    { label: "snooze.hour" as const, at: now + 3_600_000 },
    { label: "snooze.tonight" as const, at: dayAt(now, 0, 20) },
    { label: "snooze.tomorrow" as const, at: dayAt(now, 1, 9) },
    { label: "snooze.monday" as const, at: dayAt(now, (8 - new Date(now).getDay()) % 7 || 7, 9) },
  ].filter(({ at }) => at > now);
}

/** 提醒时间，例如“20:00”“明天 09:00”“周一 09:00”，一周以后写日期。 */
export function whenText(at: number, now: number): string {
  const locale = intlLocale();
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  if (at < dayAt(now, 1, 0)) return time;
  const day = at < dayAt(now, 2, 0) ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(1, "day")
    : new Intl.DateTimeFormat(locale, at < dayAt(now, 7, 0) ? { weekday: "short" } : { month: "short", day: "numeric" }).format(at);
  return `${day} ${time}`;
}

/** 日期时间输入框的值，精确到分钟。 */
export function inputTime(at: number): string {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
