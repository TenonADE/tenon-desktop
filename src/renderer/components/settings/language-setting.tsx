// 界面语言：跟随系统、中文或 English。选择保存在主进程，切换后立即生效。
import { chooseLanguage, useLanguage, useT } from "@/i18n";
import { selectClass } from "@/components/ui/field";
import { toastError } from "@/components/ui/toast";
import { errorText } from "@/state/actions";
import { SettingsGroup, SettingsRow } from "./group";
import { isLanguagePreference } from "../../../shared/i18n";

export function LanguageSetting() {
  const t = useT();
  const { preference } = useLanguage();
  return (
    <SettingsGroup title={t("language.title")}>
      <SettingsRow label={t("language.description")}>
        <select
          aria-label={t("language.title")}
          className={selectClass}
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
      </SettingsRow>
    </SettingsGroup>
  );
}
