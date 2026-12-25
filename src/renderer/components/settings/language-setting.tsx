// 界面语言：跟随系统、中文或 English。选择保存在主进程，切换后立即生效。
import { chooseLanguage, useLanguage, useT } from "@/i18n";
import { toastError } from "@/components/ui/toast";
import { errorText } from "@/state/actions";
import { isLanguagePreference } from "../../../shared/i18n";

export function LanguageSetting() {
  const t = useT();
  const { preference } = useLanguage();
  return (
    <label className="flex items-center gap-2 text-meta">
      <span className="min-w-0 flex-1 text-fg-muted">{t("language.description")}</span>
      <select
        aria-label={t("language.title")}
        className="h-row rounded-md border border-line bg-raised px-1.5 text-meta"
        value={preference}
        onChange={(event) => {
          const next = event.target.value;
          if (isLanguagePreference(next)) chooseLanguage(next).catch((error) => toastError(t("language.title"), errorText(error)));
        }}
      >
        <option value="system">{t("language.system")}</option>
        <option value="zh">{t("language.zh")}</option>
        <option value="en">{t("language.en")}</option>
      </select>
    </label>
  );
}
