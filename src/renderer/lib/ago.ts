import { intlLocale, t } from "../i18n";

/** 简短的相对时间，例如“5分钟前”。 */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t("history.justNow");
  const format = new Intl.RelativeTimeFormat(intlLocale(), { style: "narrow" });
  if (minutes < 60) return format.format(-minutes, "minute");
  return minutes < 1440 ? format.format(-Math.floor(minutes / 60), "hour") : format.format(-Math.floor(minutes / 1440), "day");
}
