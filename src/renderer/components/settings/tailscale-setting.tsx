import { ArrowSquareOutIcon, ArrowsClockwiseIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { toastError } from "@/components/ui/toast";
import { useT } from "@/i18n";
import { errorText, getLanStatus } from "@/state/actions";
import { useApp } from "@/state/store";
import { SettingsRow } from "./group";

/** 仅提示本机状态。是否真的连得通由接收设备在独立连接上验证。 */
export function TailscaleSetting() {
  const t = useT();
  const lan = useApp((state) => state.hosts.local.lanStatus);
  const [expanded, setExpanded] = useState(false);
  const [checking, setChecking] = useState(false);
  const enabled = lan?.enabled;
  const known = !!lan?.tailscaleAddress;

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => void getLanStatus().catch((error) => toastError(t("common.refreshFailed"), errorText(error)));
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [enabled, t]);

  const check = async () => {
    setChecking(true);
    try {
      await getLanStatus();
    } catch (error) {
      toastError(t("common.refreshFailed"), errorText(error));
    } finally {
      setChecking(false);
    }
  };
  const hint = !enabled ? "network.tsIntro" : known ? "network.observedTs" : "network.unknownTs";
  return (
    <>
      <SettingsRow label={t("network.setupTs")} hint={<span role="status">{t(hint)}</span>}>
        <Button size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t(expanded ? "network.tsHide" : "network.tsHelp")}
        </Button>
      </SettingsRow>
      {expanded && (
        <div className="flex flex-col gap-2 pb-3 text-meta text-fg-muted">
          {!enabled && <p>{t("network.tsOff")}</p>}
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            <li>{t(known ? "network.tsReady" : "network.tsComputer")}</li>
            <li>{t("network.tsMobile")}</li>
            <li>{t("network.tsReturn")}</li>
          </ol>
          <p>{t("network.tsCheck")}</p>
          <p>{t("network.tsOther")}</p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a href="https://tailscale.com/download" target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-link hover:underline">
              {t("network.tsDownload")}<ArrowSquareOutIcon aria-hidden className="size-icon" />
            </a>
            {enabled && (
              <Button size="sm" disabled={checking} onClick={() => void check()}>
                <ArrowsClockwiseIcon />{t("common.refresh")}
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
