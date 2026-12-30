import type { ListWorktreeBranchesResult } from "@tenonade/protocol";
import { useEffect, useState } from "react";
import { CaretRightIcon, DotsThreeIcon, GitBranchIcon, FoldersIcon } from "@/components/ui/icons.gen";
import { inputClass } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";
import { useT } from "@/i18n";
import { errorText, setDraft, worktreeError } from "@/state/actions";
import { clientFor } from "@/state/connections";
import { draftHost, useApp } from "@/state/store";
import { useDraftCreating } from "./creating";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { SearchList } from "./search-list";
import { ToolButton } from "./tool-button";

export function WorktreePicker() {
  const t = useT();
  const draft = useApp(state => state.draft);
  const host = useApp(draftHost);
  const project = host.projects.find(p => p.id === draft.projectId);
  const available = project && project.repository?.root === project.path && host.features.sessionWorktree;
  const [creating] = useDraftCreating();
  if (!available && !draft.worktree) return null;
  const label = draft.worktree ? t("worktree.create") : t("worktree.more");
  return (
    <Popover key={JSON.stringify([host.id, draft.projectId])}>
      <PopoverTrigger disabled={creating} title={label} aria-label={label}
        render={<ToolButton strip className={draft.worktree ? "shrink-0 bg-selected text-accent" : "shrink-0"} />}>
        {draft.worktree ? <GitBranchIcon /> : <DotsThreeIcon />}
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-72 overflow-y-auto p-3">
        <div className="mb-1 text-meta text-fg-muted">{t("worktree.more")}</div>
        <Toggle label={t("worktree.create")} icon={<FoldersIcon className="size-icon" />}
          checked={!!draft.worktree} disabled={creating}
          onChange={on => setDraft({ worktree: on ? {} : undefined })} />
        {draft.worktree && (available ? (
          <WorktreeFields hostId={host.id} projectId={project.id} />
        ) : <p role="alert" className="text-meta text-error">{t("worktree.unavailable")}</p>)}
      </PopoverPopup>
    </Popover>
  );
}

function WorktreeFields({ hostId, projectId }: { hostId: string; projectId: string }) {
  const t = useT();
  const options = useApp(state => state.draft.worktree);
  const [list, setList] = useState<ListWorktreeBranchesResult>();
  const [failure, setFailure] = useState<string>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    clientFor(hostId).request({ type: "ListWorktreeBranches", projectId }, undefined, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setList(result);
        // 项目列表里的分支可能已被终端切换。只填首次起点，不覆盖草稿中选好的分支。
        const draft = useApp.getState().draft;
        if (result.current && draft.hostId === hostId && draft.projectId === projectId && draft.worktree && !draft.worktree.baseBranch) {
          setDraft({ worktree: { ...draft.worktree, baseBranch: result.current } });
        }
      }, error => { if (!controller.signal.aborted) setFailure(worktreeError(error) ?? errorText(error)); });
    return () => controller.abort();
  }, [hostId, projectId]);
  if (!options) return null;
  const { baseBranch, branchName } = options;
  const problem = failure || (baseBranch && list && !list.branches.includes(baseBranch) ? t("worktree.missing")
    : branchName && list?.branches.includes(branchName.trim()) ? t("worktree.exists") : undefined);
  return (
    <div className="border-t border-line-subtle">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger disabled={!list} className="flex min-h-row w-full items-center gap-2 text-ui hover:text-fg">
          <GitBranchIcon className="size-icon shrink-0" />
          <span className="shrink-0">{t("worktree.base")}</span>
          <span className="ml-auto truncate text-fg-muted">{baseBranch ?? t("worktree.current")}</span>
          <CaretRightIcon className="size-icon-sm shrink-0 text-fg-muted" />
        </PopoverTrigger>
        <PopoverPopup side="right" className="flex max-h-[min(18rem,var(--available-height))] w-64 flex-col overflow-hidden">
          <SearchList label={t("worktree.base")} placeholder={t("worktree.search")} empty={t("worktree.none")}
            items={[...(!list?.current ? [{ id: "", name: t("worktree.current") }] : []),
              ...(list?.branches ?? []).map(name => ({ id: name, name }))]}
            value={baseBranch ?? ""} onPick={name => {
              setDraft({ worktree: { ...options, baseBranch: name || undefined } });
              setOpen(false);
            }} />
        </PopoverPopup>
      </Popover>
      <label className="mt-1 flex flex-col gap-1.5 text-meta">
        {t("worktree.name")}
        <input className={inputClass} autoComplete="off" spellCheck={false} placeholder={t("worktree.placeholder")}
          value={branchName ?? ""} onChange={e => setDraft({ worktree: { ...options, branchName: e.target.value } })} />
      </label>
      {problem && <p role="alert" className="mt-2 text-meta text-error">{problem}</p>}
      <p className="mt-2 text-meta text-fg-muted">{t("worktree.note")}</p>
    </div>
  );
}
