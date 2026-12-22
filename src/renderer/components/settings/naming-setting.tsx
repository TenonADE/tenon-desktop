// 自动命名：每台电脑各存一份。
import type { AssistModel } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText, getAssistSettings, setAssistSettings } from "@/state/actions";
import { capitalize, composerHost, hostName, useApp } from "@/state/store";
import { selectClass, SettingsGroup } from "./group";

/** 只能用自带标题，不能单独调用来命名的助手。 */
const OWN_TITLE_ONLY = ["agy", "grok"];

function Naming({ hostId }: { hostId: string }) {
  const t = useT();
  const title = useApp((state) => state.hosts[hostId]?.assistSettings?.title);
  const runtimes = useApp((state) => state.hosts[hostId]?.runtimes) ?? [];
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    getAssistSettings(hostId).catch((error) => toastError(t("naming.readFailed"), errorText(error)));
  }, [hostId, t]);
  const usable = runtimes.filter((runtime) => runtime.models.length > 0 && !OWN_TITLE_ONLY.includes(runtime.harness));
  const runtime = usable.find((item) => item.id === title?.runtimeId);
  const model = runtime?.models.find((item) => item.id === title?.model);

  async function save(next: AssistModel) {
    setSaving(true);
    try {
      await setAssistSettings(hostId, { title: next });
    } catch (error) {
      toastError(t("naming.saveFailed"), errorText(error));
    } finally {
      setSaving(false);
    }
  }
  const choose = (runtimeId: string) => {
    const next = usable.find((item) => item.id === runtimeId)!;
    void save({ mode: "model", runtimeId, model: next.models[0]!.id });
  };

  return (
    <fieldset disabled={saving || !title} className="flex flex-col gap-2">
      <legend className="sr-only">{t("naming.title")}</legend>
      {(["auto", "model", "off"] as const).map((mode) => (
        <div key={mode}>
          <label className="flex items-start gap-2">
            <input
              type="radio" name="naming" className="mt-0.5 accent-accent" aria-label={t(`naming.${mode}`)}
              checked={title?.mode === mode} disabled={mode === "model" && usable.length === 0}
              onChange={() => (mode === "model" ? choose(usable[0]!.id) : void save({ mode }))}
            />
            <span>
              <span className="block text-[13px]">{t(`naming.${mode}`)}</span>
              <span className="block text-xs text-fg-muted">{t(`naming.${mode}Desc`)}</span>
            </span>
          </label>
          {mode === "model" && title?.mode === mode && (
            <div className="mt-2 ml-6 flex flex-wrap gap-2">
              <select aria-label={t("naming.runtime")} className={selectClass} value={title.runtimeId} onChange={(event) => choose(event.target.value)}>
                {/* 之前选的助手或模型已经不在时，仍显示原来的 ID。 */}
                {!runtime && <option value={title.runtimeId}>{title.runtimeId}</option>}
                {usable.map((item) => <option key={item.id} value={item.id}>{capitalize(item.harness)} / {item.accountId}</option>)}
              </select>
              <select
                aria-label={t("naming.modelName")} className={selectClass} value={title.model} disabled={!runtime}
                onChange={(event) => void save({ mode: "model", runtimeId: title.runtimeId, model: event.target.value })}
              >
                {!model && <option value={title.model}>{title.model}</option>}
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
  const hostId = (hosts.find((host) => host.id === picked) ?? hosts[0])?.id;
  if (!hostId) return null;
  return (
    <SettingsGroup title={t("naming.title")} description={t("naming.desc")}>
      <label className="mb-3 flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 text-fg-muted">{t("naming.computer")}</span>
        <select aria-label={t("naming.computer")} className={`${selectClass} max-w-56`} value={hostId} onChange={(event) => setPicked(event.target.value)}>
          {hosts.map((host) => <option key={host.id} value={host.id}>{hostName(host)}</option>)}
        </select>
      </label>
      <Naming key={hostId} hostId={hostId} />
    </SettingsGroup>
  );
}
