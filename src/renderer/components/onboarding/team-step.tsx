// 第 3 步：左边介绍 Domo 和搭档，右边可以直接各建一个，不进入对话。
import { Tabs } from "@base-ui/react/tabs";
import type { AvatarUpdate, Runtime } from "@tenonade/protocol";
import { ChatCircleIcon } from "@/components/ui/icons.gen";
import { useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { AssistantField } from "@/components/composer/assistant-picker";
import { DomoAvatar } from "@/components/domo-avatar";
import { HarnessMark } from "@/components/harness-mark";
import { AgentIdentity, ManagedRow, ModeRow, OptionalSection, RoleField, RoleOver, useAgentForm } from "@/components/new-agent-form";
import { SettingsRow } from "@/components/settings/group";
import { DESCRIPTION_LIMIT, newPartner, partnerErrorText, PartnerText, usePartnerCheck } from "@/components/settings/partners-setting";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { agentPlugin } from "@/components/use-super-agent";
import { useT } from "@/i18n";
import { imageUrl } from "@/lib/avatar-image";
import { cn } from "@/lib/cn";
import { discoveryHint, discoveryLabel, discoveryOf, isUsable } from "@/lib/runtime-status";
import { mergeConfig } from "@/lib/session-config";
import { savePartner } from "@/state/actions";
import { lastAssistant } from "@/state/last-choice";
import type { PartnerDraft } from "@/state/partner-drafts";
import { ROLE_LIMIT } from "@/state/role-drafts";
import { useApp, type HostState } from "@/state/store";
import { footButton, StepFrame, type StepProps } from "./frame";

const sceneClass = "mb-2.5 rounded-lg bg-tray p-2.5 text-ui";

function Intro() {
  const t = useT();
  return (
    <div className="flex flex-col gap-6 pt-1">
      <section>
        <div aria-hidden className={sceneClass}>
          <div className="flex h-row-tall items-center gap-2.5 px-2">
            <DomoAvatar id="sample" avatar={{ type: "builtin", name: "peak" }} mood="idle" size="var(--tn-size-avatar)" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{t("onboarding.sample.domo")}</span>
              <span className="block truncate text-meta text-fg-subtle">{t("onboarding.sample.domoNote")}</span>
            </span>
            <span className="size-1.75 rounded-full bg-status-waiting-dot" />
          </div>
          <div className="flex h-row items-center gap-2 pl-13.5 text-fg-body">
            <ChatCircleIcon className="size-icon shrink-0" /><span className="truncate">{t("onboarding.sample.topic")}</span>
          </div>
        </div>
        <h2 className="text-title font-semibold">{t("onboarding.team.domo")}</h2>
        <p className="mt-1 text-ui text-fg-muted">{t("onboarding.team.domoDesc")}</p>
        <p className="mt-1 text-ui text-fg-muted">{t("onboarding.team.topicDesc")}</p>
      </section>
      <section>
        <div aria-hidden className={sceneClass}>
          <p className="ml-auto w-fit rounded-lg rounded-br-sm bg-mine bg-linear-to-b from-mine-top to-mine px-3.5 py-2 shadow-mine">
            <span className="font-medium text-link">{t("onboarding.sample.partner")}</span> {t("onboarding.sample.ask")}
          </p>
          <p className="mt-2 flex w-fit items-center gap-2 rounded-lg rounded-bl-sm bg-raised px-3.5 py-2 text-fg-body shadow-edge">
            <HarnessMark name="codex" className="size-icon shrink-0" />{t("onboarding.sample.result")}
          </p>
        </div>
        <h2 className="text-title font-semibold">{t("onboarding.team.partner")}</h2>
        <p className="mt-1 text-ui text-fg-muted">{t("onboarding.team.partnerDesc")}</p>
      </section>
    </div>
  );
}

/** 选的 Agent 现在不能用来创建的原因。 */
function useBlocked(host: HostState, runtime: Runtime | undefined): string | undefined {
  const t = useT();
  if (host.connection.status !== "open") return t("onboarding.blocked.offline");
  if (runtime && isUsable(runtime)) return;
  if (runtime && host.runtimes.some(isUsable)) return discoveryHint(runtime) ?? discoveryLabel(discoveryOf(runtime));
  return t(!host.runtimesLoaded || host.runtimes.some((item) => discoveryOf(item) === "discovering") ? "onboarding.blocked.detecting" : "onboarding.blocked.noAgent");
}

function Submit({ label, disabled, busy, blockedId }: { label: string; disabled: boolean; busy: boolean; blockedId: string | undefined }) {
  return (
    <div className="mt-3 flex justify-end">
      <Button type="submit" disabled={disabled || busy} aria-describedby={blockedId}>{busy && <Spinner />}{label}</Button>
    </div>
  );
}

function Failure({ children }: { children: ReactNode }) {
  return <p role="alert" className="selectable mt-1 text-meta wrap-break-word text-status-error">{children}</p>;
}

/** 建好后代替表单，焦点落在接下来的按钮上。 */
function Created({ name, mark, note, action, onAction }: { name: string; mark?: ReactNode; note: ReactNode; action: string; onAction(): void }) {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-3 pt-5 pb-3 text-center">
      {mark}
      <div role="status">
        <p className="text-title font-semibold wrap-anywhere">{t("onboarding.created", { name })}</p>
        <p className="mt-1 text-ui wrap-anywhere text-fg-muted">{note}</p>
      </div>
      <Button autoFocus onClick={onAction}>{action}</Button>
    </div>
  );
}

function Mention({ name }: { name: string }) {
  const t = useT();
  return <>{t("onboarding.mentionBefore")} <span className="text-link">@{name}</span> {t("onboarding.mentionAfter")}</>;
}

function DomoForm({ host, onPartner }: { host: HostState; onPartner(): void }) {
  const t = useT();
  const form = useAgentForm(host);
  const { assistant, avatar, name, over, error, ready, change, changeConfig } = form;
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ name: string; avatar: AvatarUpdate | null }>();
  const blockedId = useId();
  const unusable = useBlocked(host, assistant.runtime);
  const blocked = unusable ?? (agentPlugin(host) ? undefined : t("composer.noAgent"));
  if (created) {
    const { avatar: shown } = created;
    return (
      <Created
        name={created.name} note={t("onboarding.domoCreated")} action={t("partner.create")} onAction={onPartner}
        mark={<DomoAvatar id="draft" avatar={shown} image={shown?.type === "image" ? imageUrl(shown.data) : undefined} mood="idle" size="64px" />}
      />
    );
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || blocked || busy) return;
    setBusy(true);
    if (await form.create(false)) setCreated({ name: name.trim(), avatar });
    setBusy(false);
  };
  return (
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy} className="min-w-0">
        <AgentIdentity form={form} />
        <SettingsRow label={t("agent.model")} hint={blocked && <span id={blockedId}>{blocked}</span>} className="border-t">
          <AssistantField
            {...assistant} remotes={host.features.remoteRun}
            onPick={({ runtimeId, remote }) => change({ runtimeId, remote, config: {} })} onChange={changeConfig}
          />
        </SettingsRow>
        <OptionalSection label={t("onboarding.more")} open={more} onToggle={setMore} note={<RoleOver over={over} />}>
          <ManagedRow form={form} />
          <ModeRow form={form} />
          {host.features.superAgentSettings && (
            <div className="border-t border-line-subtle py-3">
              <p>{t("agent.role")}</p>
              <RoleField form={form} />
            </div>
          )}
        </OptionalSection>
        {error && <Failure>{t("agent.createFailed", { reason: error })}</Failure>}
        <Submit label={t("onboarding.createDomo")} disabled={!ready || !!blocked} busy={busy} blockedId={blocked && blockedId} />
      </fieldset>
    </form>
  );
}

function PartnerForm({ host, input }: { host: HostState; input: RefObject<HTMLInputElement | null> }) {
  const t = useT();
  // 失败后重试仍是同一个，不会多建。
  const [saved, setDraft] = useState<PartnerDraft>(newPartner);
  const draft = { ...saved, runtimeId: saved.runtimeId ?? lastAssistant(host, false).runtimeId };
  const { name, runtimeId, description = "", instructions = "" } = draft;
  const { runtime, config, missing, nameError, partner } = usePartnerCheck(host, draft);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<string>();
  const nameId = useId();
  const blockedId = useId();
  const blocked = useBlocked(host, runtime) ?? (missing || undefined);
  const edit = (change: Partial<PartnerDraft>) => setDraft((now) => ({ ...now, ...change }));
  if (created) {
    return (
      <Created name={created} note={<Mention name={created} />} action={t("onboarding.anotherPartner")} onAction={() => {
        flushSync(() => setCreated(undefined));
        input.current!.focus();
      }} />
    );
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!partner || blocked || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await savePartner(host.id, partner);
      setCreated(partner.name);
      setDraft(newPartner());
    } catch (failure) {
      setError(partnerErrorText(failure));
    }
    setBusy(false);
  };
  return (
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy} className="min-w-0">
        <div className="mb-3 text-ui">
          <p aria-hidden className="mb-1.5">{t("agent.name")}</p>
          <input
            ref={input} aria-label={t("agent.name")} aria-describedby={nameId} aria-invalid={!!nameError} placeholder={t("onboarding.partnerName")} value={name}
            onChange={(event) => edit({ name: event.target.value })} className={cn(inputClass, "w-full")}
          />
          <p id={nameId} role="status" className={cn("mt-1 text-meta wrap-anywhere", nameError ? "text-status-error" : "text-fg-muted")}>
            {nameError ?? (name.trim() && <Mention name={name.trim()} />)}
          </p>
        </div>
        <SettingsRow label={t("agent.model")} hint={blocked && <span id={blockedId}>{blocked}</span>} className="border-t">
          <AssistantField
            hostId={host.id} picked={{ runtimeId }} runtime={runtime} config={config} remotes={false}
            onPick={(choice) => edit({ runtimeId: choice.runtimeId, config: {} })} onChange={(change) => edit({ runtimeId, config: mergeConfig(config, change) })}
          />
        </SettingsRow>
        <OptionalSection label={t("onboarding.more")} open={more} onToggle={setMore}>
          <PartnerText
            label={t("partner.description")} placeholder={t("onboarding.partnerDescription")}
            limit={DESCRIPTION_LIMIT} className="min-h-8" value={description} onChange={(text) => edit({ description: text })}
          />
          <PartnerText
            label={t("partner.instructions")} placeholder={t("onboarding.partnerInstructions")}
            limit={ROLE_LIMIT} className="min-h-14" value={instructions} onChange={(text) => edit({ instructions: text })}
          />
        </OptionalSection>
        {error && <Failure>{t("agent.createFailed", { reason: error })}</Failure>}
        <Submit label={t("onboarding.createPartner")} disabled={!partner || !!blocked} busy={busy} blockedId={blocked && blockedId} />
      </fieldset>
    </form>
  );
}

export function TeamStep({ active, onBack, onNext }: StepProps) {
  const t = useT();
  const host = useApp((state) => state.hosts.local);
  const [tab, setTab] = useState<"domo" | "partner">("domo");
  const partnerName = useRef<HTMLInputElement>(null);
  const tabs = [["domo", "app.newSuperAgent"], ["partner", "partner.create"]] as const;
  return (
    <StepFrame
      active={active} title={t("onboarding.team.title")} lead={t("onboarding.team.lead")} onBack={onBack}
      action={<Button variant="primary" className={footButton} onClick={onNext}>{t("onboarding.enter")}</Button>}
    >
      <div className="grid grid-cols-2 items-start gap-10">
        <Intro />
        <Tabs.Root value={tab} onValueChange={setTab} className="rounded-lg bg-raised p-4 shadow-card">
          <Tabs.List aria-label={t("onboarding.create")} className="mb-4 flex rounded-full bg-field p-0.75 text-ui">
            {tabs.map(([value, label]) => (
              <Tabs.Tab
                key={value} value={value}
                className="h-6.5 flex-1 rounded-full px-3.5 font-medium text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus aria-selected:bg-raised aria-selected:font-semibold aria-selected:text-fg aria-selected:shadow-1 dark:aria-selected:bg-selected"
              >
                {t(label)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {/* 两边都挂着，来回切换时填的内容不丢。 */}
          <Tabs.Panel value="domo" keepMounted tabIndex={-1}>
            <DomoForm host={host} onPartner={() => {
              flushSync(() => setTab("partner"));
              partnerName.current?.focus();
            }} />
          </Tabs.Panel>
          <Tabs.Panel value="partner" keepMounted tabIndex={-1}><PartnerForm host={host} input={partnerName} /></Tabs.Panel>
        </Tabs.Root>
      </div>
    </StepFrame>
  );
}
