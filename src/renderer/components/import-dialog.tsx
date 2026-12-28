import { Autocomplete } from "@base-ui/react/autocomplete";
import { WarningCircleIcon } from "@/components/ui/icons.gen";
import type { ImportableSession, ListImportableSessionsResult } from "@tenonade/protocol";
import { useEffect, useRef, useState } from "react";
import { Pill } from "@/components/ui/pill";
import { SearchDialog, SearchEmpty, SearchField, SearchHints, SearchNote, searchItem, searchList } from "@/components/ui/search-dialog";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { joinList, useT } from "@/i18n";
import { ago } from "@/lib/ago";
import { matches } from "@/lib/palette";
import { folderName } from "@/lib/project-avatar";
import { errorText, importSession, listImportableSessions, selectSession } from "@/state/actions";
import { useShell } from "@/state/shell";
import { runtimeLabel, useApp } from "@/state/store";
import { HarnessMark } from "./harness-mark";

export function ImportDialog() {
  const t = useT();
  const target = useShell((state) => state.importing);
  const runtimes = useApp((state) => target && state.hosts[target.hostId]?.runtimes);
  const [listing, setListing] = useState<ListImportableSessionsResult | null>();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [runtimeId, setRuntimeId] = useState("");
  const [busy, setBusy] = useState<ImportableSession>();

  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    listImportableSessions(target.hostId, target.projectId, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setListing(result); },
      () => { if (!controller.signal.aborted) setListing(null); },
    );
    return () => controller.abort();
  }, [target]);

  function close() {
    useShell.setState({ importing: undefined });
    setListing(undefined);
    setQuery("");
    setRuntimeId("");
    setBusy(undefined);
  }

  async function pick(row: ImportableSession) {
    if (!target || busy) return;
    setBusy(row);
    try {
      const session = await importSession(target.hostId, target.projectId, row);
      // 导入期间可能已经关闭，甚至重新打开了同一项目的弹窗。
      if (useShell.getState().importing !== target) return;
      close();
      selectSession(session.id);
    } catch (error) {
      if (useShell.getState().importing !== target) return;
      setBusy(undefined);
      toastError(t("import.failed"), errorText(error));
    }
  }

  const sessions = listing?.sessions ?? [];
  const rows = sessions.filter((row) => (!runtimeId || row.runtimeId === runtimeId) && matches(query, row.title));
  const agent = (id: string) => runtimeLabel(runtimes ?? [], id);
  const ids = [...new Set(sessions.map((row) => row.runtimeId))];
  const assistants = ids.map((value) => {
    const name = agent(value);
    const account = runtimes?.find((runtime) => runtime.id === value)?.accountId;
    const label = ids.some((id) => id !== value && agent(id) === name) ? `${name} · ${account ?? value}` : name;
    return {
      value, label,
      render: <><HarnessMark name={name} className="size-icon shrink-0" /><span className="truncate">{label}</span></>,
    };
  });
  const missing = [...new Set(listing?.failedRuntimeIds.map(agent))];
  const hint = listing === undefined ? t("import.loading") : !listing ? t("import.loadFailed")
    : listing.sessions.length === 0 ? t("import.empty") : undefined;

  return (
    <SearchDialog label={t("import.title")} open={!!target} onOpenChange={(open) => { if (!open) close(); }}>
      <Autocomplete.Root
        open inline items={rows} filter={null} autoHighlight="always" keepHighlight
        itemToStringValue={(row: ImportableSession) => row.title}
        value={query}
        onValueChange={(value, details) => { if (!busy && details.reason !== "item-press") setQuery(value); }}
      >
        <h2 className="px-4 pt-3.5 text-title font-semibold">{t("import.title")}</h2>
        <p className="px-4 pt-1 text-meta text-fg-muted">{t("import.reminder")}</p>
        <SearchField ref={input} label={t("import.search")} placeholder={t("import.search")} busy={listing === undefined}>
          {assistants.length > 1 && (
            <Select
              label={t("import.filter")} value={runtimeId} onChange={setRuntimeId} disabled={!!busy}
              options={[{ value: "", label: t("import.all") }, ...assistants]}
              className="max-w-56" finalFocus={input}
            />
          )}
        </SearchField>
        <SearchEmpty show={!rows.length} hint={hint} />
        <Autocomplete.List className={searchList}>
          {(row: ImportableSession) => (
            <Autocomplete.Item
              key={JSON.stringify([row.runtimeId, row.nativeSessionId])} value={row} className={searchItem}
              disabled={!!busy} onClick={() => void pick(row)}
            >
              <span role="img" aria-label={agent(row.runtimeId)} className="shrink-0 text-fg-muted">
                <HarnessMark name={agent(row.runtimeId)} />
              </span>
              <span className="min-w-0 flex-1 truncate">{row.title}</span>
              {row.worktree && (
                <Pill className="max-w-56 shrink-0" title={row.cwd}>
                  <span className="truncate">{[folderName(row.cwd), row.branch].filter(Boolean).join(" · ")}</span>
                </Pill>
              )}
              <span className="flex min-w-20 shrink-0 items-center justify-end gap-1 text-meta text-fg-subtle">
                {busy === row ? <><Spinner />{t("import.busy")}</> : ago(row.updatedAt)}
              </span>
            </Autocomplete.Item>
          )}
        </Autocomplete.List>
        <SearchNote icon={WarningCircleIcon}>{missing.length > 0 && t("import.missing", { names: joinList(missing) })}</SearchNote>
        <SearchHints />
      </Autocomplete.Root>
    </SearchDialog>
  );
}
