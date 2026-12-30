// 本机 Agent 的列表、安装和登录，引导第 1 步和首页的提示共用。
import { ArrowsClockwiseIcon, ArrowUpRightIcon, CaretDownIcon, CaretRightIcon, CheckCircleIcon } from "@/components/ui/icons.gen";
import { useEffect, useState } from "react";
import type { AgentSetup, InstallMethod } from "../../shared/bridge";
import { HarnessMark } from "@/components/harness-mark";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Dialog, DialogClose, DialogPopup } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Details } from "@/components/ui/toast";
import { joinList, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { discoveryLabel, discoveryOf } from "@/lib/runtime-status";
import {
  agentName, agentRows, agentStage, cancelInstall, failureReason, installAgent, loginAgent, recheckAgents, useInstalls, type AgentRow,
} from "@/state/agent-setup";
import { LOCAL_HOST, useApp } from "@/state/store";
import { WslSetup } from "./wsl-setup";

/** 本机的 Agent。重新检测期间沿用上一次的结果，界面不来回跳。切回窗口时检测还不能用的，多半是刚去登录了。 */
export function useLocalAgents() {
  const { runtimes, runtimesLoaded, connection } = useApp((state) => state.hosts.local);
  const installs = useInstalls();
  const [last, setLast] = useState(runtimes);
  const settled = runtimes.map((runtime) => discoveryOf(runtime) === "discovering" ? last.find(({ id }) => id === runtime.id) ?? runtime : runtime);
  if (settled.length !== last.length || settled.some((runtime, index) => runtime !== last[index])) setLast(settled);
  const online = connection.status === "open";
  useEffect(() => {
    if (!online) return;
    const recheck = () => void recheckAgents(LOCAL_HOST, true);
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [online]);
  const rows = agentRows(settled, !!runtimesLoaded, installs);
  return { ...rows, stage: agentStage([...rows.main, ...rows.more]) };
}

export function RecheckButton({ hostId, ...props }: { hostId: string } & Pick<ButtonProps, "variant">) {
  const t = useT();
  const [checking, setChecking] = useState(false);
  return (
    <Button size="sm" disabled={checking} {...props} onClick={() => {
      setChecking(true);
      void recheckAgents(hostId).finally(() => setChecking(false));
    }}>
      {checking ? <Spinner /> : <ArrowsClockwiseIcon />}{t(checking ? "setup.checking" : "runtime.reprobe")}
    </Button>
  );
}

const METHODS = { brew: "Homebrew", npm: "npm" };

function InstallDialog({ harness, failed, onClose }: { harness: string; /** 换种方式时，刚才没装成的那种。 */ failed?: InstallMethod | undefined; onClose(): void }) {
  const t = useT();
  const [setup, setSetup] = useState<AgentSetup>();
  const [picked, setPicked] = useState<InstallMethod>();
  const [showCommand, setShowCommand] = useState(false);
  useEffect(() => {
    let current = true;
    void window.tenon!.agentSetup(harness).then((loaded) => { if (current) setSetup(loaded); });
    return () => { current = false; };
  }, [harness]);
  const usable = setup?.options.filter(({ available }) => available) ?? [];
  const option = usable.find(({ method }) => method === picked) ?? usable.find(({ method }) => method !== failed) ?? usable[0];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPopup title={t("setup.installName", { name: agentName(harness) })}>
        {!setup ? <p role="status" className="flex items-center gap-2 py-3 text-ui text-fg-muted"><Spinner />{t("setup.loadingMethods")}</p> : !option ? (
          <a href={setup.guide} target="_blank" rel="noreferrer" className="flex items-center gap-1 py-3 text-ui text-link">
            {t("setup.guide")}<ArrowUpRightIcon aria-hidden className="size-icon-sm" />
          </a>
        ) : (
          <>
            <div role="radiogroup" aria-label={t("setup.method")} className="flex flex-col gap-0.5">
              {setup.options.map(({ method, available }) => (
                <label key={method} className={cn("flex h-10 items-center gap-2.5 rounded-md px-3 text-ui has-checked:bg-field", !available && "text-fg-subtle")}>
                  <input
                    type="radio" name="install-method" className="accent-link" disabled={!available}
                    checked={method === option.method} onChange={() => setPicked(method)}
                  />
                  <span className="min-w-0 flex-1">{method === "script" ? t("setup.script") : METHODS[method]}</span>
                  {!available && <span className="text-meta">{t("setup.unavailable")}</span>}
                </label>
              ))}
            </div>
            <button
              type="button" aria-expanded={showCommand} onClick={() => setShowCommand(!showCommand)}
              className="mt-2 flex h-row items-center gap-1.5 rounded-sm px-3 text-meta text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
            >
              <CaretRightIcon aria-hidden className={cn("size-icon-sm transition-transform", showCommand && "rotate-90")} />{t("setup.command")}
            </button>
            {showCommand && <pre className="selectable mt-1 rounded-md bg-code-surface p-3 font-mono text-code whitespace-pre-wrap wrap-anywhere">{option.command}</pre>}
            <div className="mt-4 flex items-center gap-2">
              <a href={setup.guide} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-ui text-link">
                {t("setup.guide")}<ArrowUpRightIcon aria-hidden className="size-icon-sm" />
              </a>
              <span className="flex-1" />
              <DialogClose render={<Button />}>{t("common.cancel")}</DialogClose>
              <Button variant="primary" onClick={() => {
                void installAgent(harness, option.method, usable.length > 1);
                onClose();
              }}>{t("common.install")}</Button>
            </div>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

const ACCOUNTS: Record<string, string> = { codex: "ChatGPT", claude: "Claude" };

function Row({ row, installing, onChoose }: { row: AgentRow; installing: string; onChoose(failed?: InstallMethod): void }) {
  const t = useT();
  const { harness, name, status, error, install } = row;
  const action = (label: string, onClick: () => void, props?: ButtonProps) =>
    <Button size="sm" aria-label={`${label} ${name}`} onClick={onClick} {...props}>{label}</Button>;

  const content = () => {
    switch (install?.phase) {
      case "running":
      case "cancelling":
        return { note: installing, side: <><Spinner />{action(t("common.cancel"), () => cancelInstall(harness, install), { variant: "ghost", disabled: install.phase === "cancelling" })}</> };
      case "checking":
        return { note: discoveryLabel("discovering"), side: <Spinner /> };
      case "failed": {
        const { method, alternatives, detail } = install;
        const reason = install.reason === "network" ? t("setup.network") : install.reason === "missing" ? t("setup.missing", { name }) : failureReason(detail);
        return {
          note: reason ? t("setup.installFailedWith", { reason }) : t("setup.installFailed"), tone: "text-status-error",
          detail: install.reason === "failed" ? detail : undefined,
          side: <>
            {alternatives && action(t("setup.otherMethod"), () => onChoose(method), { variant: "ghost" })}
            {action(t("common.retry"), () => void installAgent(harness, method, alternatives))}
          </>,
        };
      }
    }
    switch (status) {
      case "ready":
        return { side: <span className="flex items-center gap-1.5 text-ui text-status-success"><CheckCircleIcon aria-hidden className="size-icon" />{t("setup.signedIn")}</span> };
      case "not-installed":
        return {
          note: ACCOUNTS[harness] ? t("setup.notInstalled", { account: ACCOUNTS[harness] }) : discoveryLabel(status),
          side: action(t("common.install"), () => onChoose()),
        };
      case "not-logged-in":
        return { note: harness === "pi" ? t("setup.piLogin") : discoveryLabel(status), tone: "text-status-waiting", side: action(t("setup.signIn"), () => void loginAgent(harness)) };
      case "failed":
        return { note: error ?? discoveryLabel(status), tone: "text-status-error" };
      case "discovering":
        return { note: discoveryLabel(status), side: <Spinner /> };
    }
  };
  const { note, tone = "text-fg-muted", detail, side } = content();
  return (
    <li className="flex min-h-17 items-center gap-3.5 border-line-subtle py-3 not-first:border-t">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-field"><HarnessMark name={harness} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-title font-semibold wrap-anywhere">{name}</p>
        <div aria-live="polite">{note && <p className={cn("selectable text-meta wrap-anywhere", tone)}>{note}</p>}</div>
        {detail && <Details text={detail} />}
      </div>
      {/* 不在桌面端内时不能安装和登录。 */}
      {(globalThis.window?.tenon || status === "ready") && side && <div className="flex shrink-0 items-center gap-1.5">{side}</div>}
    </li>
  );
}

/** installing 是安装时的说明。左右边距由外层卡片给。 */
export function AgentList({ main, more, installing }: { main: AgentRow[]; more: AgentRow[]; installing: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const windows = globalThis.window?.tenon?.platform === "win32";
  const [choosing, setChoosing] = useState<{ harness: string; failed?: InstallMethod | undefined }>();
  const row = (item: AgentRow) => <Row key={item.key} row={item} installing={installing} onChoose={(failed) => setChoosing({ harness: item.harness, failed })} />;
  return (
    <>
      {windows && <h4 className="pt-3 text-meta text-fg-muted">{t("wsl.windows")}</h4>}
      <ul>
        {main.map(row)}
        {more.length > 0 && (
          <li key="more" className="border-t border-line-subtle">
            <button
              type="button" aria-expanded={open} onClick={() => setOpen(!open)}
              className="flex h-11 w-full items-center gap-2 rounded-md text-left text-ui text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
            >
              <span className="min-w-0 flex-1 truncate">{t("setup.more", { names: joinList(more.map(({ name }) => name)) })}</span>
              {!open && more.map(({ key, harness }) => <HarnessMark key={key} name={harness} className="size-icon shrink-0" />)}
              <CaretDownIcon aria-hidden className={cn("size-icon-sm shrink-0 transition-transform", open && "rotate-180")} />
            </button>
          </li>
        )}
        {open && more.map(row)}
      </ul>
      {windows && <WslSetup />}
      {choosing && <InstallDialog {...choosing} onClose={() => setChoosing(undefined)} />}
    </>
  );
}
