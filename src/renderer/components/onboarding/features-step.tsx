// 第 2 步：外观立即生效，功能开关点“下一步”才写入，只写和现在不同的。只管这台电脑。
import { BellIcon, BrainIcon, ChartBarIcon, EyeIcon, FolderIcon, GitBranchIcon, ListChecksIcon, StackIcon, TerminalWindowIcon, type Icon } from "@/components/ui/icons.gen";
import { useEffect, useState } from "react";
import { AppearancePreview, BuiltinThemes, ModeChoice, ReplyCardsToggle } from "@/components/settings/appearance-settings";
import { SettingsGroup } from "@/components/settings/group";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { pluginEnabled } from "@/lib/plugins";
import { errorText, getInstructionSettings, loadPlugins, setInstructionSettings, setPluginEnabled } from "@/state/actions";
import { useShell } from "@/state/shell";
import { LOCAL_HOST, useApp } from "@/state/store";
import { footButton, StepFrame, type StepProps } from "./frame";

const TOOLS = { workbench: StackIcon, files: FolderIcon, git: GitBranchIcon, terminal: TerminalWindowIcon, usage: ChartBarIcon, requests: EyeIcon };
type Tool = keyof typeof TOOLS;

interface Feature {
  key: Tool | "memory" | "cards" | "notifications";
  icon: Icon;
  /** 现在开没开。 */
  on: boolean;
  save(on: boolean): Promise<unknown>;
}

/** 这台电脑有的功能。 */
function useFeatures(): { common: Feature[]; tools: Feature[] } {
  const { plugins, features, instructionSettings } = useApp((state) => state.hosts.local);
  const notifications = useShell((state) => state.notifications);
  const find = (id: string) => plugins.find(({ manifest }) => manifest.id === id);
  const memory = find("memory");
  const cards = features.questionCards && features.questionBatches ? instructionSettings?.questionCards : undefined;
  return {
    common: [
      ...(features.builtinPlugins && memory?.builtin ? [{
        key: "memory" as const, icon: BrainIcon, on: pluginEnabled(memory),
        save: (on: boolean) => setPluginEnabled(LOCAL_HOST, "memory", on),
      }] : []),
      ...(cards !== undefined ? [{
        key: "cards" as const, icon: ListChecksIcon, on: cards, save: (questionCards: boolean) => setInstructionSettings(LOCAL_HOST, { questionCards }),
      }] : []),
      { key: "notifications", icon: BellIcon, on: notifications, save: async (on) => useShell.setState({ notifications: on }) },
    ],
    tools: (Object.keys(TOOLS) as Tool[]).flatMap((key) => {
      if (key === "workbench" && !features.artifacts && !features.workbench) return [];
      const plugin = find(key);
      return plugin ? [{ key, icon: TOOLS[key], on: pluginEnabled(plugin), save: (on: boolean) => setPluginEnabled(LOCAL_HOST, key, on) }] : [];
    }),
  };
}

export function FeaturesStep({ active, onBack, onNext, first }: StepProps & {
  /** 首次引导，没改过的开关预先打开。 */
  first: boolean;
}) {
  const t = useT();
  const { common, tools } = useFeatures();
  const online = useApp((state) => state.hosts.local.connection.status === "open");
  const instructions = useApp((state) => state.hosts.local.features.instructionSettings);
  const [loaded, setLoaded] = useState(false);
  const [preset, setPreset] = useState(first);
  /** 在这一页改过、还没写入的。 */
  const [picked, setPicked] = useState<Partial<Record<Feature["key"], boolean>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!online) return;
    let current = true;
    const settings = instructions && getInstructionSettings(LOCAL_HOST).catch((failure) => toastError(t("assist.readFailed"), errorText(failure)));
    void Promise.all([loadPlugins(LOCAL_HOST), settings]).then(() => { if (current) setLoaded(true); });
    return () => {
      current = false;
      setLoaded(false);
    };
  }, [online, instructions, t]);

  const valueOf = ({ key, on }: Feature) => picked[key] ?? ((preset && key !== "workbench") || on);
  const next = async () => {
    setSaving(true);
    setError(undefined);
    const changed = [...common, ...tools].filter((feature) => valueOf(feature) !== feature.on);
    const results = await Promise.allSettled(changed.map((feature) => feature.save(valueOf(feature))));
    setSaving(false);
    const failed = results.find((result) => result.status === "rejected");
    if (failed) return setError(t("onboarding.features.failed", { reason: errorText(failed.reason) }));
    // 写入后再回到这一步，显示的是现状。
    setPreset(false);
    setPicked({});
    onNext();
  };

  const group = (title: string, features: Feature[]) => features.length > 0 && (
    <SettingsGroup title={title}>
      {features.map((feature) => {
        const { key, icon: FeatureIcon } = feature;
        return (
          <Toggle
            key={key} icon={<FeatureIcon aria-hidden className="size-icon-toolbar shrink-0 text-fg-muted" />}
            label={t(`onboarding.feature.${key}`)} description={t(`onboarding.feature.${key}Desc`)}
            checked={valueOf(feature)} disabled={saving} onChange={(on) => setPicked((before) => ({ ...before, [key]: on }))}
          />
        );
      })}
    </SettingsGroup>
  );
  return (
    <StepFrame
      active={active} title={t("onboarding.features.title")} lead={t("onboarding.features.lead")} width="max-w-[1088px]"
      busy={saving} error={error} onBack={onBack}
      action={loaded
        ? <Button variant="primary" className={footButton} disabled={saving} onClick={() => void next()}>{saving && <Spinner />}{t("onboarding.next")}</Button>
        : <Button variant="primary" className={footButton} onClick={onNext}>{t("onboarding.skip")}</Button>}
    >
      <div className="grid grid-cols-2 items-start gap-4">
        <div className="@container">
          <SettingsGroup title={t("theme.title")} bodyClassName="flex flex-col gap-4 pt-4">
            <AppearancePreview />
            <ModeChoice wide />
            <div role="radiogroup" aria-label={t("theme.theme")} className="grid grid-cols-3 gap-3 @min-[488px]:grid-cols-6">
              <BuiltinThemes />
            </div>
            <ReplyCardsToggle />
          </SettingsGroup>
        </div>
        <div>
          {loaded ? <>{group(t("onboarding.features.common"), common)}{group(t("onboarding.features.tools"), tools)}</> : (
            <SettingsGroup title={t("onboarding.features.common")}>
              <p role="status" className="flex items-center gap-3 py-3 text-ui text-fg-muted"><Spinner />{t("onboarding.features.waiting")}</p>
            </SettingsGroup>
          )}
        </div>
      </div>
    </StepFrame>
  );
}
