// 自动命名和输入建议：每台电脑各存一份。一级页展示两行摘要，点击钻入二级配置页。
import type { AssistModel, Runtime } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { Select } from "@/components/ui/select";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText, getAssistSettings, setAssistSettings } from "@/state/actions";
import { capitalize, useApp, type HostState } from "@/state/store";
import { SettingsDetailHeader, SettingsGroup, SettingsNavRow } from "./group";

export type AssistKind = "naming" | "suggestion";

/** 只能用自带的标题和建议，不能单独调用来生成的 Agent。 */
const OWN_ONLY = ["agy", "grok", "cursor"];

/** 一级列表右侧显示的当前模式摘要。 */
export function assistSummary(model: AssistModel | undefined, runtimes: readonly Runtime[], t: ReturnType<typeof useT>): string {
  if (!model) return "";
  if (model.mode === "auto") return t("assist.auto");
  if (model.mode === "off") return t("assist.off");
  const runtime = runtimes.find((item) => item.id === model.runtimeId);
  const found = runtime?.models.find((item) => item.id === model.model);
  return found?.label ?? model.model ?? "";
}

export function AssistChoice({ hostId, kind, online = true }: { hostId: string; kind: AssistKind; online?: boolean }) {
  const t = useT();
  const settings = useApp((state) => state.hosts[hostId]?.assistSettings);
  const current: AssistModel | undefined = settings && (kind === "naming" ? settings.title : settings.suggestion ?? { mode: "auto" });
  const runtimes = useApp((state) => state.hosts[hostId]?.runtimes) ?? [];
  const [saving, setSaving] = useState(false);
  const usable = runtimes.filter((runtime) => runtime.models.length > 0 && !OWN_ONLY.includes(runtime.harness));
  const runtime = usable.find((item) => item.id === current?.runtimeId);
  const model = runtime?.models.find((item) => item.id === current?.model);

  async function save(next: AssistModel) {
    setSaving(true);
    try {
      await setAssistSettings(hostId, kind === "naming" ? { title: next } : { suggestion: next });
    } catch (error) {
      toastError(t(`${kind}.saveFailed`), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  const choose = (runtimeId: string) => {
    const next = usable.find((item) => item.id === runtimeId)!;
    void save({ mode: "model", runtimeId, model: next.models[0]!.id });
  };

  const disabled = !online || saving || !current;
  const runtimeOptions = [
    ...(!runtime && current?.mode === "model" && current.runtimeId ? [{ value: current.runtimeId, label: current.runtimeId }] : []),
    ...usable.map((item) => ({ value: item.id, label: `${capitalize(item.harness)} / ${item.accountId}` })),
  ];
  const modelOptions = [
    ...(!model && current?.mode === "model" && current.model ? [{ value: current.model, label: current.model }] : []),
    ...(runtime?.models.map((item) => ({ value: item.id, label: item.label })) ?? []),
  ];

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-3 py-3">
      <legend className="sr-only">{t(`${kind}.title`)}</legend>
      {(["auto", "model", "off"] as const).map((mode) => (
        <div key={mode}>
          <label className="flex items-start gap-2">
            <input
              type="radio" name={kind} className="mt-1 accent-link" aria-label={t(`assist.${mode}`)}
              checked={current?.mode === mode} disabled={disabled || (mode === "model" && usable.length === 0)}
              onChange={() => (mode === "model" ? choose(usable[0]!.id) : void save({ mode }))}
            />
            <span>
              <span className="block text-ui text-fg">{t(`assist.${mode}`)}</span>
              <span className="block text-meta text-fg-muted">{t(`${kind}.${mode}Desc`)}</span>
            </span>
          </label>
          {mode === "model" && current?.mode === mode && (
            <div className="mt-2 ml-6 flex flex-wrap gap-2">
              <Select
                label={t(`${kind}.runtime`)}
                value={current.runtimeId}
                disabled={disabled}
                align="start"
                options={runtimeOptions}
                onChange={choose}
              />
              <Select
                label={t(`${kind}.modelName`)}
                value={current.model}
                disabled={disabled || !runtime}
                align="start"
                options={modelOptions}
                onChange={(nextModel) => {
                  if (current.runtimeId) void save({ mode: "model", runtimeId: current.runtimeId, model: nextModel });
                }}
              />
            </div>
          )}
        </div>
      ))}
    </fieldset>
  );
}

/** 一级页「自动辅助」摘要卡片，点击进入对应的二级配置页。 */
export function NamingSetting({ host, onOpen }: { host: HostState; onOpen(kind: AssistKind): void }) {
  const t = useT();
  const { id: hostId, assistSettings, runtimes, features } = host;
  const online = host.connection.status === "open";
  useEffect(() => {
    if (online) getAssistSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, online, t]);

  const titleSummary = assistSummary(assistSettings?.title, runtimes, t);
  const suggestionSummary = features.inputSuggestions
    ? assistSummary(assistSettings ? assistSettings.suggestion ?? { mode: "auto" } : undefined, runtimes, t)
    : t("runtime.unsupported");

  return (
    <SettingsGroup title={t("assist.sectionTitle")} description={t("assist.desc")} flush>
      <div>
        <SettingsNavRow
          title={t("naming.title")}
          subtitle={t("naming.desc")}
          value={titleSummary && <span className="max-w-44 truncate text-meta text-fg-muted">{titleSummary}</span>}
          triggerKey="assist:naming"
          onClick={() => onOpen("naming")}
        />
        <div className="border-t border-line-subtle">
          <SettingsNavRow
            title={t("suggestion.title")}
            subtitle={features.inputSuggestions ? t("suggestion.desc") : t("suggestion.outdated")}
            value={suggestionSummary && <span className="max-w-44 truncate text-meta text-fg-muted">{suggestionSummary}</span>}
            muted={!features.inputSuggestions}
            triggerKey="assist:suggestion"
            onClick={() => onOpen("suggestion")}
          />
        </div>
      </div>
    </SettingsGroup>
  );
}

/** 二级页：自动命名或输入建议的完整配置。 */
export function AssistDetail({ host, kind, onBack }: { host: HostState; kind: AssistKind; onBack(): void }) {
  const t = useT();
  const { id: hostId, features } = host;
  const online = host.connection.status === "open";
  useEffect(() => {
    if (online) getAssistSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, online, t]);

  return (
    <div>
      <SettingsDetailHeader backLabel={t("settings.runtime")} onBack={onBack} />
      <SettingsGroup title={t(`${kind}.title`)} description={t(`${kind}.desc`)}>
        {kind === "suggestion" && !features.inputSuggestions ? (
          <p className="py-3 text-meta text-fg-muted">{t("suggestion.outdated")}</p>
        ) : (
          <AssistChoice key={`${hostId}/${kind}`} hostId={hostId} kind={kind} online={online} />
        )}
      </SettingsGroup>
    </div>
  );
}
