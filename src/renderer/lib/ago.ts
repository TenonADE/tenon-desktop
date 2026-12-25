import { intlLocale, t } from "../i18n";

/** 简短的相对时间，例如“5分钟前”。 */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t("history.justNow");
  const format = new Intl.RelativeTimeFormat(intlLocale(), { style: "narrow" });
  if (minutes < 60) return format.format(-minutes, "minute");
  return minutes < 1440 ? format.format(-Math.floor(minutes / 60), "hour") : format.format(-Math.floor(minutes / 1440), "day");
}

/** 两行列表用的时刻：今天写“14:05”，一周内写周几，更早写日期。 */
export function clock(at: number, now: number): string {
  const days = (new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000;
  return new Intl.DateTimeFormat(intlLocale(), days < 1 ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : days < 7 ? { weekday: "short" } : { month: "numeric", day: "numeric" }).format(at);
}

/** 行尾用的最短写法，例如“5m”“3h”“2d”，不到一分钟也算 1m。 */
export function shortAgo(at: number, now: number): string {
  const minutes = Math.max(1, Math.floor((now - at) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}
