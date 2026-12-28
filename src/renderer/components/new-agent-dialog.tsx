// 新建 Domo 的弹窗：先建好，再进入它的空对话。取消则什么都不建。
import { ArrowLeftIcon, CaretDownIcon, CaretRightIcon } from "@/components/ui/icons.gen";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { AssistantOptions, useAssistantSummary } from "@/components/composer/assistant-picker";
import { ToolButton } from "@/components/composer/tool-button";
import { SettingsRow } from "@/components/settings/group";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, localNote } from "@/components/ui/place-icons";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { discoveryHint } from "@/lib/runtime-status";
import { useShell, useShownHosts } from "@/state/shell";
import { useApp, type HostState } from "@/state/store";
import { AgentIdentity, ManagedRow, ModeRow, OptionalSection, RoleField, RoleOver, useAgentForm } from "./new-agent-form";
import { agentPlugin } from "./use-super-agent";

export function NewAgentDialog() {
  const hostId = useShell((state) => state.newAgent);
  const host = useApp((state) => state.hosts[hostId ?? ""]);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const close = () => {
    setPicking(false);
    useShell.setState({ newAgent: undefined });
  };
  return (
    <Dialog open={!!host} onOpenChange={(open, details) => {
      if (open || busy) return;
      if (picking && details.reason === "escape-key") {
        details.cancel();
        setPicking(false);
      } else close();
    }}>
      {host && <NewAgent host={host} busy={busy} setBusy={setBusy} close={close} picking={picking} setPicking={setPicking} />}
    </Dialog>
  );
}

/** 放在哪台电脑。只有可新建 Domo 的电脑能选。 */
function ComputerMenu({ host, onChange }: { host: HostState; onChange(hostId: string): void }) {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const shown = useShownHosts();
  return (
    <Menu>
      <MenuTrigger render={<ToolButton />} aria-label={t("input.computer", { name: host.name })} aria-description={localNote(host.id)}>
        <HostIcon hostId={host.id} />
        <span className="max-w-48 truncate">{host.name}</span>
        <LocalMark hostId={host.id} />
        <CaretDownIcon className="size-icon-sm!" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup value={host.id} onValueChange={(id: string) => { if (id !== host.id) onChange(id); }}>
          {shown.map((id) => {
            const item = hosts[id]!;
            const plugin = agentPlugin(item);
            const note = item.connection.status !== "open" ? "peer.state.offline"
              : !item.features.topics ? "remoteProject.unsupported" : !plugin ? "composer.noAgent" : undefined;
            return (
              <MenuRadioItem key={id} value={id} disabled={!plugin} closeOnClick className="data-disabled:opacity-45">
                <HostIcon hostId={id} />
                <span className="max-w-56 min-w-0 truncate">{item.name}</span>
                <LocalMark hostId={id} />
                {note && <span className="ml-auto text-meta text-fg-subtle">{t(note)}</span>}
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function NewAgent({ host, busy, setBusy, close, picking, setPicking }: {
  host: HostState; busy: boolean; setBusy(busy: boolean): void; close(): void; picking: boolean; setPicking(picking: boolean): void;
}) {
  const t = useT();
  const several = useShownHosts().length > 1;
  const form = useAgentForm(host);
  const { assistant: current, place, error, ready, over, change, changeConfig } = form;
  const [showRole, setShowRole] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const created = useRef(false);
  const pickingPage = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const assistant = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (picking) {
      returnFocus.current = true;
      (pickingPage.current?.querySelector<HTMLInputElement>("input") ?? back.current)?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      assistant.current?.focus();
    }
  }, [picking]);
  const summary = useAssistantSummary(current);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    if (await form.create(true)) {
      created.current = true;
      close();
    }
    setBusy(false);
  };

  return (
    <DialogPopup
      title={t(picking ? "agent.model" : "app.newSuperAgent")} description={picking ? undefined : t("app.agentHint")} initialFocus={input}
      leading={picking && <Button ref={back} variant="ghost" size="icon-sm" aria-label={t("pages.back")} onClick={() => setPicking(false)}><ArrowLeftIcon /></Button>}
      className="flex max-h-[calc(100dvh-48px)] flex-col"
      // 建好后直接能写第一句话。
      finalFocus={() => created.current ? document.querySelector<HTMLElement>("main textarea") : true}
    >
      {picking ? (
        <div ref={pickingPage} className="flex h-96 min-h-0 overflow-hidden rounded-lg bg-sunken text-ui">
          <AssistantOptions
            {...current} remotes={host.features.remoteRun}
            onPick={(choice) => change({ runtimeId: choice.runtimeId, remote: choice.remote, config: {} })} onChange={changeConfig}
          />
        </div>
      ) : (
        <form className="min-h-0 overflow-y-auto px-1" onSubmit={(event) => void submit(event)}>
          <fieldset disabled={busy} className="min-w-0">
            <AgentIdentity form={form} input={input} />
            <ManagedRow form={form} />
            {several && (
              <SettingsRow label={t("agent.computer")}>
                <ComputerMenu host={host} onChange={(hostId) => {
                  form.reset();
                  useShell.setState({ newAgent: hostId });
                }} />
              </SettingsRow>
            )}
            <SettingsRow label={t("agent.model")} hint={current.runtime && discoveryHint(current.runtime, place)}>
              <ToolButton ref={assistant} aria-label={summary.name} aria-description={t("agent.model")} title={summary.name} onClick={() => setPicking(true)} className="max-w-2/3 shrink">
                {summary.contents}<CaretRightIcon className="size-icon-sm!" />
              </ToolButton>
            </SettingsRow>
            <ModeRow form={form} />
            {host.features.superAgentSettings && (
              <OptionalSection label={t("agent.role")} open={showRole} onToggle={setShowRole} note={<RoleOver over={over} />}><RoleField form={form} /></OptionalSection>
            )}
            {error && <p role="alert" className="selectable mt-1 text-meta wrap-break-word text-status-error">{t("agent.createFailed", { reason: error })}</p>}
            <div className="mt-3 flex justify-end gap-2">
              <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
              <Button type="submit" variant="primary" disabled={!ready}>{busy && <Spinner />}{t("agent.create")}</Button>
            </div>
          </fieldset>
        </form>
      )}
    </DialogPopup>
  );
}
