// 搭档：在某个 Agent 上预设好的分工，由所选电脑保存，供派活时使用。一级页是列表，新建和编辑共用二级页。
import type { Partner, SessionConfig } from "@tenonade/protocol";
import { PlusIcon } from "@/components/ui/icons.gen";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AssistantField, useAssistantSummary } from "@/components/composer/assistant-picker";
import { PermissionField } from "@/components/composer/permission-menu";
import { HarnessMark } from "@/components/harness-mark";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { fieldClass, inputClass } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { toastManager } from "@/components/ui/toast";
import { t as translate, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { RequestError } from "@/lib/client";
import { discoveryHint } from "@/lib/runtime-status";
import { mergeConfig, modesOf } from "@/lib/session-config";
import { errorCode, errorText, removePartner, savePartner } from "@/state/actions";
import { lastAssistant, withLastModel } from "@/state/last-choice";
import { openPartner, partnerKey, setPartnerDraft, usePartnerDrafts, type PartnerDraft } from "@/state/partner-drafts";
import { ROLE_LIMIT, roleValue } from "@/state/role-drafts";
import type { HostState } from "@/state/store";
import { SettingsDetailHeader, SettingsGroup, SettingsNavRow, SettingsRow } from "./group";

const NAME_LIMIT = 40;
export const DESCRIPTION_LIMIT = 300;

function PartnerRow({ host, partner, onOpen }: { host: HostState; partner: Partner; onOpen(): void }) {
  const { runtimeId, config } = partner;
  const runtime = host.runtimes.find(({ id }) => id === runtimeId);
  const summary = useAssistantSummary({ hostId: host.id, picked: { runtimeId }, runtime, config });
  return (
    <li className="border-line-subtle not-first:border-t">
      <SettingsNavRow
        icon={<HarnessMark name={runtime?.harness ?? ""} className="size-5 shrink-0" />}
        title={<span className="truncate">{partner.name}</span>}
        subtitle={partner.description}
        value={<span className="max-w-52 truncate text-meta text-fg-muted">{summary.name}</span>}
        triggerKey={`partner:${partner.id}`}
        onClick={onOpen}
      />
    </li>
  );
}

/** 一级页：这台电脑上的搭档。 */
export function PartnersSetting({ host, onOpen }: { host: HostState; onOpen(partnerId?: string): void }) {
  const t = useT();
  const { partners } = host;
  const online = host.connection.status === "open";
  if (online && !host.features.partners) {
    return <SettingsGroup description={t("partner.desc")}><p className="py-3 text-meta text-fg-muted">{t("agent.outdated")}</p></SettingsGroup>;
  }
  const create = (label: string, size: "sm" | "md") => (
    <Button size={size} disabled={!online} data-detail-trigger="partner:new" onClick={() => onOpen()}><PlusIcon />{label}</Button>
  );
  return (
    <SettingsGroup
      title={t("partner.list")} description={t("partner.desc")} flush
      action={!!partners?.length && create(t("partner.new"), "sm")}
    >
      {partners && (partners.length ? (
        <ul aria-label={t("partner.list")}>
          {partners.map((partner) => <PartnerRow key={partner.id} host={host} partner={partner} onOpen={() => onOpen(partner.id)} />)}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
          <p className="text-ui text-fg-muted">{t("partner.empty")}</p>
          {create(t("partner.create"), "md")}
        </div>
      ))}
    </SettingsGroup>
  );
}

const lengthOf = (text: string) => [...text].length;

/** 选填的一段文字，写明已用和最多多少字。hint 省略时只写名称。 */
export function PartnerText({ label, hint, placeholder, limit, className, value, onChange }: {
  label: string; hint?: string; placeholder: string; limit: number; className: string; value: string; onChange(value: string): void;
}) {
  const t = useT();
  const countId = useId();
  const count = lengthOf(value);
  const over = count > limit;
  return (
    <div className="border-t border-line-subtle py-3 text-ui">
      <div className="flex items-baseline gap-2">
        <span className="text-fg">{label}</span>{hint && <span className="text-meta text-fg-subtle">{t("agent.optional")}</span>}
      </div>
      {hint && <p className="text-meta text-fg-muted">{hint}</p>}
      <textarea
        aria-label={label} aria-describedby={countId} aria-invalid={over} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)}
        className={cn(fieldClass, "selectable quiet-scroll mt-2 block max-h-80 w-full resize-y py-1.5 [field-sizing:content]", className)}
      />
      <p id={countId} className={cn("mt-1 text-meta tabular-nums", over ? "text-status-error" : "text-fg-muted")}>
        {count} / {limit}{over && ` · ${t("agent.roleOver", { count: count - limit })}`}
      </p>
    </div>
  );
}

function RemoveButton({ name, disabled, onRemove }: { name: string; disabled: boolean; onRemove(): void }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="text-status-error hover:text-status-error" disabled={disabled} onClick={() => setConfirming(true)}>{t("partner.remove")}</Button>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogPopup title={t("partner.removeTitle", { name })} description={t("partner.removeDesc")}>
          <div className="flex justify-end gap-2">
            <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
            <Button variant="danger" onClick={() => { setConfirming(false); onRemove(); }}>{t("partner.remove")}</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}

/** 选好的模型、选项或权限，Agent 已经不提供。 */
const configGone = (error: unknown) =>
  errorCode(error) === "InvalidSessionConfig" || (error instanceof RequestError && error.error.type === "UnsupportedCapability");

export const partnerErrorText = (error: unknown): string => configGone(error) ? translate("partner.configGone") : errorText(error);

export const newPartner = (): PartnerDraft => ({ id: crypto.randomUUID(), name: "", config: {} });

/** 检查填的内容，设置页和新手引导共用。partner 是要保存的，还不能保存时没有。 */
export function usePartnerCheck(host: HostState, { id, name, runtimeId, description = "", instructions = "", ...draft }: PartnerDraft) {
  const t = useT();
  const runtime = host.runtimes.find((item) => item.id === runtimeId);
  const config = withLastModel(runtime, draft.config);
  const missing = !config.modelId && t("partner.needModel");
  // 和 daemon 判断重名的规则一致：去掉首尾空格，不分大小写。
  const trimmed = name.trim();
  const extra = lengthOf(trimmed) - NAME_LIMIT;
  const nameError = extra > 0 ? t("agent.roleOver", { count: extra })
    : host.partners?.some((other) => other.id !== id && other.name.toLowerCase() === trimmed.toLowerCase()) ? t("partner.sameName") : undefined;
  const ready = host.connection.status === "open" && trimmed && !nameError && !missing && lengthOf(description) <= DESCRIPTION_LIMIT && lengthOf(instructions) <= ROLE_LIMIT;
  const about = roleValue(description);
  const prompt = roleValue(instructions);
  const partner: Partner | undefined = ready && runtimeId
    ? { id, name: trimmed, runtimeId, config, ...(about && { description: about }), ...(prompt && { instructions: prompt }) } : undefined;
  return { runtime, config, missing, nameError, partner };
}

const contentOf = ({ name, runtimeId, config, description = "", instructions = "" }: PartnerDraft) =>
  JSON.stringify([name, runtimeId, config, description, instructions]);

/** 二级页：省略 partner 时是新建。打开后别处的修改不覆盖正在填的内容。 */
export function PartnerDetail({ host, partner, onBack }: { host: HostState; partner?: Partner | undefined; onBack(): void }) {
  const t = useT();
  const key = partnerKey(host.id, partner?.id);
  // 保存失败后重试仍是同一个，不会多建。
  const [original] = useState<PartnerDraft>(() => partner ?? { ...newPartner(), runtimeId: lastAssistant(host, false).runtimeId });
  const [draft, setDraft] = useState(() => usePartnerDrafts.getState()[key] ?? original);
  const { id, name, runtimeId, description = "", instructions = "" } = draft;
  const edit = (change: Partial<PartnerDraft>) => setDraft((now) => ({ ...now, ...change }));
  const changed = contentOf(draft) !== contentOf(original);
  const nameId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // 从哪里离开都留下没保存的内容，并提示回去。
  const unsaved = useRef<PartnerDraft>(undefined);
  const forget = useRef<() => void>(undefined);
  useEffect(() => {
    unsaved.current = changed ? draft : undefined;
    setPartnerDraft(key, unsaved.current);
  }, [key, changed, draft]);
  useEffect(() => () => {
    setPartnerDraft(key, unsaved.current);
    forget.current = () => setPartnerDraft(key);
    if (!unsaved.current) return;
    const toast = toastManager.add({
      title: translate("partner.left"), description: translate("partner.leftHint"),
      actionProps: { children: translate("agent.roleBack"), onClick: () => { toastManager.close(toast); openPartner(host.id, partner?.id); } },
    });
    forget.current = () => { setPartnerDraft(key); toastManager.close(toast); };
  }, [key, host.id, partner?.id]);

  const online = host.connection.status === "open";
  const { runtime, config, missing, nameError, partner: ready } = usePartnerCheck(host, draft);
  const changeConfig = (change: SessionConfig) => edit({ config: mergeConfig(config, change) });

  const run = async (action: () => Promise<unknown>, failed: "agent.roleFailed" | "partner.removeFailed") => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      unsaved.current = undefined;
      // 没等到结果就离开的，清掉留下的内容，不再带用户换页。
      if (forget.current) forget.current();
      else onBack();
    } catch (failure) {
      setError(t(failed, { reason: partnerErrorText(failure) }));
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    void run(() => savePartner(host.id, ready), "agent.roleFailed");
  };

  return (
    <form onSubmit={submit}>
      <SettingsDetailHeader
        backLabel={t("pages.settings.partners")} onBack={onBack}
        action={partner && <RemoveButton name={partner.name} disabled={!online || busy} onRemove={() => void run(() => removePartner(host.id, id), "partner.removeFailed")} />}
      />
      <fieldset disabled={busy} className="min-w-0">
        <SettingsGroup title={partner?.name ?? t("partner.create")}>
          <SettingsRow label={t("agent.name")}>
            <div className="w-64">
              <input
                aria-label={t("agent.name")} aria-describedby={nameId} aria-invalid={!!nameError} autoFocus={!partner} placeholder={t("agent.namePlaceholder")} value={name}
                onChange={(event) => edit({ name: event.target.value })} className={cn(inputClass, "w-full")}
              />
              {nameError && <p id={nameId} role="status" className="mt-1 text-meta text-status-error">{nameError}</p>}
            </div>
          </SettingsRow>
          <SettingsRow label={t("agent.model")} hint={(runtime && discoveryHint(runtime)) ?? (missing && <span className="text-status-waiting">{missing}</span>)}>
            <AssistantField
              hostId={host.id} picked={{ runtimeId }} runtime={runtime} config={config} remotes={false}
              onPick={(choice) => edit({ runtimeId: choice.runtimeId, config: {} })} onChange={changeConfig}
            />
          </SettingsRow>
          <SettingsRow label={t("mode.title")} hint={t("partner.modeHint")}>
            {runtime && modesOf(runtime).length
              ? <PermissionField runtime={runtime} config={config} unset={{ label: t("partner.unset"), hint: t("partner.unsetHint") }} onChange={changeConfig} />
              : <span className="text-fg-muted">{t("partner.unset")}</span>}
          </SettingsRow>
          <PartnerText
            label={t("partner.description")} hint={t("partner.descriptionHint")} placeholder={t("partner.descriptionPlaceholder")}
            limit={DESCRIPTION_LIMIT} className="min-h-14" value={description} onChange={(text) => edit({ description: text })}
          />
          <PartnerText
            label={t("partner.instructions")} hint={t("partner.instructionsHint")} placeholder={t("partner.instructionsPlaceholder")}
            limit={ROLE_LIMIT} className="min-h-28" value={instructions} onChange={(text) => edit({ instructions: text })}
          />
        </SettingsGroup>
        {error && <p role="alert" className="selectable mb-3 px-1 text-meta wrap-break-word text-status-error">{error}</p>}
        <div className="flex items-center justify-end gap-2">
          {changed && <>
            <span role="status" className="mr-auto px-1 text-meta text-fg-muted">{t("agent.roleUnsaved")}</span>
            <Button variant="ghost" onClick={() => { setDraft(original); setError(undefined); }}>{t("agent.roleDiscard")}</Button>
          </>}
          <Button type="submit" variant="primary" disabled={!ready}>{busy && <Spinner />}{t("display.save")}</Button>
        </div>
      </fieldset>
    </form>
  );
}
