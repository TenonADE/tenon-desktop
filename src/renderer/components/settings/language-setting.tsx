// 界面语言：跟随系统、中文或 English。选择保存在主进程，切换后立即生效。
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { chooseLanguage, useLanguage, useT } from "@/i18n";
import { errorText } from "@/state/actions";
import { isLanguagePreference } from "../../../shared/i18n";
import { SettingsGroup, SettingsRow } from "./group";

export function LanguageRow() {
  const t = useT();
  const { preference } = useLanguage();
  return (
    <SettingsRow label={t("language.title")} hint={t("language.description")}>
      <Select
        label={t("language.title")}
        value={preference}
        options={[
          { value: "system", label: t("language.system") },
          { value: "zh", label: t("language.zh") },
          { value: "en", label: t("language.en") },
        ]}
        onChange={(next) => {
          if (isLanguagePreference(next)) chooseLanguage(next).catch((error) => toastError(t("language.title"), errorText(error)));
        }}
      />
    </SettingsRow>
  );
}

export function LanguageSetting() {
  const t = useT();
  return (
    <SettingsGroup title={t("language.title")}>
      <LanguageRow />
    </SettingsGroup>
  );
}
