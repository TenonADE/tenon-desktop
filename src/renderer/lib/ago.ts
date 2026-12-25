import { intlLocale, t } from "../i18n";

/** 简短的相对时间，例如“5分钟前”。 */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t("history.justNow");
  const format = new Intl.RelativeTimeFormat(intlLocale(), { style: "narrow" });
  if (minutes < 60) return format.format(-minutes, "minute");
  return minutes < 1440 ? format.format(-Math.floor(minutes / 60), "hour") : format.format(-Math.floor(minutes / 1440), "day");
}

export const hourMinute = (at: number) => new Intl.DateTimeFormat(intlLocale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

const daysAgo = (at: number, now: number) => Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);

/** 两行列表用的时刻：今天写“14:05”，一周内写周几，更早写日期。 */
export function clock(at: number, now: number): string {
  const days = daysAgo(at, now);
  return days < 1 ? hourMinute(at) : new Intl.DateTimeFormat(intlLocale(), days < 7 ? { weekday: "short" } : { month: "numeric", day: "numeric" }).format(at);
}

/** 消息流里的日期，例如“今天”“昨天”“8月5日”。 */
export function dayText(at: number, now = Date.now()): string {
  const days = daysAgo(at, now);
  if (days < 2) return new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" }).format(-days, "day");
  return new Intl.DateTimeFormat(intlLocale(), { month: "long", day: "numeric" }).format(at);
}

/** 行尾用的最短写法，例如“5m”“3h”“2d”，不到一分钟也算 1m。 */
export function shortAgo(at: number, now: number): string {
  const minutes = Math.max(1, Math.floor((now - at) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}
