// 自动命名和输入建议：每台电脑各存一份。
import type { AssistModel } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText, getAssistSettings, setAssistSettings } from "@/state/actions";
import { capitalize, composerHost, hostName, useApp } from "@/state/store";
import { selectClass, SettingsGroup } from "./group";

type Kind = "naming" | "suggestion";

/** 只能用自带的标题和建议，不能单独调用来生成的助手。 */
const OWN_ONLY = ["agy", "grok"];

function AssistChoice({ hostId, kind }: { hostId: string; kind: Kind }) {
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

  return (
    <fieldset disabled={saving || !current} className="flex flex-col gap-2">
      <legend className="text-xs font-medium text-fg">{t(`${kind}.title`)}</legend>
      <p className="text-xs text-fg-muted">{t(`${kind}.desc`)}</p>
      {(["auto", "model", "off"] as const).map((mode) => (
        <div key={mode}>
          <label className="flex items-start gap-2">
            <input
              type="radio" name={kind} className="mt-0.5 accent-accent" aria-label={t(`assist.${mode}`)}
              checked={current?.mode === mode} disabled={mode === "model" && usable.length === 0}
              onChange={() => (mode === "model" ? choose(usable[0]!.id) : void save({ mode }))}
            />
            <span>
              <span className="block text-[13px]">{t(`assist.${mode}`)}</span>
              <span className="block text-xs text-fg-muted">{t(`${kind}.${mode}Desc`)}</span>
            </span>
          </label>
          {mode === "model" && current?.mode === mode && (
            <div className="mt-2 ml-6 flex flex-wrap gap-2">
              <select aria-label={t(`${kind}.runtime`)} className={selectClass} value={current.runtimeId} onChange={(event) => choose(event.target.value)}>
                {/* 之前选的助手或模型已经不在时，仍显示原来的 ID。 */}
                {!runtime && <option value={current.runtimeId}>{current.runtimeId}</option>}
                {usable.map((item) => <option key={item.id} value={item.id}>{capitalize(item.harness)} / {item.accountId}</option>)}
              </select>
              <select
                aria-label={t(`${kind}.modelName`)} className={selectClass} value={current.model} disabled={!runtime}
                onChange={(event) => void save({ mode: "model", runtimeId: current.runtimeId, model: event.target.value })}
              >
                {!model && <option value={current.model}>{current.model}</option>}
                {runtime?.models.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </div>
          )}
        </div>
      ))}
    </fieldset>
  );
}

export function NamingSetting() {
  const t = useT();
  const hosts = Object.values(useApp((state) => state.hosts))
    .filter((host) => host.connection.status === "open");
  const [picked, setPicked] = useState(() => composerHost(useApp.getState()).id);
  const host = hosts.find(({ id }) => id === picked) ?? hosts[0];
  const hostId = host?.id;
  useEffect(() => {
    if (hostId) getAssistSettings(hostId).catch((error) => toastError(t("assist.readFailed"), errorText(error)));
  }, [hostId, t]);
  if (!host || !hostId) return null;
  return (
    <SettingsGroup title={t("assist.title")} description={t("assist.desc")}>
      <label className="mb-4 flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 text-fg-muted">{t("assist.computer")}</span>
        <select aria-label={t("assist.computer")} className={`${selectClass} max-w-56`} value={hostId} onChange={(event) => setPicked(event.target.value)}>
          {hosts.map((item) => <option key={item.id} value={item.id}>{hostName(item)}</option>)}
        </select>
      </label>
      <div key={hostId} className="flex flex-col gap-5">
        <AssistChoice hostId={hostId} kind="naming" />
        {host.features.inputSuggestions ? <AssistChoice hostId={hostId} kind="suggestion" /> : (
          <div className="flex flex-col gap-2 text-xs">
            <h5 className="font-medium text-fg">{t("suggestion.title")}</h5>
            <p className="text-fg-muted">{t("suggestion.outdated")}</p>
          </div>
        )}
      </div>
    </SettingsGroup>
  );
}
